// frontend/src/lib/webAudio.ts

/* eslint-disable no-empty */
/* eslint-disable @typescript-eslint/no-unused-vars */
/* eslint-disable @typescript-eslint/no-explicit-any */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  PLAYBACK_RATE_PRESETS,
  inferPlaybackRatePreset,
  type PlaybackRatePreset,
} from "@moodify/shared/lib/playbackRate";

import {
  defaultFrequencies,
  equalizerPresets,
  reverbIRFiles,
  NORMALIZATION_PARAMS,
  type EqualizerPreset,
  type NormalizationMode,
  type ReverbRoomSize,
} from "@moodify/shared/lib/audioEffects";

export {
  defaultFrequencies,
  equalizerPresets,
  type EqualizerPreset,
  type NormalizationMode,
  type ReverbRoomSize,
} from "@moodify/shared/lib/audioEffects";

export const reverbIRPaths = Object.fromEntries(
  Object.entries(reverbIRFiles).map(([size, file]) => [size, `/ir/${file}`]),
) as Record<ReverbRoomSize, string>;

export {
  PLAYBACK_RATE_PRESETS,
  inferPlaybackRatePreset,
  resolvePlaybackRate,
  type PlaybackRatePreset,
} from "@moodify/shared/lib/playbackRate";

interface AudioSettings {
  equalizerEnabled: boolean;
  equalizerGains: { [key: string]: number };
  normalizationMode: NormalizationMode;
  waveAnalyzerEnabled: boolean;
  activePresetName: string;
  reverbEnabled: boolean;
  reverbMix: number;
  reverbRoomSize: ReverbRoomSize;
  playbackRateEnabled: boolean;
  playbackRatePreset: PlaybackRatePreset;
  playbackRate: number;
  isReduceMotionEnabled: boolean;
  /** Desktop app only: crossfade between tracks, seconds (0 = off, up to CROSSFADE_MAX_SEC). */
  crossfadeSeconds: number;
  /** Desktop app only: AutoMix (shared player/automix.ts). Pairs it can't mix use the crossfade. */
  automixEnabled: boolean;
}

interface AudioStore extends AudioSettings {
  setEqualizerEnabled: (enabled: boolean) => void;
  setEqualizerGain: (frequency: string, gain: number) => void;
  setNormalizationMode: (mode: NormalizationMode) => void;
  setWaveAnalyzerEnabled: (enabled: boolean) => void;
  applyPreset: (preset: EqualizerPreset) => void;
  resetAudioSettings: () => void;
  updateCustomPreset: () => void;
  setReverbEnabled: (enabled: boolean) => void;
  setReverbMix: (mix: number) => void;
  setReverbRoomSize: (size: ReverbRoomSize) => Promise<void>;
  setPlaybackRateEnabled: (enabled: boolean) => void;
  setPlaybackRatePreset: (preset: PlaybackRatePreset) => void;
  setPlaybackRate: (rate: number) => void;
  setIsReduceMotionEnabled: (isLoading: boolean) => void;
  setCrossfadeSeconds: (seconds: number) => void;
  setAutomixEnabled: (enabled: boolean) => void;
}

