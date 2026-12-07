import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import {
  PLAYBACK_RATE_PRESETS,
  resolvePlaybackRate,
  type PlaybackRatePreset,
} from '@moodify/shared/lib/playbackRate';
import { kvStorage } from '@/lib/storage';

/**
 * Audio settings, same names as the web's useAudioSettingsStore
 * (frontend/src/lib/webAudio.ts). Phase 2 has playback speed only; phase 6
 * adds EQ, reverb, normalization and the analyser here.
 */
interface AudioSettingsStore {
  playbackRateEnabled: boolean;
  playbackRatePreset: PlaybackRatePreset;
  playbackRate: number;
  setPlaybackRateEnabled: (enabled: boolean) => void;
  setPlaybackRatePreset: (preset: PlaybackRatePreset) => void;
  setPlaybackRate: (rate: number) => void;
}

export const useAudioSettingsStore = create<AudioSettingsStore>()(
  persist(
    (set) => ({
      playbackRateEnabled: false,
      playbackRatePreset: 'normal',
      playbackRate: 1,
      setPlaybackRateEnabled: (enabled) => set({ playbackRateEnabled: enabled }),
      setPlaybackRatePreset: (preset) =>
        set((state) => ({
          playbackRatePreset: preset,
          playbackRate: preset === 'custom' ? state.playbackRate : PLAYBACK_RATE_PRESETS[preset],
        })),
      setPlaybackRate: (rate) => set({ playbackRate: rate, playbackRatePreset: 'custom' }),
    }),
    { name: 'audio-settings-storage', storage: createJSONStorage(() => kvStorage) },
  ),
);

export const selectPlaybackRate = (s: AudioSettingsStore) =>
  resolvePlaybackRate(s.playbackRateEnabled, s.playbackRatePreset, s.playbackRate);
