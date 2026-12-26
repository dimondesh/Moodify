import MoodifyLoader from "@/components/ui/MoodifyLoader";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import {
  CircleAlert,
  Clock,
  Disc3,
  Grid3X3,
  Link2,
  List,
  Loader2,
  Plus,
  RotateCw,
  X,
} from "lucide-react";
import {
  albumRequestErrorText,
  type AlbumRequest,
} from "@moodify/shared/api/albumRequests";
import { CoverImage } from "@/components/CoverImage";
import { UnauthorizedPage } from "@/components/UnauthorizedPage";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import {
  useAlbumRequests,
  useAlbumRequestsOpen,
  useClearAlbumRequests,
  useCreateAlbumRequest,
} from "@/hooks/queries";
import { CDN_DEFAULT_ALBUM_COVER } from "@/lib/cdn";
import { cn } from "@/lib/utils";
import { CircularProgress } from "@/components/ui/circular-progress";
import { DESKTOP_MEDIA_QUERY } from "@/constants/breakpoints";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUIStore } from "@/stores/useUIStore";

/** Longer lists of missing tracks end with "and N more". */
const MAX_MISSING_SHOWN = 2;

const GRID =
  "grid grid-cols-2 gap-x-4 gap-y-6 @xl:grid-cols-3 @3xl:grid-cols-4 @5xl:grid-cols-5";

/**
 * In the grid the cover is the progress bar: grey at first, its colour rises
 * from the bottom as the album is added. A failed one stays grey.
 */
const RequestCover = ({
  request,
  size,
}: {
  request: AlbumRequest;
  size: "card" | "thumb";
}) => {
  const { status, images, percent } = request;
  if (!images.length) {
    return (
      <div className="flex size-full items-center justify-center bg-zinc-800">
        {status !== "failed" && <Disc3 className="size-1/4 text-zinc-600" />}
      </div>
    );
  }
  const cover = (className?: string, style?: React.CSSProperties) => (
    <CoverImage
      entity={request}
      size={size}
      defaultUrl={CDN_DEFAULT_ALBUM_COVER}
      alt=""
      className={cn("absolute inset-0 size-full object-cover", className)}
      style={style}
    />
  );
  if (status === "success") {
    return cover(
      size === "card"
        ? "transition-transform duration-300 group-hover:scale-105"
        : undefined,
    );
  }
  return (
    <>
      {cover("grayscale brightness-[0.4]")}
      {status === "processing" &&
        size === "card" &&
        cover("transition-[clip-path] duration-1000 ease-out", {
          clipPath: `inset(${100 - (percent ?? 0)}% 0 0 0)`,
        })}
    </>
  );
};

/** As in the admin: a clock in the queue, then a ring. */
const ProgressIcon = ({
  percent,
  className,
}: {
  percent: number | null;
  className?: string;
}) => {
  const { t } = useTranslation();
  const label = t(
    `albumRequests.status.${percent === null ? "queued" : "processing"}`,
  );
  return (
    <span role="img" aria-label={label} title={label} className={className}>
      {percent === null ? (
        <Clock className="size-5 text-zinc-400" />
      ) : (
        <CircularProgress percent={percent} />
      )}
    </span>
  );
};

const FailedIcon = () => (
  <CircleAlert
    className="mt-px size-3.5 shrink-0 text-red-400"
    aria-hidden="true"
  />
);

interface RequestItemProps {
  request: AlbumRequest;
  /** Absent while adding is turned off. */
  onRetry?: () => void;
  retryDisabled: boolean;
  onRemove: () => void;
}

/** The artist, or why the album could not be added. */
const useSubtitle = ({ status, artistName, missingTracks }: AlbumRequest) => {
  const { t } = useTranslation();
  if (status !== "failed") return artistName;
  if (!missingTracks.length) return t("albumRequests.status.failed");
  const more = missingTracks.length - MAX_MISSING_SHOWN;
  return t(`albumRequests.status.${more > 0 ? "missingMore" : "missing"}`, {
    tracks: missingTracks.slice(0, MAX_MISSING_SHOWN).join(", "),
    count: more,
  });
};

const FOCUS_RING =
  "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#8b5cf6]";

/** The whole album is a link once it can be opened. */
const AlbumLink = ({
  albumId,
  className,
  children,
}: {
  albumId: string | null;
  className: string;
  children: React.ReactNode;
}) =>
  albumId ? (
    <Link to={`/albums/${albumId}`} className={className}>
      {children}
    </Link>
  ) : (
    <div className={className}>{children}</div>
  );

