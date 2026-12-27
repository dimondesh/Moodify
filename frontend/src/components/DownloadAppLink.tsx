import { Download } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { downloadAppUrl } from "@/lib/downloadApp";
import { cn } from "@/lib/utils";

/** To the downloads of the apps on the landing page, in a browser. */
const DownloadAppLink = ({ iconOnly = false }: { iconOnly?: boolean }) => {
  const { t, i18n } = useTranslation();
  const url = downloadAppUrl(i18n.resolvedLanguage);
  if (!url) return null;

  return (
    <Button
      asChild
      variant="ghost"
      size={iconOnly ? "icon" : "default"}
      className={cn(
        "text-zinc-400 hover:text-white hover:bg-zinc-800/50",
        iconOnly && "size-8",
      )}
    >
      <a
        href={url}
        target="_blank"
        rel="noopener"
        title={t("topbar.downloadApp")}
        aria-label={t("topbar.downloadApp")}
      >
        <Download className="w-4 h-4" />
        {!iconOnly && (
          <span className="hidden lg:inline">{t("topbar.downloadApp")}</span>
        )}
      </a>
    </Button>
  );
};

export default DownloadAppLink;
