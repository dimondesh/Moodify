import { barsLine, type View } from "./covers";
import { clamp, ease, mix } from "./story";

const VIOLET = "#7b39ec";

/** A steady pattern that looks like music: loud on the beat, phrases of eight. */
function music(k: number) {
  const beat = ((k % 8) + 8) % 8 === 0 ? 0.32 : 0;
  return 0.3 + 0.42 * Math.abs(Math.sin(k * 0.83) * Math.cos(k * 0.21)) + beat;
}

/** Words with breaths between them. */
function singing(k: number) {
  const phrase = clamp(Math.sin(k * 0.16) * 2 + 0.7);
  return phrase * (0.25 + 0.55 * Math.abs(Math.sin(k * 0.57) * Math.cos(k * 0.13 + 1)));
}

/**
 * The sound as bars. First a song: violet is the music, white is the voice
 * over it, `voiceLeft` sweeps the voice away. Then two songs, violet and
 * white: the second comes in and its beats land on the beats of the first.
 */
export function drawBars(context: CanvasRenderingContext2D, view: View, progress: number, voiceLeft: number) {
  const { width, height, upright, time, raw } = view;
  const shown = clamp(progress * 1.6 - 0.6) * clamp((3 - progress) * 2.2 - 0.6);
  if (!shown) return;
  const two = clamp(progress - 1);
  const gap = upright ? 9 : 15;
  const bar = gap * 0.6;
  const line = barsLine(view);
  const loud = height * (upright || height < 500 ? 0.15 : 0.21) * shown;
  const meet = ease(clamp((raw - 1.72) / 0.45));
  const middle = Math.round(width / 2 / gap);

  const one = (x: number, half: number, color: string) => {
    if (half < 1) return;
    context.fillStyle = color;
    context.beginPath();
    context.roundRect(x - bar / 2, line - half, bar, half * 2, bar / 2);
    context.fill();
  };

  const count = Math.ceil(width / gap) + 1;
  for (let i = 0; i < count; i++) {
    const x = i * gap;
    const at = x / width;
    const k = i - middle;
    const alive = 0.86 + 0.14 * Math.sin(time * 3.4 + k * 0.9);
    // The sweep runs from left to right.
    const voice = singing(k) * ease(clamp(voiceLeft * 1.7 - (1 - at) * 0.7));
    const ending = mix(1, 1 - ease(clamp((at - 0.42) / 0.22)), two);
    const first = music(k) * alive * ending;
    if (two < 1) one(x, (first + voice * alive) * loud * (1 - two), "#fff");
    one(x, first * loud, VIOLET);
  }
  if (!two) return;

  // The beats they share.
  const hit = ease(clamp((meet - 0.8) / 0.2)) * two * shown;
  context.fillStyle = "#fff";
  context.globalAlpha = hit * 0.55;
  for (const k of [-8, 0, 8]) context.fillRect((middle + k) * gap - 1, line - loud * 1.1, 2, loud * 2.2);
  context.globalAlpha = 1;

  // The next song slides in until its beats are on the beats.
  const late = (1 - meet) * gap * 5.5;
  for (let i = 0; i < count + 6; i++) {
    const x = i * gap + late;
    const at = x / width;
    const k = i - middle;
    const alive = 0.86 + 0.14 * Math.sin(time * 3.4 + k * 0.9);
    const starting = ease(clamp((at - 0.36) / 0.22)) * two;
    const both = at > 0.36 && at < 0.64;
    context.globalAlpha = both ? 0.92 : 1;
    one(x, music(k) * alive * starting * loud * (both ? 0.72 : 1), "#fff");
    context.globalAlpha = 1;
  }
}