const RequestCard = ({
  request,
  onRetry,
  retryDisabled,
  onRemove,
}: RequestItemProps) => {
  const { t } = useTranslation();
  const subtitle = useSubtitle(request);

  return (
    <li className="group relative min-w-0">
      <AlbumLink albumId={request.albumId} className="block">
        <div className="relative mb-2 aspect-square overflow-hidden rounded-md">
          <RequestCover request={request} size="card" />
        </div>
        <p className="truncate text-sm font-semibold text-white">
          {request.title ?? request.spotifyUrl}
        </p>
        <p className="flex gap-1 text-xs text-zinc-400">
          {request.status === "failed" && <FailedIcon />}
          <span className="line-clamp-2">{subtitle}</span>
        </p>
      </AlbumLink>
      {/* Over the cover, but outside the link. */}
      <div className="pointer-events-none absolute inset-x-0 top-0 aspect-square">
        {request.status === "failed" && onRetry && (
          <button
            type="button"
            disabled={retryDisabled}
            onClick={onRetry}
            className={cn(
              "pointer-events-auto absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-md text-sm font-medium text-white/80 transition-colors hover:text-white disabled:opacity-50",
              FOCUS_RING,
            )}
          >
            <RotateCw className="size-6" />
            {t("albumRequests.retry")}
          </button>
        )}
        {request.status === "processing" && (
          <div className="absolute bottom-2 left-2 flex h-8 items-center gap-2 rounded-full bg-black/75 pl-1.5 pr-3 text-xs font-medium tabular-nums text-white">
            <ProgressIcon percent={request.percent} />
            {request.percent === null
              ? t("albumRequests.status.queued")
              : `${request.percent}%`}
          </div>
        )}
        {request.status !== "processing" && (
          <button
            type="button"
            onClick={onRemove}
            title={t("albumRequests.remove")}
            aria-label={t("albumRequests.remove")}
            className={cn(
              "pointer-events-auto absolute right-2 top-2 flex size-8 items-center justify-center rounded-full bg-black/60 text-white transition-opacity hover:bg-black/80 focus-visible:opacity-100 pointer-fine:opacity-0 pointer-fine:group-hover:opacity-100",
              FOCUS_RING,
            )}
          >
            <X className="size-4" />
          </button>
        )}
      </div>
    </li>
  );
};

const RequestRow = ({
  request,
  onRetry,
  retryDisabled,
  onRemove,
}: RequestItemProps) => {
  const { t } = useTranslation();
  const subtitle = useSubtitle(request);
  const actionClass = cn(
    "flex size-10 shrink-0 items-center justify-center rounded-full text-zinc-400 transition-colors hover:text-white disabled:opacity-50",
    FOCUS_RING,
  );

  return (
    <li className="group flex items-center gap-1 rounded-md pr-1 hover:bg-white/5">
      <AlbumLink
        albumId={request.albumId}
        className="flex min-w-0 flex-1 items-center gap-3 p-2"
      >
        <div className="relative size-14 shrink-0 overflow-hidden rounded-md">
          <RequestCover request={request} size="thumb" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-white">
            {request.title ?? request.spotifyUrl}
          </p>
          <p className="flex gap-1 text-xs text-zinc-400">
            {request.status === "failed" && <FailedIcon />}
            <span className="line-clamp-2">{subtitle}</span>
          </p>
        </div>
      </AlbumLink>
      {request.status === "processing" && (
        <ProgressIcon
          percent={request.percent}
          className="flex size-10 shrink-0 items-center justify-center"
        />
      )}
      {request.status === "failed" && onRetry && (
        <button
          type="button"
          disabled={retryDisabled}
          onClick={onRetry}
          title={t("albumRequests.retry")}
          aria-label={t("albumRequests.retry")}
          className={actionClass}
        >
          <RotateCw className="size-4" />
        </button>
      )}
      {request.status !== "processing" && (
        <button
          type="button"
          onClick={onRemove}
          title={t("albumRequests.remove")}
          aria-label={t("albumRequests.remove")}
          className={actionClass}
        >
          <X className="size-4" />
        </button>
      )}
    </li>
  );
};

