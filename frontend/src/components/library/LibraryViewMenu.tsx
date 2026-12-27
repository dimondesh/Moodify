import { Check, Grid2X2, Grid3X3, List, Menu } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { LibrarySort, LibraryViewMode } from "@/lib/libraryItems";
import { cn } from "@/lib/utils";

const SORTS: LibrarySort[] = ["recent", "alphabetical", "creator"];
const VIEWS = [
  { mode: "compact", Icon: Menu },
  { mode: "list", Icon: List },
  { mode: "gridCompact", Icon: Grid3X3 },
  { mode: "grid", Icon: Grid2X2 },
] as const;

/** The order of the library and how its items look. */
export function LibraryViewMenu({
  sort,
  onSortChange,
  view,
  onViewChange,
}: {
  sort: LibrarySort;
  onSortChange: (sort: LibrarySort) => void;
  view: LibraryViewMode;
  onViewChange: (view: LibraryViewMode) => void;
}) {
  const { t } = useTranslation();
  const CurrentIcon = VIEWS.find(({ mode }) => mode === view)?.Icon ?? Grid2X2;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="flex h-8 shrink-0 items-center gap-2 rounded-md px-2 text-sm text-zinc-400 outline-hidden hover:text-white focus-visible:text-white data-[state=open]:text-white">
        {t(`sidebar.sort.${sort}`)}
        <CurrentIcon className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52 p-1">
        <DropdownMenuLabel className="px-3 py-2 text-xs text-zinc-400">
          {t("sidebar.sortBy")}
        </DropdownMenuLabel>
        {SORTS.map((key) => (
          <DropdownMenuItem
            key={key}
            role="menuitemradio"
            aria-checked={key === sort}
            onSelect={() => onSortChange(key)}
            className={cn("py-2 text-sm", key === sort && "text-primary!")}
          >
            <span className="flex-1">{t(`sidebar.sort.${key}`)}</span>
            {key === sort && <Check className="size-4 text-primary" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="px-3 py-2 text-xs text-zinc-400">
          {t("sidebar.viewAs")}
        </DropdownMenuLabel>
        <div className="flex gap-1">
          {VIEWS.map(({ mode, Icon }) => (
            <DropdownMenuItem
              key={mode}
              role="menuitemradio"
              aria-checked={mode === view}
              aria-label={t(`sidebar.view.${mode}`)}
              title={t(`sidebar.view.${mode}`)}
              // The menu stays open to compare the views.
              onSelect={(e) => {
                e.preventDefault();
                onViewChange(mode);
              }}
              className={cn(
                "flex-1 justify-center py-2",
                mode === view && "bg-zinc-800",
              )}
            >
              <Icon
                className={cn(
                  "size-4",
                  mode === view ? "text-primary" : "text-zinc-400",
                )}
              />
            </DropdownMenuItem>
          ))}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
