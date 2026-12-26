import { DualDeckEngine } from "@moodify/shared/audio/DualDeckEngine";
import type { GraphContext } from "@moodify/shared/audio/graph";
import { reverbIRPaths, webAudioService } from "@/lib/webAudio";
import { startAudioOutput } from "./audioOutput";
import workletUrl from "./deckWorklet.ts?worker&url";
import { WebDeck } from "./WebDeck";

/** Most of the catalogue is at this rate: no resampling, sample-exact ends. */
const SAMPLE_RATE = 44100;
/** A pause fades out within one quantum: let it out before the context stops. */
const SUSPEND_DELAY_MS = 60;

/** EQ, normalization, reverb and analyser: the browser player's graph, which follows the settings itself. */
interface DesktopEffects {
  setRunning(running: boolean): void;
}

export type DesktopEngine = DualDeckEngine<
  AudioContext & GraphContext,
  WebDeck,
  DesktopEffects
>;

/** The shared engine (decks, gapless, crossfade, AutoMix) on Web Audio + WebCodecs. */
export async function createDesktopEngine(): Promise<DesktopEngine> {
  const ctx = new AudioContext({ sampleRate: SAMPLE_RATE, latencyHint: "playback" });
  await ctx.audioWorklet.addModule(workletUrl);
  await startAudioOutput(ctx);
  return new DualDeckEngine<AudioContext & GraphContext, WebDeck, DesktopEffects>({
    ctx: ctx as unknown as AudioContext & GraphContext,
    createDeck: (name, destination, onChange, tailBus) =>
      new WebDeck(ctx, name, destination, onChange, tailBus),
    createEffects: (input, output) => {
      webAudioService.init(
        ctx,
        input as unknown as AudioNode,
        output as unknown as AudioNode,
      );
      return { setRunning: () => {} };
    },
    loadTailIR: async () => {
      const response = await fetch(reverbIRPaths.medium);
      return ctx.decodeAudioData(await response.arrayBuffer());
    },
    suspendDelayMs: SUSPEND_DELAY_MS,
  });
}
