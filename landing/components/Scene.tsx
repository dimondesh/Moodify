"use client";

import { useEffect, useRef, type RefObject } from "react";
import { drawBars } from "@/lib/bars";
import { COMPUTER, COVERS, devices, handedOver, PHONE, placeOf, TOP, type View, wayOver } from "@/lib/covers";
import { between, clamp, mix, type SceneState } from "@/lib/story";

const VIOLET = "#7b39ec";
const BLACK = "#0f0f0f";
/** Where violet ends on each step, as a share of the width; upright screens split by height. */
const SEAM = [0.62, -0.35, -0.35, 1.35, 0.5];
const SEAM_UPRIGHT = [0.6, -0.35, -0.35, 1.35, 0.5];
const REACH = 0.05;
const SHOTS = [PHONE, COMPUTER];

/** The wave of the logo: still at the ends, loudest in the middle. */
function wave(at: number, time: number, phase: number) {
  const envelope = Math.sin(Math.PI * at) ** 1.5;
  const sound =
    Math.sin(at * 34 + time * 1.1 + phase) * 0.55 +
    Math.sin(at * 57 - time * 0.8 + phase * 2) * 0.3 +
    Math.sin(at * 91 + time * 1.7) * 0.15;
  return envelope * sound;
}

/** Rounded once, so that a frame only copies pictures. */
function rounded(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  const side = (canvas.width = canvas.height = image.naturalWidth);
  const context = canvas.getContext("2d");
  context?.beginPath();
  context?.roundRect(0, 0, side, side, side * 0.035);
  context?.clip();
  context?.drawImage(image, 0, 0);
  return canvas;
}

