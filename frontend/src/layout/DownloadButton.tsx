// frontend/src/components/ui/DownloadButton.tsx

import React, { memo, useEffect, useRef, useState } from "react";
import { useOfflineStore } from "@/stores/useOfflineStore";
import { Button } from "@/components/ui/button";
import toast from "react-hot-toast";
import { useTranslation } from "react-i18next";
import { useReducedMotion } from "@/hooks/useReducedMotion";

type ItemType = "albums" | "playlists";

/** Time constant of the ring's glide toward the real progress (ms). */
const RING_EASE_MS = 280;

/**
 * Ring that glides toward the store's real percentage instead of jumping.
 * Animated per frame through refs, so React doesn't re-render each frame.
 */
const ProgressRing = ({
  progress,
  reducedMotion,
}: {
  progress: number;
  reducedMotion: boolean;
}) => {
  const arcRef = useRef<SVGCircleElement>(null);
  const targetRef = useRef(progress);
  const shownRef = useRef(0);

  const reducedMotionRef = useRef(reducedMotion);

  useEffect(() => {
    targetRef.current = progress;
    reducedMotionRef.current = reducedMotion;
  }, [progress, reducedMotion]);

  useEffect(() => {
    const apply = (value: number) => {
      arcRef.current?.style.setProperty(
        "stroke-dashoffset",
        String(100 - value),
      );
    };
    apply(shownRef.current);
    let raf = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(now - last, 100);
      last = now;
      const target = targetRef.current;
      let shown = shownRef.current;
      if (reducedMotionRef.current) {
        shown = target;
      } else if (target > shown) {
        shown += (target - shown) * (1 - Math.exp(-dt / RING_EASE_MS));
        if (target - shown < 0.05) shown = target;
      } else {
        shown = target;
      }
      if (shown !== shownRef.current) {
        shownRef.current = shown;
        apply(shown);
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const waiting = progress === 0;

  return (
    <div className="relative size-8">
      <svg className="size-8 -rotate-90" viewBox="0 0 24 24" fill="none">
        <circle
          cx="12"
          cy="12"
          r="10"
          stroke="currentColor"
          strokeWidth="2"
          className="text-white/15"
        />
        <circle
          ref={arcRef}
          cx="12"
          cy="12"
          r="10"
          pathLength={100}
          stroke="#8b5cf6"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray="100"
          strokeDashoffset="100"
        />
      </svg>
      {/* Until the first real progress arrives: a short spinning arc. */}
      <svg
        className={`absolute inset-0 size-8 transition-opacity duration-300 ${
          waiting
            ? `opacity-100 ${reducedMotion ? "" : "animate-download-spin"}`
            : "opacity-0"
        }`}
        viewBox="0 0 24 24"
        fill="none"
      >
        <circle
          cx="12"
          cy="12"
          r="10"
          pathLength={100}
          stroke="#8b5cf6"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray="18 82"
        />
      </svg>
    </div>
  );
};

interface DownloadButtonProps {
  itemId: string;
  itemType: ItemType;
  itemTitle: string;
  disabled?: boolean;
  /** Подсказка при `disabled` (например, пустой плейлист). Иначе для гостя — «нужен вход». */
  disabledHint?: string;
}

export const DownloadButton = memo(
  ({
    itemId,
    itemType,
    itemTitle,
    disabled = false,
    disabledHint,
  }: DownloadButtonProps) => {
    const { t } = useTranslation();
    const reducedMotion = useReducedMotion();

    const isDownloaded = useOfflineStore((s) =>
      s.downloadedItemIds.has(itemId),
    );
    const isDownloading = useOfflineStore((s) =>
      s.downloadingItemIds.has(itemId),
    );
    const progress = useOfflineStore(
      (s) => s.downloadProgress.get(itemId) || 0,
    );

    const isOffline = useOfflineStore((s) => s.isOffline);
    const activeToastIdRef = useRef<string | null>(null);
    const { downloadItem, deleteItem, cancelDownload } = useOfflineStore(
      (s) => s.actions,
    );

    const status = isDownloaded
      ? "downloaded"
      : isDownloading
        ? "downloading"
        : "idle";

    // On success the store drops the progress and flips to "downloaded" in
    // one update; keep the ring briefly so it visibly completes, then pop.
    const [prevStatus, setPrevStatus] = useState(status);
    const [finishing, setFinishing] = useState(false);
    const [celebrate, setCelebrate] = useState(false);
    if (prevStatus !== status) {
      setPrevStatus(status);
      setFinishing(
        !reducedMotion &&
          prevStatus === "downloading" &&
          status === "downloaded",
      );
      setCelebrate(false);
    }
    useEffect(() => {
      if (!finishing) return;
      const timer = setTimeout(() => {
        setFinishing(false);
        setCelebrate(true);
      }, 520);
      return () => clearTimeout(timer);
    }, [finishing]);
    const showRing = status === "downloading" || finishing;

    const handleClick = (e: React.MouseEvent) => {
      e.stopPropagation();

      if (disabled) return;

      if (status === "idle") {
        if (isOffline) {
          toast(t("offline.needsNetwork"));
          return;
        }
        // Unique per run: a cancelled run settling late must not close the
        // toast of a retry.
        const toastId = `download-${itemId}-${Date.now()}`;
        activeToastIdRef.current = toastId;
        toast.loading(t("toasts.downloading", { itemTitle }), { id: toastId });
        downloadItem(itemId, itemType)
          .then((ok) => {
            if (ok) {
              toast.success(t("toasts.downloadSuccess", { itemTitle }), {
                id: toastId,
              });
            } else {
              toast.dismiss(toastId);
            }
          })
          .catch((err: unknown) => {
            const message = err instanceof Error ? err.message : String(err);
            toast.error(t("toasts.downloadError", { error: message }), {
              id: toastId,
            });
          });
      } else if (status === "downloading") {
        cancelDownload(itemId);
        if (activeToastIdRef.current) toast.dismiss(activeToastIdRef.current);
        activeToastIdRef.current = null;
        toast.success(t("toasts.downloadCancelled", { itemTitle }));
      } else if (status === "downloaded") {
        deleteItem(itemId, itemType, itemTitle);
      }
    };

    const getTooltipText = () => {
      if (disabled) {
        return disabledHint ?? t("auth.loginRequired");
      }
      if (isOffline && status === "idle") {
        return t("offline.needsNetwork");
      }

      switch (status) {
        case "downloaded":
          return t("tooltips.removeFromDownloads", { itemTitle });
        case "downloading":
          return t("tooltips.cancelDownload", { itemTitle });
        case "idle":
        default:
          return t("tooltips.download", { itemTitle });
      }
    };

    return (
      <Button
        onClick={handleClick}
        variant="ghost2"
        size="icon"
        className={`w-12 h-12 sm:w-14 sm:h-14 rounded-full flex-shrink-0 group ${
          disabled || (isOffline && status === "idle")
            ? "opacity-50 cursor-not-allowed"
            : ""
        }`}
        disabled={disabled}
        title={getTooltipText()}
      >
        {showRing && (
          <div className="relative group">
            <ProgressRing
              progress={finishing ? 100 : progress}
              reducedMotion={reducedMotion}
            />
            {/* Stop square: the ring cancels on click. */}
            <span
              className={`absolute inset-0 m-auto size-2.5 rounded-[2px] bg-white/80 group-hover:bg-white transition-[opacity,background-color] duration-200 ${
                finishing ? "opacity-0" : "opacity-100"
              }`}
              aria-hidden
            />
          </div>
        )}
        {status === "downloaded" && !finishing && (
          <span className="relative inline-flex">
            {celebrate && (
              <span className="absolute inset-0 rounded-full bg-[#8b5cf6] animate-download-ripple pointer-events-none" />
            )}
          <svg
            className={`size-8 text-white/80 group-hover:text-white transition-colors ${
              celebrate ? "animate-download-pop" : ""
            }`}
            xmlns="http://www.w3.org/2000/svg"
            width="100"
            height="100"
            fill="none"
            stroke="black"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
            viewBox="0 0 24 24"
          >
            <circle
              cx="12"
              cy="12"
              r="10"
              fill="#805AD5"
              stroke="#805AD5"
            ></circle>
            <path d="m16 12-4 4-4-4m4-4v7"></path>
          </svg>
          </span>
        )}
        {status === "idle" && (
          <svg
            className="size-8 text-white/80 group-hover:text-white transition-colors"
            xmlns="http://www.w3.org/2000/svg"
            width="100"
            height="100"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            {" "}
            <circle cx="12" cy="12" r="10" />
            <path d="M16 12l-4 4-4-4M12 8v7" />
          </svg>
        )}
      </Button>
    );
  },
);

DownloadButton.displayName = "DownloadButton";