export const useAudioSettingsStore = create<AudioStore>()(
  persist(
    (set) => ({
      equalizerEnabled: false,
      equalizerGains: { ...equalizerPresets[0].gains },
      normalizationMode: "normal",
      waveAnalyzerEnabled: true,
      activePresetName: equalizerPresets[0].name,
      reverbEnabled: true,
      reverbMix: 0,
      reverbRoomSize: "medium",
      playbackRateEnabled: false,
      playbackRatePreset: "normal",
      playbackRate: 1.0,
      isReduceMotionEnabled: false,
      crossfadeSeconds: 0,
      automixEnabled: false,

      setCrossfadeSeconds: (seconds) => set({ crossfadeSeconds: seconds }),
      setAutomixEnabled: (enabled) => set({ automixEnabled: enabled }),

      setIsReduceMotionEnabled: (enabled) =>
        set({ isReduceMotionEnabled: enabled }),

      setEqualizerEnabled: (enabled) => {
        set({ equalizerEnabled: enabled });
        webAudioService.applySettingsToGraph();
      },
      setEqualizerGain: (frequency, gain) => {
        set((state) => ({
          equalizerGains: {
            ...state.equalizerGains,
            [frequency]: gain,
          },
          activePresetName: "custom",
        }));
        webAudioService.applySettingsToGraph();
      },
      setNormalizationMode: (mode) => {
        set({ normalizationMode: mode });
        webAudioService.applySettingsToGraph();
      },
      setWaveAnalyzerEnabled: (enabled) =>
        set({ waveAnalyzerEnabled: enabled }),
      applyPreset: (preset) => {
        set({
          equalizerGains: { ...preset.gains },
          activePresetName: preset.name,
        });
        webAudioService.applySettingsToGraph();
      },
      resetAudioSettings: () => {
        set({
          equalizerEnabled: false,
          equalizerGains: { ...equalizerPresets[0].gains },
          normalizationMode: "off",
          waveAnalyzerEnabled: true,
          activePresetName: equalizerPresets[0].name,
          reverbEnabled: false,
          reverbMix: 0.5,
          reverbRoomSize: "medium",
          playbackRateEnabled: false,
          playbackRatePreset: "normal",
          playbackRate: 1.0,
        });
        webAudioService.applySettingsToGraph();
      },
      updateCustomPreset: () => {
        set({ activePresetName: "custom" });
      },
      setReverbEnabled: (enabled) => {
        set({ reverbEnabled: enabled });
        webAudioService.applySettingsToGraph();
      },
      setReverbMix: (mix) => {
        set({ reverbMix: mix });
        webAudioService.applySettingsToGraph();
      },
      setReverbRoomSize: async (size) => {
        set({ reverbRoomSize: size });
        await webAudioService.loadIRFile(size);
      },
      setPlaybackRateEnabled: (enabled) => {
        set({ playbackRateEnabled: enabled });
      },
      setPlaybackRatePreset: (preset) => {
        set((state) => ({
          playbackRatePreset: preset,
          playbackRate:
            preset === "custom"
              ? state.playbackRate
              : PLAYBACK_RATE_PRESETS[preset],
        }));
      },
      setPlaybackRate: (rate) => {
        set({ playbackRate: rate, playbackRatePreset: "custom" });
      },
    }),
    {
      name: "audio-settings-storage",
      version: 6,
      migrate: (persistedState: any, version) => {
        if (version < 2 && persistedState) {
          persistedState.reverbEnabled = false;
          persistedState.reverbMix = 0.5;
          persistedState.reverbRoomSize = "medium";
        }
        if (version < 3 && persistedState) {
          persistedState.playbackRateEnabled = false;
          persistedState.playbackRate = 0.85;
        }
        if (version < 4 && persistedState) {
          persistedState.analyzerSmoothness = "medium";
        }
        if (version < 5 && persistedState) {
          delete persistedState.analyzerSmoothness;
        }
        if (version < 6 && persistedState) {
          const rate = persistedState.playbackRate ?? 1.0;
          persistedState.playbackRatePreset = inferPlaybackRatePreset(rate);
        }
        return persistedState as AudioStore;
      },
    },
  ),
);

class WebAudioService {
  private static instance: WebAudioService;
  private audioContext: AudioContext | null = null;
  private inputNode: AudioNode | null = null;
  private outputNode: AudioNode | null = null;

  private analyserNode: AnalyserNode | null = null;
  private gainNodes: { [key: string]: BiquadFilterNode } = {};
  private compressorNode: DynamicsCompressorNode | null = null;
  private internalOutputNode: GainNode | null = null;

  private convolverNode: ConvolverNode | null = null;
  private dryGainNode: GainNode | null = null;
  private wetGainNode: GainNode | null = null;
  private irBufferCache: Map<ReverbRoomSize, AudioBuffer> = new Map();

  private constructor() {}

  public static getInstance(): WebAudioService {
    if (!WebAudioService.instance) {
      WebAudioService.instance = new WebAudioService();
    }
    return WebAudioService.instance;
  }

  public init(context: AudioContext, input: AudioNode, output: AudioNode) {
    if (
      this.audioContext === context &&
      this.inputNode === input &&
      this.outputNode === output &&
      Object.keys(this.gainNodes).length === defaultFrequencies.length &&
      this.convolverNode &&
      this.dryGainNode &&
      this.wetGainNode
    ) {
      this.applySettingsToGraph();
      return;
    }

    this.audioContext = context;
    this.inputNode = input;
    this.outputNode = output;

    this.cleanupNodes();

    this.internalOutputNode = this.audioContext.createGain();
    this.analyserNode = this.audioContext.createAnalyser();
    this.compressorNode = this.audioContext.createDynamicsCompressor();

    this.convolverNode = this.audioContext.createConvolver();
    this.dryGainNode = this.audioContext.createGain();
    this.wetGainNode = this.audioContext.createGain();

    // More than the wave shows: it looks back from what is rendered to what is
    // heard, which is further behind on Bluetooth (WaveAnalyzer).
    this.analyserNode.fftSize = 16384;
    this.analyserNode.minDecibels = -90;
    this.analyserNode.maxDecibels = -10;
    this.analyserNode.smoothingTimeConstant = 0.85;

    defaultFrequencies.map(Number).forEach((freq) => {
      const filter = this.audioContext!.createBiquadFilter();
      filter.type = "peaking";
      filter.frequency.value = freq;
      filter.Q.value = 1;
      filter.gain.value = 0;
      this.gainNodes[freq.toString()] = filter;
    });

    console.log("WebAudioService initialized. Connecting nodes...");

    const currentRoomSize = useAudioSettingsStore.getState().reverbRoomSize;
    this.loadIRFile(currentRoomSize).then(() => {
      this.applySettingsToGraph();
    });
  }

