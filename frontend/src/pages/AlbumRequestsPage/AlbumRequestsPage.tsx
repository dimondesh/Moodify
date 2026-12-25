import { useState } from "react";
import { Link } from "react-router-dom";
import { Helmet } from "react-helmet-async";
import { useTranslation } from "react-i18next";
import toast from "react-hot-toast";
import { isAxiosError } from "axios";
import { CircleAlert, CircleCheck, Disc3, Loader2, RotateCw } from "lucide-react";
import type {
  AlbumRequest,
  AlbumRequestStatus,
} from "@moodify/shared/api/albumRequests";
import { CoverImage } from "@/components/CoverImage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAlbumRequests, useCreateAlbumRequest } from "@/hooks/queries";
import { CDN_DEFAULT_ALBUM_COVER } from "@/lib/cdn";
import { useAuthStore } from "@/stores/useAuthStore";

const STATUS_VIEW: Record<
  AlbumRequestStatus,
  { Icon: typeof Loader2; className: string; iconClassName?: string }
> = {
  processing: {
    Icon: Loader2,
    className: "text-zinc-400",
    iconClassName: "animate-spin",
  },
  success: { Icon: CircleCheck, className: "text-green-500" },
  failed: { Icon: CircleAlert, className: "text-red-400" },
};

const RequestRow = ({
  request,
  onRetry,
  retryDisabled,
}: {
  request: AlbumRequest;
  onRetry: () => void;
  retryDisabled: boolean;
}) => {
  const { t } = useTranslation();
  const { Icon, className, iconClassName = "" } = STATUS_VIEW[request.status];

  const info = (
    <>
      {request.images.length > 0 ? (
        <CoverImage
          entity={request}
          size="thumb"
          defaultUrl={CDN_DEFAULT_ALBUM_COVER}
          alt=""
          className="size-12 shrink-0 rounded-md object-cover"
        />
      ) : (
        <div className="flex size-12 shrink-0 items-center justify-center rounded-md bg-zinc-800">
          <Disc3 className="size-6 text-zinc-500" />
        </div>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-white">
          {request.title ?? request.spotifyUrl}
        </p>
        <p className="truncate text-sm text-zinc-400">{request.artistName}</p>
      </div>
    </>
  );
  const infoClass = "flex min-w-0 flex-1 items-center gap-3";

  return (
    <li className="flex items-center gap-3 rounded-md p-2 hover:bg-zinc-800/50">
      {request.albumId ? (
        <Link
          to={`/albums/${request.albumId}`}
          title={t("albumRequests.openAlbum")}
          className={infoClass}
        >
          {info}
        </Link>
      ) : (
        <div className={infoClass}>{info}</div>
      )}
      {request.status === "failed" && (
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="size-8 shrink-0 text-zinc-400 hover:text-white"
          disabled={retryDisabled}
          onClick={onRetry}
          title={t("albumRequests.retry")}
          aria-label={t("albumRequests.retry")}
        >
          <RotateCw className="size-4" />
        </Button>
      )}
      <span
        className={`flex shrink-0 items-center gap-1.5 text-sm ${className}`}
      >
        <Icon className={`size-4 ${iconClassName}`} />
        {t(`albumRequests.status.${request.status}`)}
      </span>
    </li>
  );
};

const AlbumRequestsPage = () => {
  const { t } = useTranslation();
  const user = useAuthStore((s) => s.user);
  const [link, setLink] = useState("");
  const { data: requests, isPending, isError } = useAlbumRequests();
  const create = useCreateAlbumRequest();

  const send = (value: string, onAccepted?: () => void) =>
    create.mutate(value, {
      onSuccess: ({ status }) => {
        onAccepted?.();
        toast.success(
          t(`albumRequests.toast.${status === "success" ? "exists" : "created"}`),
        );
      },
      onError: (error) => {
        const code = isAxiosError(error) ? error.response?.data?.code : null;
        toast.error(
          t([
            `albumRequests.errors.${code ?? "generic"}`,
            "albumRequests.errors.generic",
          ]),
        );
      },
    });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = link.trim();
    if (value && !create.isPending) send(value, () => setLink(""));
  };

  const renderList = () => {
    if (isPending) {
      return (
        <Loader2 className="mx-auto my-8 size-6 animate-spin text-zinc-500" />
      );
    }
    if (isError && !requests) {
      return <p className="text-zinc-400">{t("albumRequests.loadError")}</p>;
    }
    if (!requests?.length) {
      return <p className="text-zinc-400">{t("albumRequests.empty")}</p>;
    }
    return (
      <ul className="-mx-2 flex flex-col gap-1">
        {requests.map((request) => (
          <RequestRow
            key={request._id}
            request={request}
            onRetry={() => send(request.spotifyUrl)}
            retryDisabled={create.isPending}
          />
        ))}
      </ul>
    );
  };

  return (
    <>
      <Helmet>
        <title>{t("albumRequests.title")}</title>
      </Helmet>
      <div className="container mx-auto min-h-screen max-w-2xl p-4 pb-40 sm:p-6 md:p-8 lg:pb-0">
        <h1 className="mb-2 text-3xl font-bold text-white">
          {t("albumRequests.title")}
        </h1>
        {user ? (
          <>
            <p className="mb-6 text-zinc-400">{t("albumRequests.hint")}</p>
            <form onSubmit={handleSubmit} className="mb-10 flex gap-2">
              <Input
                value={link}
                onChange={(e) => setLink(e.target.value)}
                aria-label={t("albumRequests.linkLabel")}
                placeholder="https://open.spotify.com/album/…"
                autoComplete="off"
                className="border-[#3a3a3a] bg-zinc-800/50 text-white"
              />
              <Button
                type="submit"
                disabled={!link.trim() || create.isPending}
                className="shrink-0 bg-violet-600 text-white hover:bg-violet-700"
              >
                {create.isPending && <Loader2 className="animate-spin" />}
                {t("albumRequests.submit")}
              </Button>
            </form>
            <h2 className="mb-3 text-xl font-semibold text-white">
              {t("albumRequests.listTitle")}
            </h2>
            {renderList()}
          </>
        ) : (
          <Link to="/login" className="text-violet-400 hover:underline">
            {t("albumRequests.loginPrompt")}
          </Link>
        )}
      </div>
    </>
  );
};

export default AlbumRequestsPage;
