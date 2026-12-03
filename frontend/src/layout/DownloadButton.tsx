// frontend/src/components/ui/DownloadButton.tsx

import React, { memo, useRef } from "react";
import { X } from "lucide-react";
import { useOfflineStore } from "@/stores/useOfflineStore";
import { Button } from "@/components/ui/button";
import toast from "react-hot-toast";
import { useTranslation } from "react-i18next";

type ItemType = "albums" | "playlists";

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
        {status === "downloading" && (
          <div className="relative group">
            <svg
              className="size-8 transform -rotate-180 transition-all duration-300 ease-out text-white/80 group-hover:text-white"
              xmlns="http://www.w3.org/2000/svg"
              width="100"
              height="100"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor "
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle
                cx="12"
                cy="12"
                r="10"
                className="transition-all duration-300 ease-out"
              />
              <path
                d="M12 2 A 10 10 0 0 1 12 22"
                fill="none"
                stroke="#8b5cf6"
                strokeWidth="3"
                strokeDasharray={`${2 * Math.PI * 10 * (progress / 100)} ${
                  2 * Math.PI * 10
                }`}
                strokeLinecap="round"
                className="transition-all duration-700 ease-out drop-shadow-sm"
                style={{
                  strokeDashoffset: 0,
                  transition:
                    "stroke-dasharray 0.7s cubic-bezier(0.4, 0, 0.2, 1), stroke-dashoffset 0.7s cubic-bezier(0.4, 0, 0.2, 1)",
                  transformOrigin: "center",
                  filter: "drop-shadow(0 0 4px rgba(139, 92, 246, 0.3))",
                }}
              />
            </svg>
            <X className="absolute stroke-3 inset-0 m-auto size-6 text-white/80 group-hover:text-white opacity-0 group-hover:opacity-100 transition-all duration-200" />
          </div>
        )}
        {status === "downloaded" && (
          <svg
            className="size-8 text-white/80 group-hover:text-white transition-colors"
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
