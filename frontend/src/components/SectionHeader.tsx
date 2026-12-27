import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

type SectionHeaderProps = {
  title: ReactNode;
  /** Shows "Show all" as a button. */
  onShowAll?: () => void;
  /** Shows "Show all" as a link to /list with this state. */
  listState?: object | null;
  /** Replaces the "Show all" text, e.g. with "Show less". */
  actionLabel?: string;
  className?: string;
};

const actionClass =
  "shrink-0 cursor-pointer text-sm font-medium text-zinc-400 transition-colors hover:text-white hover:underline";

/** Title of a page section with its "Show all" action. */
const SectionHeader = ({
  title,
  onShowAll,
  listState,
  actionLabel,
  className,
}: SectionHeaderProps) => {
  const { t } = useTranslation();
  const label = actionLabel ?? t("searchpage.showAll");

  return (
    <div className={cn("mb-4 flex items-center justify-between gap-4", className)}>
      <h2 className="min-w-0 text-xl font-bold text-white sm:text-2xl">{title}</h2>
      {listState ? (
        <Link to="/list" state={listState} className={actionClass}>
          {label}
        </Link>
      ) : (
        onShowAll && (
          <button type="button" onClick={onShowAll} className={actionClass}>
            {label}
          </button>
        )
      )}
    </div>
  );
};

export default SectionHeader;
