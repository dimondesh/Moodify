"""Trains the heads of audio features v2 on the catalog's MuQ-MuLan vectors.

  docker run --rm -v "$PWD/docs:/docs" -v "$PWD/backend/src/lib/recommendations:/out" \
    -v "$PWD/embedding:/code" moodify-embedding python /code/train_heads.py

Writes /out/heads.v2.json (applied by audioHeads.js, keep the formulas equal) and, in
docs/recs-eval/phase2/, heads-eval.json (quality on songs whose artists the heads did not
see) and heads-parity.json (reference outputs for audioHeads.selfcheck.js).
Exits with an error if the quality is below the specification (docs/recs/phase-2.md).

With --oof it writes only docs/recs-eval/phase3/audio-oof.jsonl and stops: node, skit and
instrumental probabilities of every song by an artist of a golden fold, from heads that did not
see that fold's artists. Phase 3 tunes and scores the tag fusion on it.
"""

from __future__ import annotations

import csv
import json
import os
import sys
import warnings

import numpy as np
from scipy.stats import rankdata, spearmanr
from sklearn.linear_model import LogisticRegression, Ridge
from sklearn.metrics import roc_auc_score

warnings.filterwarnings("ignore")

HEADS_VERSION = 1
D = "/docs/recs-eval/phase2/"
LR_WEIGHT, TEMPERATURE, C = 0.6, 0.04, 10
CATALOG_WEIGHT = 0.6
AXES = ["energy", "valence", "aggression", "danceability", "acousticness"]
ZERO = {"valence": "valence", "aggression": "aggressive"}  # axis -> prompt pair
# Measured in 2B; worse by more than the margin means something went wrong.
BASELINE = {"root@1": 0.59, "energy": 0.78, "valence": 0.67, "aggression": 0.82, "danceability": 0.83, "acousticness": 0.80}
MARGIN = {"root@1": 0.03}


def unit(x):
    return x / np.linalg.norm(x, axis=-1, keepdims=True)


def pct(v):
    return (rankdata(v) - 1) / (len(v) - 1)


def quantiles(v):
    return np.quantile(v, np.linspace(0, 1, 101))


def percentile(v, q):
    """audioHeads.js percentile(): position in the quantile table."""
    return np.interp(v, q, np.linspace(0, 1, len(q)))


taxonomy = json.load(open("/docs/recs/taxonomy.json"))["nodes"]
slugs = [n["slug"] for n in taxonomy]
ix = {s: i for i, s in enumerate(slugs)}
parent = {n["slug"]: n["parent"] for n in taxonomy}
roots = [s for s in slugs if not parent[s]]
rootof = np.array([roots.index(parent[s] or s) for s in slugs])
text = json.load(open(D + "text-muq.json"))

catalog = json.load(open(D + "catalog.json"))
vectors = {}
for line in open(D + "catalog-vectors.jsonl"):
    if line.strip():
        try:
            row = json.loads(line)
            vectors[row["id"]] = row["emb"]
        except json.JSONDecodeError:
            pass
catalog = [s for s in catalog if s["id"] in vectors]
ids = [s["id"] for s in catalog]
at = {i: n for n, i in enumerate(ids)}
raw = unit(np.array([vectors[i] for i in ids], float))
mean = raw.mean(0)
X = unit(raw - mean)
print(f"catalog {len(catalog)} songs with a vector")

pool = json.load(open(D + "pool.json"))
golden_csv = {r["id"]: r for r in csv.DictReader(open("/docs/recs-eval/golden.csv", encoding="utf-8-sig"))}

# --- node labels: the checked golden label, else the old tags mapped onto the tree ---
y = np.full(len(catalog), -1)
w = np.zeros(len(catalog))
for n, song in enumerate(catalog):
    nodes = [s for s in song["genreNodes"] if s in ix]
    if nodes:
        y[n], w[n] = ix[nodes[0]], CATALOG_WEIGHT
