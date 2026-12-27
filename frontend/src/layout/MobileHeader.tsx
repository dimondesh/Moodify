// src/components/ui/MobileHeader.tsx

import UpdateButton from "@/components/UpdateButton";
import DownloadAppLink from "@/components/DownloadAppLink";
import { downloadAppUrl } from "@/lib/downloadApp";
import { useLocation } from "react-router-dom";
import { useAuthStore } from "@/stores/useAuthStore";
import { useUIStore } from "@/stores/useUIStore";
import { useTranslation } from "react-i18next";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { getUserAvatarUrl } from "@/lib/cdn";
import { Button } from "@/components/ui/button";
import {
  Drawer,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerTrigger,
  DrawerClose,
} from "@/components/ui/drawer";
import { ListPlus, Download, LogOut, Settings, UserIcon, MessageCircle } from "lucide-react";
import { Link } from "react-router-dom";
import { useChatStore } from "@/stores/useChatStore";

interface MobileHeaderProps {
  title: string;
}

const MobileHeader = ({ title }: MobileHeaderProps) => {
  const { t, i18n } = useTranslation();
  const downloadUrl = downloadAppUrl(i18n.resolvedLanguage);
  const { user: authUser, logout } = useAuthStore();
  const { isUserSheetOpen, setUserSheetOpen } = useUIStore();
  const location = useLocation();
  const { unreadMessages } = useChatStore();
  const totalUnread = Array.from(unreadMessages.values()).reduce(
    (acc, count) => acc + count,
    0,
  );

  const handleLogout = async () => {
    await logout();
  };

  const UserMenuItems = () => (
    <>
      <DrawerClose asChild>
        <Link
          to="/chat"
          className="flex items-center p-2 cursor-pointer hover:bg-zinc-800/50 rounded-md relative"
        >
          <MessageCircle className="w-4 h-4 mr-2" />
          {t("sidebar.messages")}
          {totalUnread > 0 && (
            <span className="ml-auto bg-primary text-white text-[10px] rounded-full h-5 min-w-5 px-1.5 flex items-center justify-center font-bold">
              {totalUnread > 99 ? "99+" : totalUnread}
            </span>
          )}
        </Link>
      </DrawerClose>
      <DrawerClose asChild>
        <Link
          to={`/users/${authUser?.id}`}
          className="flex items-center p-2 cursor-pointer hover:bg-zinc-800/50 rounded-md"
        >
          <UserIcon className="w-4 h-4 mr-2" />
          {t("topbar.profile")}
        </Link>
      </DrawerClose>
      <DrawerClose asChild>
        <Link
          to="/requests"
          className="flex items-center p-2 cursor-pointer hover:bg-zinc-800/50 rounded-md"
        >
          <ListPlus className="w-4 h-4 mr-2" />
          {t("topbar.addAlbum")}
        </Link>
      </DrawerClose>
      <DrawerClose asChild>
        <Link
          to="/settings"
          className="flex items-center p-2 cursor-pointer hover:bg-zinc-800/50 rounded-md"
        >
          <Settings className="w-4 h-4 mr-2" />
          {t("topbar.settings")}
        </Link>
      </DrawerClose>

      {downloadUrl && (
        <DrawerClose asChild>
          <a
            href={downloadUrl}
            target="_blank"
            rel="noopener"
            className="flex items-center p-2 cursor-pointer hover:bg-zinc-800/50 rounded-md"
          >
            <Download className="w-4 h-4 mr-2" />
            {t("topbar.downloadApp")}
          </a>
        </DrawerClose>
      )}

      <div className="w-full h-px bg-zinc-800/50 my-1" />
      <DrawerClose asChild>
        <div
          onClick={handleLogout}
          className="flex items-center text-red-400 p-2 cursor-pointer hover:bg-zinc-800/50 rounded-md"
        >
          <LogOut className="w-4 h-4 mr-2" />
          {t("topbar.logout")}
        </div>
      </DrawerClose>
    </>
  );

  // Определяем, нужно ли показывать хедер на текущей странице
  const shouldShowHeader = () => {
    const path = location.pathname;
    return (
      path === "/" || // домашняя страница
      path === "/search" || // страница поиска
      path === "/library" || // медиатека
      path === "/chat" // страница чата
    );
  };

  if (!shouldShowHeader()) {
    return null;
  }

  return (
    <div className="flex items-center justify-between px-4 py-2 sticky top-0 bg-[#0f0f0f] z-20 md:hidden">
      <h1 className="text-lg font-semibold text-white truncate flex-1">
        {title}
      </h1>

      <div className="flex items-center gap-2">
        <UpdateButton />
        {authUser && <DownloadAppLink iconOnly />}
        {authUser ? (
          <Drawer
            direction="right"
            open={isUserSheetOpen}
            onOpenChange={setUserSheetOpen}
          >
            <DrawerTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="relative h-8 w-8 rounded-full hover:bg-zinc-800/50 flex-shrink-0"
              >
                <Avatar className="w-8 h-8 object-cover">
                  <AvatarImage
                    src={getUserAvatarUrl(authUser)}
                    alt="avatar"
                    className="object-cover"
                  />
                  <AvatarFallback className="bg-primary text-white font-semibold">
                    {authUser.fullName?.[0]}
                  </AvatarFallback>
                </Avatar>
                {totalUnread > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-[#0f0f0f]" />
                )}
              </Button>
            </DrawerTrigger>
            <DrawerContent
              className="bg-[#0f0f0f] border-l-[#2a2a2a] text-white w-[250px] p-0 h-full"
              aria-describedby={undefined}
            >
              <DrawerHeader className="p-4 border-b border-[#2a2a2a]">
                <DrawerTitle className="sr-only">User Menu</DrawerTitle>
                <div className="flex items-center gap-3">
                  <Avatar className="w-10 h-10 object-cover">
                    <AvatarImage
                      src={getUserAvatarUrl(authUser)}
                      alt="avatar"
                      className="object-cover"
                    />
                    <AvatarFallback className="bg-primary text-white font-semibold">
                      {authUser.fullName?.[0]}
                    </AvatarFallback>
                  </Avatar>
                  <p className="font-semibold">{authUser.fullName}</p>
                </div>
              </DrawerHeader>
              <div className="p-4 flex flex-col gap-1">
                <UserMenuItems />
              </div>
            </DrawerContent>
          </Drawer>
        ) : (
          <div className="flex items-center gap-1">
            <DownloadAppLink iconOnly />
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="px-2 text-zinc-300 hover:text-white hover:bg-zinc-800/50"
            >
              <Link to="/register" state={{ mode: "signup" }}>
                {t("auth.registerTitle")}
              </Link>
            </Button>
            <Button
              asChild
              size="sm"
              className="bg-primary text-white hover:bg-primary"
            >
              <Link to="/login">{t("auth.signIn")}</Link>
            </Button>
          </div>
        )}
      </div>
    </div>
  );
};

export default MobileHeader;
