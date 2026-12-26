import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@/components/ui/dialog";

type AlbumCoverDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  coverUrl: string;
  albumTitle: string;
};

export function AlbumCoverDialog({
  open,
  onOpenChange,
  coverUrl,
  albumTitle,
}: AlbumCoverDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The content covers the screen: a click anywhere around the cover closes it. */}
      <DialogContent
        showCloseButton={false}
        onClick={() => onOpenChange(false)}
        className="top-0 left-0 flex h-dvh w-screen max-w-none translate-x-0 translate-y-0 items-center justify-center rounded-none border-none bg-transparent p-4 text-white shadow-none sm:max-w-none"
      >
        <DialogClose
          aria-label={t("player.close")}
          className="absolute top-[max(1rem,env(safe-area-inset-top))] right-4 flex size-10 items-center justify-center rounded-full bg-black/60 text-white hover:bg-black/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <X className="size-5" />
        </DialogClose>
        <DialogTitle className="sr-only">
          Album Cover {albumTitle}
        </DialogTitle>
        <img
          src={coverUrl}
          alt={albumTitle}
          onClick={(e) => e.stopPropagation()}
          className="max-h-[80vh] w-auto max-w-full rounded-lg object-contain shadow-2xl"
        />
      </DialogContent>
    </Dialog>
  );
}