golden = []
for song in pool:
    if not song["golden"] or song["id"] not in at:
        continue
    n = at[song["id"]]
    label = song["style"] if song["style"] in ix else song["root"]
    # A golden song with no known root must not be trained on its old tags either.
    y[n], w[n] = (ix[label], 1.0) if label in ix else (-1, 0.0)
    if label in ix:
        golden.append(n)
golden = np.array(golden)

# --- folds as in 2B: artists connected through the pool stay together ---
par: dict = {}


def find(a):
    par.setdefault(a, a)
    while par[a] != a:
        a = par[a]
    return a


labelled_pool = [s for s in pool if s["root"] in ix]
for s in labelled_pool:
    for a in s["artistIds"][1:]:
        par[find(a)] = find(s["artistIds"][0])
groups = np.unique([find(s["artistIds"][0]) for s in labelled_pool if s["golden"]])
np.random.default_rng(0).shuffle(groups)
fold_of_group = {g: i % 10 for i, g in enumerate(groups)}
fold_artists = [set() for _ in range(10)]
for s in pool:
    k = fold_of_group.get(find(s["artistIds"][0]))
    if k is not None:
        fold_artists[k].update(s["artistIds"])


def held_out(k):
    """Catalog rows that share an artist with fold k."""
    return np.array([bool(fold_artists[k].intersection(s["artistIds"])) for s in catalog])


zs_raw = np.stack([(raw @ unit(np.array(text["nodes"][s])).T).max(1) for s in slugs], 1)
zs_mean = zs_raw.mean(0)
z = (zs_raw - zs_mean) / TEMPERATURE
# Experiment switch: nodes whose prompts are left out of zero-shot (comma-separated slugs).
for s in filter(None, os.environ.get("ZS_EXCLUDE", "").split(",")):
    z[:, ix[s]] = -np.inf
ZS = np.exp(z - z.max(1, keepdims=True))
ZS /= ZS.sum(1, keepdims=True)


def fit_lr(train):
    return LogisticRegression(C=C, max_iter=2000).fit(X[train], y[train], sample_weight=w[train])


def lr_probabilities(model, rows):
    p = np.zeros((len(rows), len(slugs)))
    p[:, model.classes_] = model.predict_proba(X[rows])
    return p


P = np.zeros((len(catalog), len(slugs)))
for k in range(10):
    out = held_out(k)
    test = np.array([n for n in golden if fold_of_group.get(find(catalog[n]["artistIds"][0])) == k], int)
    if len(test):
        model = fit_lr(np.where((y >= 0) & ~out)[0])
        P[test] = LR_WEIGHT * lr_probabilities(model, test) + (1 - LR_WEIGHT) * ZS[test]

rp = np.stack([P[:, rootof == r].sum(1) for r in range(len(roots))], 1)
true_root = rootof[y[golden]]
order = np.argsort(-rp[golden], 1)
style_only = P.copy()
style_only[:, [i for i, s in enumerate(slugs) if not parent[s]]] = -1
styled = np.array([n for n in golden if parent[slugs[y[n]]]])
style_order = np.argsort(-style_only[styled], 1)
metrics = {
    "golden": len(golden),
    "styled": len(styled),
    "root@1": float(np.mean(order[:, 0] == true_root)),
    "root@3": float(np.mean([t in o[:3] for t, o in zip(true_root, order)])),
    "style@1": float(np.mean(style_order[:, 0] == y[styled])),
    "style@3": float(np.mean([y[n] in o[:3] for n, o in zip(styled, style_order)])),
}
pt = rp[golden, true_root]
metrics["veto true root lost"] = float(np.mean(pt < 0.02))
metrics["veto other roots cut"] = float(np.mean([np.mean(np.delete(rp[n], t) < 0.02) for n, t in zip(golden, true_root)]))

