import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  defaultFrequencies,
  equalizerPresets,
  type EqualizerPreset,
  type NormalizationMode,
  type ReverbRoomSize,
} from '@moodify/shared/lib/audioEffects';
import {
  PLAYBACK_RATE_PRESETS,
  resolvePlaybackRate,
  type PlaybackRatePreset,
} from '@moodify/shared/lib/playbackRate';
import type { EffectsSettings } from '@/audio/effects';
import { CROSSFADE_MAX_SEC } from '@moodify/shared/player/transitions';
import { kvStorage } from '@/lib/storage';

/**
 * Audio settings, same names, defaults and storage key as the web's
 * useAudioSettingsStore (frontend/src/lib/webAudio.ts). The player controller
 * applies them to the engine (speed, effects).
 */
interface AudioSettings {
  equalizerEnabled: boolean;
  equalizerGains: Record<string, number>;
  normalizationMode: NormalizationMode;
  waveAnalyzerEnabled: boolean;
  activePresetName: string;
  reverbEnabled: boolean;
  reverbMix: number;
  reverbRoomSize: ReverbRoomSize;
  playbackRateEnabled: boolean;
  playbackRatePreset: PlaybackRatePreset;
  playbackRate: number;
  /** In-app "Reduce motion" (web: same store); the OS setting counts too. */
  isReduceMotionEnabled: boolean;
  /** Mobile only: crossfade between tracks, seconds (0 = off, up to CROSSFADE_MAX_SEC). */
  crossfadeSeconds: number;
  /**
   * Mobile only: AutoMix, DJ-style transitions from the track analysis
   * (shared player/automix.ts). Pairs it can't mix use the crossfade setting.
   */
  automixEnabled: boolean;
}

interface AudioSettingsStore extends AudioSettings {
  setEqualizerEnabled: (enabled: boolean) => void;
  setEqualizerGain: (frequency: string, gain: number) => void;
  applyPreset: (preset: EqualizerPreset) => void;
  setNormalizationMode: (mode: NormalizationMode) => void;
  setWaveAnalyzerEnabled: (enabled: boolean) => void;
  setReverbEnabled: (enabled: boolean) => void;
  setReverbMix: (mix: number) => void;
  setReverbRoomSize: (size: ReverbRoomSize) => void;
  setPlaybackRateEnabled: (enabled: boolean) => void;
  setPlaybackRatePreset: (preset: PlaybackRatePreset) => void;
  setPlaybackRate: (rate: number) => void;
  setIsReduceMotionEnabled: (enabled: boolean) => void;
  setCrossfadeSeconds: (seconds: number) => void;
  setAutomixEnabled: (enabled: boolean) => void;
  resetAudioSettings: () => void;
}

const flat = () => ({ ...equalizerPresets[0].gains });

const DEFAULTS: AudioSettings = {
  equalizerEnabled: false,
  equalizerGains: flat(),
  normalizationMode: 'normal',
  waveAnalyzerEnabled: true,
  activePresetName: equalizerPresets[0].name,
  reverbEnabled: true,
  reverbMix: 0,
  reverbRoomSize: 'medium',
  playbackRateEnabled: false,
  playbackRatePreset: 'normal',
  playbackRate: 1,
  isReduceMotionEnabled: false,
  crossfadeSeconds: 0,
  automixEnabled: false,
};

export const useAudioSettingsStore = create<AudioSettingsStore>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      setEqualizerEnabled: (enabled) => set({ equalizerEnabled: enabled }),
      setEqualizerGain: (frequency, gain) =>
        set((state) => ({
          equalizerGains: { ...state.equalizerGains, [frequency]: gain },
          activePresetName: 'custom',
        })),
      applyPreset: (preset) =>
        set({ equalizerGains: { ...preset.gains }, activePresetName: preset.name }),
      setNormalizationMode: (mode) => set({ normalizationMode: mode }),
      setWaveAnalyzerEnabled: (enabled) => set({ waveAnalyzerEnabled: enabled }),
      setReverbEnabled: (enabled) => set({ reverbEnabled: enabled }),
      setReverbMix: (mix) => set({ reverbMix: Math.min(1, Math.max(0, mix)) }),
      setReverbRoomSize: (size) => set({ reverbRoomSize: size }),
      setPlaybackRateEnabled: (enabled) => set({ playbackRateEnabled: enabled }),
      setPlaybackRatePreset: (preset) =>
        set((state) => ({
          playbackRatePreset: preset,
          playbackRate: preset === 'custom' ? state.playbackRate : PLAYBACK_RATE_PRESETS[preset],
        })),
      setPlaybackRate: (rate) => set({ playbackRate: rate, playbackRatePreset: 'custom' }),
      setIsReduceMotionEnabled: (enabled) => set({ isReduceMotionEnabled: enabled }),
      setCrossfadeSeconds: (seconds) =>
        set({ crossfadeSeconds: Math.round(Math.min(CROSSFADE_MAX_SEC, Math.max(0, seconds))) }),
      setAutomixEnabled: (enabled) => set({ automixEnabled: enabled }),
      // Back to the defaults above (the web resets to a slightly different set);
      // Reduce motion, crossfade and AutoMix (other settings sections) stay.
      resetAudioSettings: () =>
        set(({ isReduceMotionEnabled, crossfadeSeconds, automixEnabled }) => ({
          ...DEFAULTS,
          equalizerGains: flat(),
          isReduceMotionEnabled,
          crossfadeSeconds,
          automixEnabled,
        })),
    }),
    {
      name: 'audio-settings-storage',
      storage: createJSONStorage(() => kvStorage),
      // Phase 2 stored speed only: fill in bands a saved state lacks.
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<AudioSettings>;
        return {
          ...current,
          ...saved,
          equalizerGains: Object.fromEntries(
            defaultFrequencies.map((f) => [f, saved.equalizerGains?.[f] ?? 0]),
          ),
        };
      },
    },
  ),
);

export const selectPlaybackRate = (s: AudioSettingsStore) =>
  resolvePlaybackRate(s.playbackRateEnabled, s.playbackRatePreset, s.playbackRate);

export const selectEffects = (s: AudioSettingsStore): EffectsSettings => ({
  equalizerEnabled: s.equalizerEnabled,
  equalizerGains: s.equalizerGains,
  normalizationMode: s.normalizationMode,
  reverbEnabled: s.reverbEnabled,
  reverbMix: s.reverbMix,
  reverbRoomSize: s.reverbRoomSize,
  waveAnalyzerEnabled: s.waveAnalyzerEnabled,
});