/** Adding albums by a link and the list of them: a page, or the right panel. */
export function AlbumRequests({ inPanel = false }: { inPanel?: boolean }) {
  const { t } = useTranslation();
  const [link, setLink] = useState("");
  const [linkError, setLinkError] = useState<string | null>(null);
  const [existing, setExisting] = useState<{
    albumId: string;
    title: string;
  } | null>(null);
  const { data: requests, isPending, isError } = useAlbumRequests();
  const open = useAlbumRequestsOpen();
  const create = useCreateAlbumRequest();

  const clear = useClearAlbumRequests();
  const pageViewMode = useUIStore((st) => st.albumRequestsViewMode);
  const viewMode = inPanel ? "list" : pageViewMode;
  const setViewMode = useUIStore((st) => st.setAlbumRequestsViewMode);

  const send = (value: string, onDone: (error?: string) => void) => {
    setExisting(null);
    create.mutate(value, {
      // A new one shows up in the list by itself.
      onSuccess: (result) => {
        setExisting(result.existing ?? null);
        onDone();
      },
      onError: (error) => {
        const { keys, minutes } = albumRequestErrorText(error);
        onDone(t(keys, { minutes }));
      },
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = link.trim();
    if (!value || create.isPending) return;
    send(value, (error) => {
      setLinkError(error ?? null);
      if (!error) setLink("");
    });
  };

  const remove = (id?: string) =>
    clear.mutate(id, {
      onError: () => toast.error(t("albumRequests.clearError")),
    });

  const renderList = () => {
    if (isError && !requests) {
      return <p className="text-zinc-400">{t("albumRequests.loadError")}</p>;
    }
    if (!requests) return null;
    const Item = viewMode === "grid" ? RequestCard : RequestRow;
    return (
      <ul className={viewMode === "grid" ? GRID : "-mx-2 flex flex-col"}>
        {requests.map((request) => (
          <Item
            key={request._id}
            request={request}
            onRetry={
              open
                ? () =>
                    send(
                      request.spotifyUrl,
                      (error) => error && toast.error(error),
                    )
                : undefined
            }
            retryDisabled={create.isPending}
            onRemove={() => remove(request._id)}
          />
        ))}
      </ul>
    );
  };

  const headerButton = cn(
    "flex size-10 items-center justify-center rounded-full text-zinc-400 transition-colors hover:text-white",
    FOCUS_RING,
  );

  const renderForm = () =>
    open ? (
      <form onSubmit={handleSubmit}>
        <div
          className={cn(
            "flex h-10 items-center gap-2 rounded-full bg-zinc-800/50 pl-4 pr-1 ring-1 ring-transparent transition focus-within:ring-[#8b5cf6]",
            linkError && "ring-red-500/70",
          )}
        >
          {!inPanel && (
            <Link2 className="size-4 shrink-0 text-zinc-400 @2xl:hidden @4xl:block" />
          )}
          <input
            value={link}
            onChange={(e) => {
              setLink(e.target.value);
              setLinkError(null);
              setExisting(null);
            }}
            aria-label={t("albumRequests.linkLabel")}
            aria-invalid={Boolean(linkError)}
            aria-describedby={linkError ? "album-link-error" : undefined}
            placeholder={t("albumRequests.linkLabel")}
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            className="h-full min-w-0 flex-1 bg-transparent text-base text-white outline-none placeholder:text-zinc-400 sm:text-sm"
          />
          <button
            type="submit"
            disabled={!link.trim() || create.isPending}
            title={inPanel ? t("albumRequests.submit") : undefined}
            aria-label={t("albumRequests.submit")}
            className={cn(
              "relative h-8 shrink-0 rounded-full bg-[#8b5cf6] text-sm font-semibold text-white transition-colors hover:bg-[#7c3aed] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white disabled:bg-white/10 disabled:text-zinc-400",
              inPanel ? "flex w-8 items-center justify-center" : "px-4",
            )}
          >
            <span className={cn(create.isPending && "invisible")}>
              {inPanel ? (
                <Plus className="size-4" />
              ) : (
                t("albumRequests.submit")
              )}
            </span>
            {create.isPending && (
              <Loader2 className="absolute inset-0 m-auto size-4 animate-spin" />
            )}
          </button>
        </div>
        {linkError && (
          <p
            id="album-link-error"
            role="alert"
            className="mt-2 px-4 text-left text-sm text-red-400"
          >
            {linkError}
          </p>
        )}
        {existing && (
          <p role="status" className="mt-2 px-4 text-left text-sm text-zinc-300">
            {t("albumRequests.exists", { title: existing.title })}.{" "}
            <Link
              to={`/albums/${existing.albumId}`}
              className="font-medium text-violet-400 hover:underline"
            >
              {t("albumRequests.openAlbum")}
            </Link>
          </p>
        )}
      </form>
    ) : (
      <p role="status" className="flex min-h-10 items-center text-sm text-zinc-400">
        {t("albumRequests.closed")}
      </p>
    );

  const renderClear = () =>
    requests?.some((r) => r.status !== "processing") && (
      <AlertDialog>
        <AlertDialogTrigger
          className={cn(headerButton, "w-auto px-3 text-sm")}
        >
          {t("albumRequests.clear")}
        </AlertDialogTrigger>
        <AlertDialogContent className="border-zinc-700 bg-zinc-900 text-white">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-white">
              {t("albumRequests.clearTitle")}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-zinc-400">
              {t("albumRequests.clearHint")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-none bg-zinc-800 text-white hover:bg-zinc-700">
              {t("albumRequests.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-[#8b5cf6] text-white hover:bg-[#7c3aed]"
              onClick={() => remove()}
            >
              {t("albumRequests.clear")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    );

  /** Nothing in the list: the field is the whole page. */
  const renderEmpty = () => (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col justify-center text-center">
      <h1 className="text-2xl font-bold text-white sm:text-3xl">
        {t("albumRequests.title")}
      </h1>
      {open && (
        <p className="mb-6 mt-2 text-zinc-400">{t("albumRequests.hint")}</p>
      )}
      <div className={cn(!open && "mt-2 flex justify-center")}>
        {renderForm()}
      </div>
    </div>
  );

  const viewLabel = t(
    `albumRequests.${viewMode === "grid" ? "listView" : "gridView"}`,
  );

  // Only a loader until the list arrives: it decides where the field goes, and
  // how many albums there are is unknown.
  if (isPending) {
    return (
      <div className="flex h-full min-h-[60vh] items-center justify-center">
        <MoodifyLoader />
      </div>
    );
  }

  if (inPanel) {
    return (
      <div className="@container h-full overflow-y-auto p-4 hide-scrollbar">
        {renderForm()}
        {requests?.length === 0 ? (
          open && (
            <p className="mt-3 px-1 text-sm text-zinc-400">
              {t("albumRequests.hint")}
            </p>
          )
        ) : (
          <>
            <div className="mb-1 mt-4 flex min-h-10 items-center justify-between">
              <h3 className="text-sm font-semibold text-white">
                {t("albumRequests.listTitle")}
              </h3>
              {renderClear()}
            </div>
            {renderList()}
          </>
        )}
      </div>
    );
  }

  return (
    <>
      <Helmet>
        <title>{t("albumRequests.title")}</title>
      </Helmet>
      <div className="@container min-h-screen px-4 py-6 pb-40 sm:px-6 lg:pb-6">
        {requests?.length === 0 ? (
          renderEmpty()
        ) : (
          <>
            {/* One row; the field goes under the title when there is no room. */}
            <div className="mb-6 flex flex-wrap items-start gap-x-2 gap-y-4">
              <h1 className="mr-auto text-2xl font-bold leading-10 text-white sm:text-3xl sm:leading-10">
                {t("albumRequests.listTitle")}
              </h1>
              <div className="order-last basis-full @2xl:order-none @2xl:basis-80 @4xl:basis-96">
                {renderForm()}
              </div>
              {renderClear()}
              {Boolean(requests?.length) && (
                <button
                  type="button"
                  onClick={() =>
                    setViewMode(viewMode === "grid" ? "list" : "grid")
                  }
                  title={viewLabel}
                  aria-label={viewLabel}
                  className={headerButton}
                >
                  {viewMode === "grid" ? (
                    <List className="size-5" />
                  ) : (
                    <Grid3X3 className="size-5" />
                  )}
                </button>
              )}
            </div>
            {renderList()}
          </>
        )}
      </div>
    </>
  );
}

/** Wide windows have the panel for this: the link opens it over the home page. */
const AlbumRequestsPage = () => {
  const signedIn = useAuthStore((s) => Boolean(s.user));
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY);
  const setRightPanel = useUIStore((s) => s.setRightPanel);
  const navigate = useNavigate();
  const toPanel = signedIn && isDesktop;

  useEffect(() => {
    if (!toPanel) return;
    setRightPanel("albums");
    navigate("/", { replace: true });
  }, [toPanel, setRightPanel, navigate]);

  if (!signedIn) return <UnauthorizedPage />;
  return toPanel ? null : <AlbumRequests />;
};

export default AlbumRequestsPage;
