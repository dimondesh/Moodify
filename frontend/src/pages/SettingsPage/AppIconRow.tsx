import { useTranslation } from "react-i18next";
import { APP_ICONS, APP_ICON_LABELS } from "@moodify/shared/lib/appIcon";
import { appIconUrl, setAppIcon, useAppIconStore } from "@/lib/appIcon";
import { isDesktopApp, isWindowsApp } from "@/lib/desktopApp";
import { cn } from "@/lib/utils";
import { SettingsRow } from "./SettingsRow";

export function AppIconRow() {
  const { t } = useTranslation();
  const current = useAppIconStore((s) => s.icon);

  return (
    <SettingsRow
      label={t("settings.appIcon.title")}
      description={t(
        isWindowsApp
          ? "settings.appIcon.descWindows"
          : isDesktopApp
            ? "settings.appIcon.descDesktop"
            : "settings.appIcon.descWeb",
      )}
    >
      <div role="radiogroup" aria-label={t("settings.appIcon.title")} className="flex gap-2">
        {APP_ICONS.map((icon) => (
          <button
            key={icon}
            type="button"
            role="radio"
            aria-checked={icon === current}
            aria-label={t(APP_ICON_LABELS[icon])}
            title={t(APP_ICON_LABELS[icon])}
            onClick={() => setAppIcon(icon)}
            className={cn(
              "rounded-full p-0.5 ring-2 transition-shadow",
              icon === current ? "ring-primary" : "ring-transparent hover:ring-zinc-600",
            )}
          >
            <img
              src={appIconUrl(icon)}
              alt=""
              className="size-10 rounded-full border border-zinc-700"
            />
          </button>
        ))}
      </div>
    </SettingsRow>
  );
}
