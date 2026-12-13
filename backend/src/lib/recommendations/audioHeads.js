/**
 * Turns a MuQ-MuLan vector into audio features v2: taxonomy node probabilities, mood
 * axes, skit and instrumental probabilities. Pure; the weights are heads.v2.json,
 * trained by embedding/train_heads.py (formulas are defined there, keep them equal).
 */

const TOP_NODES = 10;
const MIN_ROOT_P = 0.02;

const dot = (a, b) => {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += a[i] * b[i];
  return sum;
};

export const unit = (vector) => {
  const norm = Math.sqrt(dot(vector, vector)) || 1;
  return vector.map((value) => value / norm);
};

const softmax = (scores) => {
  const max = Math.max(...scores);
  const exps = scores.map((s) => Math.exp(s - max));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / sum);
};

const linear = (head, x) => dot(head.coef, x) + head.intercept;
const logistic = (head, x) => 1 / (1 + Math.exp(-linear(head, x)));

/** Position of a value in the catalog's quantile table (ascending), 0..1. */
export const percentile = (value, quantiles) => {
  const last = quantiles.length - 1;
  if (value <= quantiles[0]) return 0;
  if (value >= quantiles[last]) return 1;
  let low = 0;
  let high = last;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (quantiles[mid] <= value) low = mid;
    else high = mid;
  }
  const span = quantiles[high] - quantiles[low];
  return (low + (span ? (value - quantiles[low]) / span : 0)) / last;
};

/** Every node's probability: logistic regression blended with the text prompts. */
export const nodeProbabilities = (raw, x, heads) => {
  const { lr, zeroShot, nodes, lrWeight } = heads;
  const fitted = softmax(lr.coef.map((coef, i) => dot(coef, x) + lr.intercept[i]));
  const byClass = new Map(lr.classes.map((slug, i) => [slug, fitted[i]]));
  const prompted = softmax(
    nodes.map(
      ({ slug }) =>
        (Math.max(...zeroShot.prompts[slug].map((p) => dot(raw, p))) - zeroShot.mean[slug]) /
        zeroShot.temperature,
    ),
  );
  return nodes.map(({ slug, parent }, i) => ({
    slug,
    parent,
    p: lrWeight * (byClass.get(slug) ?? 0) + (1 - lrWeight) * prompted[i],
  }));
};

const axisValue = (axis, raw, x) => {
  const ridge = linear(axis.ridge, x);
  if (!axis.zero) return percentile(ridge, axis.quantiles);
  const sum =
    percentile(ridge, axis.ridge.quantiles) +
    percentile(dot(raw, axis.zero.direction), axis.zero.quantiles);
  return percentile(sum, axis.quantiles);
};

const round = (value) => Math.round(value * 1e4) / 1e4;
const byProbability = (a, b) => b.p - a.p;

export const applyHeads = (emb, heads) => {
  if (emb.length !== heads.mean.length) {
    throw new Error(`vector has ${emb.length} numbers, heads expect ${heads.mean.length}`);
  }
  const raw = unit(emb);
  const x = unit(raw.map((value, i) => value - heads.mean[i]));
  const all = nodeProbabilities(raw, x, heads);

  const roots = new Map();
  for (const node of all) {
    const root = node.parent ?? node.slug;
    roots.set(root, (roots.get(root) || 0) + node.p);
  }

  return {
    nodes: [...all]
      .sort(byProbability)
      .slice(0, TOP_NODES)
      .map(({ slug, p }) => ({ slug, p: round(p) })),
    // All roots that pass the veto threshold of phase 3, not only the top ones.
    roots: [...roots]
      .map(([slug, p]) => ({ slug, p: round(p) }))
      .filter((root) => root.p >= MIN_ROOT_P)
      .sort(byProbability),
    axes: Object.fromEntries(
      Object.entries(heads.axes).map(([name, axis]) => [name, round(axisValue(axis, raw, x))]),
    ),
    speech: round(logistic(heads.speech, x)),
    instrumental: round(logistic(heads.instrumental, x)),
  };
};