# --- mood axes: ridge on the two LLMs' mean, valence and aggression blended with zero-shot ---
ref = json.load(open(D + "mood-ref.json"))
kn = np.array([at[s["id"]] for s in pool if s["id"] in at and s["id"] in ref and all(a["known"] for a in ref[s["id"]])])
kn_group = [find(catalog[n]["artistIds"][0]) for n in kn]
group_fold = {g: i % 10 for i, g in enumerate(np.unique(kn_group))}
kn_fold = np.array([group_fold[g] for g in kn_group])
heads_axes = {}
for axis in AXES:
    target = np.mean([[ref[ids[n]][k][axis] for n in kn] for k in (0, 1)], axis=0)
    model = Ridge(alpha=1.0).fit(X[kn], target)
    fitted = model.predict(X)
    oof = np.zeros(len(kn))
    for k in range(10):
        oof[kn_fold == k] = Ridge(alpha=1.0).fit(X[kn[kn_fold != k]], target[kn_fold != k]).predict(X[kn[kn_fold == k]])
    head = {"ridge": {"coef": model.coef_, "intercept": model.intercept_}}
    if axis in ZERO:
        low, high = unit(np.array(text["axes"][ZERO[axis]]))
        direction = high - low
        zero = raw @ direction
        head["ridge"]["quantiles"] = quantiles(fitted)
        head["zero"] = {"direction": direction, "quantiles": quantiles(zero)}
        both = percentile(fitted, head["ridge"]["quantiles"]) + percentile(zero, head["zero"]["quantiles"])
        head["quantiles"] = quantiles(both)
        predicted = pct(percentile(oof, head["ridge"]["quantiles"])) + pct(percentile(zero[kn], head["zero"]["quantiles"]))
    else:
        head["quantiles"] = quantiles(fitted)
        predicted = oof
    heads_axes[axis] = head
    metrics[axis] = float(spearmanr(predicted, target)[0])
metrics["mood reference songs"] = len(kn)

# --- skit and instrumental: binary heads on the golden set ---
gold_all = np.array([at[i] for i in golden_csv if i in at])
flags = {}
for name, label in (
    ("speech", lambda r: r["isSkit"] == "yes"),
    ("instrumental", lambda r: r["language"] == "none"),
):
    target = np.array([label(golden_csv[ids[n]]) for n in gold_all])
    fit = lambda m: LogisticRegression(C=C, class_weight="balanced", max_iter=2000).fit(X[gold_all[m]], target[m])
    oof = np.zeros(len(gold_all))
    for k in range(10):
        out = held_out(k)[gold_all]
        test = np.array([fold_of_group.get(find(catalog[n]["artistIds"][0])) == k for n in gold_all])
        if test.any():
            oof[test] = fit(~out).predict_proba(X[gold_all[test]])[:, 1]
    model = fit(np.ones(len(gold_all), bool))
    flags[name] = {"coef": model.coef_[0], "intercept": model.intercept_[0]}
    metrics[f"{name} AUC"] = float(roc_auc_score(target, oof))

print(json.dumps({k: round(v, 3) if isinstance(v, float) else v for k, v in metrics.items()}, indent=1))

if "--oof" in sys.argv:
    gold_target = {
        "speech": np.array([golden_csv[ids[n]]["isSkit"] == "yes" for n in gold_all]),
        "instrumental": np.array([golden_csv[ids[n]]["language"] == "none" for n in gold_all]),
    }
    rows = []
    seen = set()
    for k in range(10):
        out = held_out(k)
        test = np.array([n for n in np.where(out)[0] if n not in seen], int)
        if not len(test):
            continue
        seen.update(test.tolist())
        p = LR_WEIGHT * lr_probabilities(fit_lr(np.where((y >= 0) & ~out)[0]), test) + (1 - LR_WEIGHT) * ZS[test]
        train = ~out[gold_all]
        flag = {
            name: LogisticRegression(C=C, class_weight="balanced", max_iter=2000)
            .fit(X[gold_all[train]], target[train])
            .predict_proba(X[test])[:, 1]
            for name, target in gold_target.items()
        }
        for j, n in enumerate(test):
            by_root = [(r, float(p[j, rootof == i].sum())) for i, r in enumerate(roots)]
            top = np.argsort(-p[j])[:10]
            rows.append({
                "id": ids[n],
                "fold": k,
                "nodes": [{"slug": slugs[t], "p": round(float(p[j, t]), 4)} for t in top],
                "roots": [{"slug": r, "p": round(v, 4)} for r, v in sorted(by_root, key=lambda e: -e[1]) if v >= 0.02],
                "speech": round(float(flag["speech"][j]), 4),
                "instrumental": round(float(flag["instrumental"][j]), 4),
            })
    os.makedirs("/docs/recs-eval/phase3", exist_ok=True)
    with open("/docs/recs-eval/phase3/audio-oof.jsonl", "w") as f:
        f.writelines(json.dumps(r) + "\n" for r in rows)
    sys.exit(f"--oof: {len(rows)} songs written, heads not trained")
