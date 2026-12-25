import { AudioContext, AudioNode } from 'react-native-audio-api';
import { DualDeckEngine } from '@moodify/shared/audio/DualDeckEngine';
import type { GraphContext } from '@moodify/shared/audio/graph';
import { Deck } from './Deck';
import { AudioEffects } from './effects';

/** AutoMix tail reverb: its impulse response. */
const TAIL_IR = require('../../assets/ir/medium-room.wav');

/** The shared engine (decks, gapless, crossfade, AutoMix) on react-native-audio-api. */
export class RNAudioEngine extends DualDeckEngine<AudioContext & GraphContext, Deck, AudioEffects> {
  constructor() {
    const ctx = new AudioContext();
    super({
      ctx: ctx as AudioContext & GraphContext,
      createDeck: (name, destination, onChange, tailBus) =>
        new Deck(ctx, name, destination, onChange, tailBus),
      createEffects: (input, output) =>
        new AudioEffects(ctx, input as unknown as AudioNode, output as unknown as AudioNode),
      loadTailIR: () => ctx.decodeAudioData(TAIL_IR),
    });
  }
}

let engine: RNAudioEngine | null = null;

/** One engine (one AudioContext) for the app's lifetime. */
export function getAudioEngine(): RNAudioEngine {
  if (!engine) engine = new RNAudioEngine();
  return engine;
}