/** Violet and black with a sound wave for a border, the records and their sound. */
export function Scene({ state }: { state: RefObject<SceneState> }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    const host = canvas?.parentElement;
    if (!canvas || !context || !host) return;

    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const pictures: (HTMLCanvasElement | undefined)[] = [];
    const screens: (HTMLImageElement | undefined)[] = [];
    let width = 0;
    let height = 0;
    let lean = 0;
    let target = 0;
    let frame = 0;
    let visible = true;
    let voiceLeft = 1;
    let last = 0;
    /** Seconds the scene has moved by itself. */
    let clock = 0;

    const drawCovers = (view: View) => {
      const places = COVERS.map((_, i) => ({ i, ...placeOf(i, state.current.progress, view) }));
      // The far ones first.
      places.sort((a, b) => a.depth - b.depth);
      for (const { i, x, y, size, depth } of places) {
        const picture = pictures[i];
        const reach = size / 2;
        if (!picture || size < 1 || x < -reach || y < -reach || x > width + reach || y > height + reach) continue;
        context.globalAlpha = i === TOP ? 1 : 0.35 + 0.65 * depth;
        context.drawImage(picture, x - reach, y - reach, size, size);
      }
      context.globalAlpha = 1;
    };

    /** The player on the phone and on the computer, their records dimmed: the bright one moves between them. */
    const drawDevices = (view: View, shown: number) => {
      const { phone, computer } = devices(view);
      [phone, computer].forEach(({ x, y, width: wide }, i) => {
        const picture = screens[i];
        if (!picture) return;
        const { width: own, height: tall } = SHOTS[i];
        context.globalAlpha = shown;
        context.drawImage(picture, x, y + (1 - shown) * height * 0.12, wide, (wide * tall) / own);
      });
      context.globalAlpha = 1;
    };

    /** The song: heard up to the cover, still ahead after it. */
    const drawSong = (view: View, shown: number) => {
      // From edge to edge, or from one device down to the other.
      const { x, y } = placeOf(TOP, 4, view);
      const heard = view.upright ? handedOver(view) : x / width;
      const point = (at: number) => (view.upright ? wayOver(view, at) : { x: at * width, y });
      const length = view.upright ? height * 0.35 : width;
      const loudness = view.upright ? width * 0.03 : height * 0.055;
      const steps = Math.ceil(length / 2);
      context.strokeStyle = "#fff";
      context.lineJoin = "round";
      context.lineWidth = 4;
      context.globalAlpha = shown;
      context.beginPath();
      for (let i = 0; i <= steps * heard; i++) {
        const way = i * 2;
        const off = Math.sin(way * 0.045 - view.time * 2) * Math.sin(way * 0.013 + 1) * loudness;
        const place = point(i / steps);
        context.lineTo(place.x + (view.upright ? off : 0), place.y + (view.upright ? 0 : off));
      }
      context.stroke();
      context.globalAlpha = shown * 0.35;
      context.beginPath();
      for (let i = Math.ceil(steps * heard); i <= steps; i++) {
        const place = point(i / steps);
        context.lineTo(place.x, place.y);
      }
      context.stroke();
      context.globalAlpha = 1;
    };

    const draw = (now: number) => {
      const { progress: at, raw, voice, paused } = state.current;
      const passed = Math.min(Math.max(now - last, 0) / 1000, 0.1);
      last = now;
      if (!paused) clock += passed;
      const time = reduced.matches ? 0 : clock;
      voiceLeft = reduced.matches ? Number(voice) : mix(voiceLeft, Number(voice), 1 - Math.exp(passed * -3.4));
      if (!paused) lean += (target - lean) * 0.05;
      const upright = height > width;
      const view = { width, height, upright, time, raw };
      const length = upright ? width : height;
      const across = upright ? height : width;
      const middle = across * (between(upright ? SEAM_UPRIGHT : SEAM, at) + lean * REACH);
      const loudness = across * (upright ? 0.06 : 0.11);

      context.fillStyle = BLACK;
      context.fillRect(0, 0, width, height);
      // The records are always in front of their sound; up to the first step the violet hides both.
      const opening = at < 1;
      if (opening) {
        if (at > 0) drawBars(context, view, at, voiceLeft);
        drawCovers(view);
      }

      context.fillStyle = VIOLET;
      context.beginPath();
      context.moveTo(0, 0);
      for (let i = 0; i <= length; i += 2) {
        const side = middle + wave(i / length, time, 0) * loudness;
        if (upright) context.lineTo(i, side);
        else context.lineTo(side, i);
      }
      if (upright) context.lineTo(width, 0);
      else context.lineTo(0, height);
      context.fill();

      if (!opening && at < 3) drawBars(context, view, at, voiceLeft);
      if (at > 3) {
        const shown = clamp((at - 3.6) / 0.4);
        drawSong(view, shown);
        drawDevices(view, shown);
      }
      if (!opening) drawCovers(view);
    };

    const loop = (now: number) => {
      draw(now);
      frame = visible && !reduced.matches ? requestAnimationFrame(loop) : 0;
    };
    const start = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(loop);
    };

    COVERS.forEach((name, i) => {
      const image = new Image();
      image.onload = () => {
        pictures[i] = rounded(image);
        if (reduced.matches) start();
      };
      image.src = `/covers/${name}.webp`;
    });

    SHOTS.forEach(({ src }, i) => {
      const image = new Image();
      image.onload = () => {
        screens[i] = image;
        if (reduced.matches) start();
      };
      image.src = src;
    });

    const resize = new ResizeObserver(() => {
      const density = Math.min(devicePixelRatio, 2);
      width = host.clientWidth;
      height = host.clientHeight;
      canvas.width = width * density;
      canvas.height = height * density;
      context.setTransform(density, 0, 0, density, 0, 0);
      context.imageSmoothingQuality = "high";
      draw(performance.now());
    });
    resize.observe(host);

    const seen = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      if (visible) start();
    });
    seen.observe(host);

    const onMove = (event: PointerEvent) => {
      // Before the first measure there is no width: dividing by it would spoil `lean` for good.
      if (event.pointerType === "mouse" && width) target = (event.clientX / width) * 2 - 1;
    };
    const onLeave = () => (target = 0);
    const onScroll = () => reduced.matches && start();
    host.addEventListener("pointermove", onMove);
    host.addEventListener("pointerleave", onLeave);
    reduced.addEventListener("change", start);
    addEventListener("scroll", onScroll, { passive: true });
    // The voice switch, with reduced motion.
    host.addEventListener("click", onScroll);

    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      seen.disconnect();
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerleave", onLeave);
      reduced.removeEventListener("change", start);
      removeEventListener("scroll", onScroll);
      host.removeEventListener("click", onScroll);
    };
  }, [state]);

  return <canvas ref={canvasRef} className="scene" aria-hidden />;
}