  private cleanupNodes() {
    if (!this.audioContext) return;

    try {
      if (this.inputNode) this.inputNode.disconnect();
    } catch (e) {
      console.warn("Error disconnecting input node during cleanup:", e);
    }

    Object.values(this.gainNodes).forEach((filter) => {
      try {
        filter.disconnect();
      } catch (e) {
        console.warn("Error disconnecting gain node during cleanup:", e);
      }
    });
    this.gainNodes = {};

    try {
      if (this.compressorNode) this.compressorNode.disconnect();
    } catch (e) {
      console.warn("Error disconnecting compressor node during cleanup:", e);
    }
    this.compressorNode = null;

    try {
      if (this.convolverNode) this.convolverNode.disconnect();
    } catch (e) {
      console.warn("Error disconnecting convolver node during cleanup:", e);
    }
    this.convolverNode = null;

    try {
      if (this.dryGainNode) this.dryGainNode.disconnect();
    } catch (e) {
      console.warn("Error disconnecting dryGain node during cleanup:", e);
    }
    this.dryGainNode = null;

    try {
      if (this.wetGainNode) this.wetGainNode.disconnect();
    } catch (e) {
      console.warn("Error disconnecting wetGain node during cleanup:", e);
    }
    this.wetGainNode = null;

    try {
      if (this.analyserNode) this.analyserNode.disconnect();
    } catch (e) {
      console.warn("Error disconnecting analyser node during cleanup:", e);
    }
    this.analyserNode = null;

    try {
      if (this.internalOutputNode) this.internalOutputNode.disconnect();
    } catch (e) {
      console.warn("Error disconnecting internalOutputNode during cleanup:", e);
    }
    this.internalOutputNode = null;
  }

  public async loadIRFile(roomSize: ReverbRoomSize): Promise<void> {
    if (!this.audioContext || !this.convolverNode) {
      console.warn("AudioContext or ConvolverNode not ready for IR loading.");
      return;
    }

    if (this.irBufferCache.has(roomSize)) {
      this.convolverNode.buffer = this.irBufferCache.get(roomSize)!;
      console.log(`IR file for ${roomSize} loaded from memory cache.`);
      this.applySettingsToGraph();
      return;
    }

    const url = reverbIRPaths[roomSize];
    if (!url) {
      console.error(`No IR path defined for room size: ${roomSize}`);
      return;
    }

    try {
      const cacheName = "moodify-ir-files-cache";
      const cache = await caches.open(cacheName);
      let response = await cache.match(url);

      if (!response) {
        console.log(
          `[Cache] IR file not found for ${url}. Fetching from network and caching...`,
        );
        const fetchResponse = await fetch(url);
        if (!fetchResponse.ok) {
          throw new Error(
            `Failed to fetch IR file: ${fetchResponse.status} ${fetchResponse.statusText}`,
          );
        }

        await cache.put(url, fetchResponse.clone());
        response = fetchResponse;
      } else {
        console.log(`[Cache] IR file for ${url} loaded from Cache Storage.`);
      }

      const arrayBuffer = await response.arrayBuffer();
      const audioBuffer = await this.audioContext.decodeAudioData(arrayBuffer);

      this.irBufferCache.set(roomSize, audioBuffer);
      this.convolverNode.buffer = audioBuffer;
      console.log(`IR file for ${roomSize} loaded and set.`);
      this.applySettingsToGraph();
    } catch (error) {
      console.error(
        `Error loading or decoding IR file for ${roomSize}:`,
        error,
      );
      if (this.convolverNode) {
        this.convolverNode.buffer = null;
      }
      this.applySettingsToGraph();
    }
  }

