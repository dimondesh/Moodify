// frontend/src/components/ui/WaveAnalyzer.tsx

import React, { useRef, useEffect, useCallback, useState } from "react";
import { useAudioSettingsStore, webAudioService } from "@/lib/webAudio";
import { useReducedMotion } from "@/hooks/useReducedMotion";

interface WaveAnalyzerProps {
  width?: number;
  height?: number;
}

const FPS = 60;
/** "Reduce motion" (app setting or OS): half the redraws. */
const REDUCED_MOTION_FPS = 30;
/** How much sound the line shows (46 ms at 44.1 kHz). */
const WAVE_SAMPLES = 2048;
/** The output clock jitters: follow it slowly, but jump after a pause or a new device. */
const CLOCK_SMOOTHING = 0.05;
const CLOCK_JUMP_SEC = 0.04;

/**
 * Sound is rendered ahead of what is heard and in bursts (1024 samples in the
 * desktop app), so the newest samples stand still for some frames and then
 * jump. This reads the wave at the time heard now, which moves evenly.
 */
class HeardWave {
  private data = new Uint8Array(0);
  /** Context time minus page time, seconds. */
  private offset: number | null = null;

  read(analyser: AnalyserNode, context: AudioContext, now: number): Uint8Array {
    if (this.data.length !== analyser.fftSize) {
      this.data = new Uint8Array(analyser.fftSize);
    }
    const data = this.data as Uint8Array<ArrayBuffer>;
    // A burst may land in between: the samples and their time must match.
    let rendered = context.currentTime;
    for (let attempt = 0; attempt < 3; attempt++) {
      analyser.getByteTimeDomainData(data);
      const after = context.currentTime;
      if (after === rendered) break;
      rendered = after;
    }

    const newest = data.length - WAVE_SAMPLES;
    const behind = (rendered - this.heardTime(context, now, rendered)) * context.sampleRate;
    const start = Math.min(newest, Math.max(0, Math.round(newest - behind)));
    return data.subarray(start, start + WAVE_SAMPLES);
  }

  private heardTime(context: AudioContext, now: number, rendered: number): number {
    const { contextTime, performanceTime } = context.getOutputTimestamp?.() ?? {};
    if (!contextTime || !performanceTime) return rendered;
    const offset = contextTime - performanceTime / 1000;
    this.offset =
      this.offset === null || Math.abs(offset - this.offset) > CLOCK_JUMP_SEC
        ? offset
        : this.offset + (offset - this.offset) * CLOCK_SMOOTHING;
    return now / 1000 + this.offset;
  }
}

function setupCanvas(
  canvas: HTMLCanvasElement,
  logicalWidth: number,
  logicalHeight: number,
) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(logicalWidth * dpr);
  canvas.height = Math.round(logicalHeight * dpr);
  canvas.style.width = `${logicalWidth}px`;
  canvas.style.height = `${logicalHeight}px`;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(dpr, dpr);
  }
}

const WaveAnalyzer: React.FC<WaveAnalyzerProps> = ({
  width = 120,
  height = 30,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const animationFrameId = useRef<number | null>(null);

  const [heardWave] = useState(() => new HeardWave());
  const lastDrawTimeRef = useRef<number>(0);

  const waveAnalyzerEnabled = useAudioSettingsStore(
    (state) => state.waveAnalyzerEnabled,
  );
  const reducedMotion = useReducedMotion();
  const frameIntervalRef = useRef(1000 / FPS);
  useEffect(() => {
    frameIntervalRef.current = 1000 / (reducedMotion ? REDUCED_MOTION_FPS : FPS);
  }, [reducedMotion]);

  const draw = useCallback(
    (timestamp: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;

      const elapsed = timestamp - lastDrawTimeRef.current;

      animationFrameId.current = requestAnimationFrame(draw);

      const frameInterval = frameIntervalRef.current;
      // Small tolerance: rAF ticks jitter around the display's 16.7 ms.
      if (elapsed < frameInterval - 1) {
        return;
      }

      lastDrawTimeRef.current =
        elapsed >= frameInterval
          ? timestamp - (elapsed % frameInterval)
          : timestamp;

      const canvasCtx = canvas.getContext("2d");
      const analyser = webAudioService.getAnalyserNode();
      const audioContext = webAudioService.getAudioContext();

      if (!canvasCtx || !analyser || !audioContext) {
        canvasCtx?.clearRect(0, 0, width, height);
        return;
      }

      canvasCtx.clearRect(0, 0, width, height);
      canvasCtx.lineWidth = 1;
      canvasCtx.strokeStyle = "#8b5cf6";
      canvasCtx.beginPath();

      if (
        audioContext.state === "suspended" ||
        audioContext.state === "closed"
      ) {
        canvasCtx.moveTo(0, height / 2);
        canvasCtx.lineTo(width, height / 2);
      } else {
        const wave = heardWave.read(analyser, audioContext, timestamp);
        const sliceWidth = width / (wave.length - 1);
        let x = 0;

        for (let i = 0; i < wave.length; i++) {
          const v = wave[i] / 128.0;
          const y = (v * height) / 2;
          if (i === 0) {
            canvasCtx.moveTo(x, y);
          } else {
            canvasCtx.lineTo(x, y);
          }
          x += sliceWidth;
        }
      }

      canvasCtx.stroke();
    },
    [width, height, heardWave],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const applyCanvasSize = () => setupCanvas(canvas, width, height);

    applyCanvasSize();
    window.addEventListener("resize", applyCanvasSize);

    return () => {
      window.removeEventListener("resize", applyCanvasSize);
    };
  }, [width, height]);

  useEffect(() => {
    const startAnimation = () => {
      if (!animationFrameId.current) {
        lastDrawTimeRef.current = performance.now();
        animationFrameId.current = requestAnimationFrame(draw);
      }
    };

    const stopAnimation = () => {
      if (animationFrameId.current) {
        cancelAnimationFrame(animationFrameId.current);
        animationFrameId.current = null;
      }
      const canvasCtx = canvasRef.current?.getContext("2d");
      if (canvasCtx) {
        canvasCtx.clearRect(0, 0, width, height);
      }
    };

    if (waveAnalyzerEnabled) {
      startAnimation();
    } else {
      stopAnimation();
    }

    return () => {
      stopAnimation();
    };
  }, [waveAnalyzerEnabled, draw, width, height]);

  if (!waveAnalyzerEnabled) {
    return null;
  }

  return (
    <canvas
      ref={canvasRef}
      className="rounded-full overflow-hidden"
      style={{
        transform: "scaleX(1.2)",
        transformOrigin: "center",
      }}
    />
  );
};

export default WaveAnalyzer;
