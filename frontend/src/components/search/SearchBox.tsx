import { useEffect, useRef, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import RecentSearchesList from "@/components/search/RecentSearchesList";
import SearchSuggestions from "@/components/search/SearchSuggestions";
import { DROPDOWN_SURFACE } from "@/components/song-options/menuStyles";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/stores/useAuthStore";

/**
 * Search field with a dropdown: recent searches while empty, suggestions while
 * typing. Enter opens the full results page.
 */
const SearchBox = ({
  emptyPath,
  inputClassName,
  trailing,
}: {
  /** Where to go when the field is cleared on the results page. */
  emptyPath: string;
  inputClassName: string;
  trailing?: ReactNode;
}) => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [searchParams] = useSearchParams();
  const authUser = useAuthStore((s) => s.user);
  const urlQuery = pathname === "/search" ? (searchParams.get("q") ?? "") : "";
  const [value, setValue] = useState(urlQuery);
  const [isOpen, setIsOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const trimmed = value.trim();
  const open = isOpen && Boolean(trimmed || authUser);

  useEffect(() => {
    setValue(urlQuery);
    setIsOpen(false);
  }, [urlQuery, pathname]);

  const close = () => {
    setIsOpen(false);
    inputRef.current?.blur();
  };

  const submit = () => {
    if (!trimmed) return;
    close();
    navigate(`/search?q=${encodeURIComponent(trimmed)}`);
  };

  return (
    <Popover open={open} onOpenChange={setIsOpen}>
      <PopoverAnchor asChild>
        <div ref={anchorRef} className="relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400 w-4 h-4 pointer-events-none" />
          <form
            role="search"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <input
              ref={inputRef}
              type="text"
              enterKeyHint="search"
              placeholder={t("topbar.searchPlaceholder")}
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                setIsOpen(true);
                if (!e.target.value.trim() && urlQuery) navigate(emptyPath);
              }}
              onFocus={() => setIsOpen(true)}
              onClick={() => setIsOpen(true)}
              onKeyDown={(e) => {
                if (e.key === "Escape" || e.key === "Tab") setIsOpen(false);
              }}
              className={inputClassName}
              spellCheck={false}
              autoComplete="off"
            />
          </form>
          {trailing}
        </div>
      </PopoverAnchor>
      <PopoverContent
        className={cn(
          "mt-2 w-[var(--radix-popover-trigger-width)] overflow-hidden p-0",
          DROPDOWN_SURFACE,
        )}
        align="start"
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        onInteractOutside={(e) => {
          // The field itself is outside the dropdown but must not close it.
          if (anchorRef.current?.contains(e.target as Node)) e.preventDefault();
        }}
      >
        {trimmed ? (
          <SearchSuggestions query={trimmed} onSelect={close} onSubmit={submit} />
        ) : (
          <RecentSearchesList onItemClick={close} enabled={open} />
        )}
      </PopoverContent>
    </Popover>
  );
};

export default SearchBox;