  public applySettingsToGraph() {
    if (
      !this.audioContext ||
      !this.inputNode ||
      !this.outputNode ||
      !this.internalOutputNode ||
      !this.convolverNode ||
      !this.dryGainNode ||
      !this.wetGainNode ||
      !this.compressorNode ||
      !this.analyserNode
    ) {
      console.warn(
        "WebAudioService not fully initialized. Cannot apply settings to graph.",
      );
      return;
    }

    const settings = useAudioSettingsStore.getState();

    try {
      this.inputNode.disconnect();
    } catch (e) {}
    Object.values(this.gainNodes).forEach((filter) => {
      try {
        filter.disconnect();
      } catch (e) {}
    });
    try {
      this.compressorNode.disconnect();
    } catch (e) {}
    try {
      this.dryGainNode.disconnect();
    } catch (e) {}
    try {
      this.convolverNode.disconnect();
    } catch (e) {}
    try {
      this.wetGainNode.disconnect();
    } catch (e) {}
    try {
      this.internalOutputNode.disconnect();
    } catch (e) {}
    try {
      this.analyserNode.disconnect();
    } catch (e) {}

    let currentNode: AudioNode = this.inputNode;

    if (settings.equalizerEnabled) {
      defaultFrequencies.map(Number).forEach((freqNum) => {
        const freqStr = freqNum.toString();
        const filter = this.gainNodes[freqStr];
        if (filter) {
          filter.gain.value = settings.equalizerGains[freqStr] || 0;
          currentNode.connect(filter);
          currentNode = filter;
        }
      });
    }

    if (settings.normalizationMode !== "off") {
      this.applyNormalizationSettings(settings.normalizationMode);
      currentNode.connect(this.compressorNode);
      currentNode = this.compressorNode;
    } else {
    }

    if (settings.reverbEnabled && this.convolverNode.buffer) {
      try {
        currentNode.disconnect(this.internalOutputNode);
      } catch (e) {}

      currentNode.connect(this.dryGainNode);
      currentNode.connect(this.convolverNode);

      this.dryGainNode.gain.value = 1 - settings.reverbMix;
      this.wetGainNode.gain.value = settings.reverbMix;

      this.convolverNode.connect(this.wetGainNode);

      this.dryGainNode.connect(this.internalOutputNode);
      this.wetGainNode.connect(this.internalOutputNode);

      currentNode = this.internalOutputNode;
    } else {
      if (this.dryGainNode) this.dryGainNode.gain.value = 1;
      if (this.wetGainNode) this.wetGainNode.gain.value = 0;
      currentNode.connect(this.internalOutputNode);
      currentNode = this.internalOutputNode;
    }

    if (settings.waveAnalyzerEnabled) {
      try {
        this.internalOutputNode.disconnect(this.analyserNode);
      } catch (e) {}
      this.internalOutputNode.connect(this.analyserNode);
    } else {
      try {
        this.internalOutputNode.disconnect(this.analyserNode);
      } catch (e) {}
    }

    try {
      this.internalOutputNode.disconnect(this.outputNode);
    } catch (e) {}
    this.internalOutputNode.connect(this.outputNode);

    console.log("WebAudioService audio graph rebuilt.");
  }

  private applyNormalizationSettings(mode: NormalizationMode) {
    if (!this.compressorNode || !this.audioContext) return;
    const now = this.audioContext.currentTime;
    const params =
      mode === "off"
        ? { threshold: 0, ratio: 1, attack: 0.003, release: 0.25 }
        : NORMALIZATION_PARAMS[mode];
    this.compressorNode.threshold.setValueAtTime(params.threshold, now);
    this.compressorNode.ratio.setValueAtTime(params.ratio, now);
    this.compressorNode.attack.setValueAtTime(params.attack, now);
    this.compressorNode.release.setValueAtTime(params.release, now);
  }

  public getAnalyserNode(): AnalyserNode | null {
    return this.analyserNode;
  }

  public getAudioContext(): AudioContext | null {
    return this.audioContext;
  }
}

export const webAudioService = WebAudioService.getInstance();

useAudioSettingsStore.subscribe((state, prevState) => {
  if (
    webAudioService.getAudioContext() &&
    webAudioService.getAudioContext()?.state !== "closed"
  ) {
    const equalizerGainsChanged = Object.keys(state.equalizerGains).some(
      (key) => state.equalizerGains[key] !== prevState.equalizerGains[key],
    );

    if (
      state.equalizerEnabled !== prevState.equalizerEnabled ||
      state.normalizationMode !== prevState.normalizationMode ||
      state.waveAnalyzerEnabled !== prevState.waveAnalyzerEnabled ||
      equalizerGainsChanged ||
      (state.activePresetName === "Custom" &&
        prevState.activePresetName !== "Custom") ||
      state.reverbEnabled !== prevState.reverbEnabled ||
      state.reverbMix !== prevState.reverbMix
    ) {
      webAudioService.applySettingsToGraph();
    }

    if (state.reverbRoomSize !== prevState.reverbRoomSize) {
    }
  }
});
