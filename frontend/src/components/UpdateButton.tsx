import { useTranslation } from "react-i18next";
import { desktop } from "@/lib/desktopApp";
import { useUpdateStore } from "@/stores/useUpdateStore";

/** Shown while a new version waits: of the macOS app, or of the page itself. */
const UpdateButton = () => {
  const { t } = useTranslation();
  const { app, pageReady } = useUpdateStore();
  if (!app && !pageReady) return null;

  const busy = app?.status === "downloading" || app?.status === "installing";
  const label = !app
    ? t("updates.available")
    : t(`updates.${app.status}`, { percent: Math.round(app.progress * 100) });
  const title = !app
    ? t("updates.reloadTitle")
    : app.status === "failed"
      ? t("updates.failedTitle")
      : t("updates.availableTitle", { version: app.version });

  return (
    <button
      type="button"
      title={title}
      disabled={busy}
      onClick={() => (app ? desktop?.installUpdate?.() : window.location.reload())}
      className="h-8 shrink-0 cursor-pointer whitespace-nowrap rounded-full bg-[#8b5cf6] px-3 text-xs font-semibold tabular-nums text-white transition-colors hover:bg-[#7c4df0] disabled:cursor-default disabled:bg-[#8b5cf6]/40"
    >
      {label}
    </button>
  );
};

export default UpdateButton;