bad = [
    f"{name} {metrics[name]:.2f} < {base - MARGIN.get(name, 0.05):.2f}"
    for name, base in BASELINE.items()
    if metrics[name] < base - MARGIN.get(name, 0.05)
]
json.dump(metrics, open(D + "heads-eval.json", "w"), indent=1)
if bad:
    sys.exit("FAIL, below the specification: " + "; ".join(bad))

# --- final heads: trained on everything ---
final = fit_lr(np.where(y >= 0)[0])


def rounded(value):
    if isinstance(value, dict):
        return {k: rounded(v) for k, v in value.items()}
    if isinstance(value, (list, tuple, np.ndarray)):
        return [rounded(v) for v in value]
    if isinstance(value, (np.integer,)):
        return int(value)
    if isinstance(value, (float, np.floating)):
        return round(float(value), 7)
    return value


heads = rounded(
    {
        "version": HEADS_VERSION,
        "mean": mean,
        "nodes": [{"slug": s, "parent": parent[s]} for s in slugs],
        "lrWeight": LR_WEIGHT,
        "lr": {"classes": [slugs[c] for c in final.classes_], "coef": final.coef_, "intercept": final.intercept_},
        "zeroShot": {
            "temperature": TEMPERATURE,
            "prompts": {s: unit(np.array(text["nodes"][s])) for s in slugs},
            "mean": dict(zip(slugs, zs_mean)),
        },
        "axes": heads_axes,
        **flags,
    }
)
json.dump(heads, open("/out/heads.v2.json", "w"), separators=(",", ":"))


# --- reference outputs for the JS implementation, computed from the file just written ---
def outputs(n):
    lr = heads["lr"]
    x = unit(raw[n] - np.array(heads["mean"]))
    s = np.array(lr["coef"]) @ x + np.array(lr["intercept"])
    fitted = np.exp(s - s.max())
    fitted /= fitted.sum()
    p = np.zeros(len(slugs))
    p[[ix[c] for c in lr["classes"]]] = fitted
    p = LR_WEIGHT * p + (1 - LR_WEIGHT) * ZS[n]
    linear = lambda h: float(np.dot(h["coef"], x) + h["intercept"])
    axes = {}
    for name, head in heads["axes"].items():
        value = linear(head["ridge"])
        if "zero" in head:
            value = percentile(value, head["ridge"]["quantiles"]) + percentile(
                float(np.dot(raw[n], head["zero"]["direction"])), head["zero"]["quantiles"]
            )
        axes[name] = float(percentile(value, head["quantiles"]))
    by_root = {r: float(p[rootof == i].sum()) for i, r in enumerate(roots)}
    return {
        "id": ids[n],
        "emb": raw[n].tolist(),
        "topNode": slugs[int(p.argmax())],
        "roots": {r: v for r, v in by_root.items() if v >= 0.03},
        "axes": axes,
        "speech": float(1 / (1 + np.exp(-linear(heads["speech"])))),
        "instrumental": float(1 / (1 + np.exp(-linear(heads["instrumental"])))),
    }


json.dump([outputs(n) for n in range(0, len(ids), max(1, len(ids) // 20))], open(D + "heads-parity.json", "w"))
print("written: heads.v2.json, heads-eval.json, heads-parity.json")
