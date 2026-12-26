// frontend/src/layout/RightPanel.tsx

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { List, ListPlus, MonitorSpeaker, Users, X } from "lucide-react";
import { DeviceList } from "@/components/ConnectDevices";
import { QueuePanel } from "@/components/queue/QueuePanel";
import { Button } from "@/components/ui/button";
import { useReducedMotion } from "@/hooks/useReducedMotion";
import { AlbumRequests } from "@/pages/AlbumRequestsPage/AlbumRequestsPage";
import { useUIStore, type RightPanelView } from "@/stores/useUIStore";
import FriendsActivity from "./FriendsActivity";

const VIEWS = {
  friends: { title: "friendsActivity.title", Icon: Users },
  queue: { title: "player.queue.title", Icon: List },
  devices: { title: "connect.title", Icon: MonitorSpeaker },
  albums: { title: "albumRequests.title", Icon: ListPlus },
} as const;

/** The column on the right: one view at a time, chosen by the buttons outside it. */
export function RightPanel({
  view,
  onViewChange,
}: {
  view: RightPanelView;
  onViewChange: (view: RightPanelView | null) => void;
}) {
  const { t } = useTranslation();
  const isIosDevice = useUIStore((s) => s.isIosDevice);
  const reducedMotion = useReducedMotion();
  const { title, Icon } = VIEWS[view];

  const content: Record<RightPanelView, () => ReactNode> = {
    friends: () => <FriendsActivity />,
    queue: () => <QueuePanel />,
    devices: () => (
      <div className="h-full overflow-y-auto p-2">
        <DeviceList
          withVolume={isIosDevice}
          onOpenQueue={() => onViewChange("queue")}
        />
      </div>
    ),
    albums: () => <AlbumRequests inPanel />,
  };

  return (
    <aside
      aria-label={t(title)}
      className="flex h-full flex-col bg-[#0f0f0f] text-white"
    >
      <div className="flex h-[57px] shrink-0 items-center gap-3 border-b border-[#2a2a2a] pl-4 pr-2">
        <Icon className="size-4 shrink-0 text-gray-300" />
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-300">
          {t(title)}
        </h2>
        <Button
          size="icon"
          variant="ghost"
          className="size-7 text-gray-400 hover:bg-transparent! hover:text-white"
          onClick={() => onViewChange(null)}
          title={t("player.close")}
          aria-label={t("player.close")}
        >
          <X className="size-4" />
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden">
        {/* The key replays it for every view; the panel itself opens at once. */}
        <div
          key={view}
          className={reducedMotion ? "h-full" : "panel-enter h-full"}
        >
          {content[view]()}
        </div>
      </div>
    </aside>
  );
}
