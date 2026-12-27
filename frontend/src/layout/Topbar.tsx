// src/components/ui/Topbar.tsx

import { useNavigate, Link, useLocation } from "react-router-dom";
import { useState, useEffect } from "react";
import {
  Search,
  LogOut,
  ListPlus,
  Download,
  Settings,
  UserIcon,
  Users,
  HomeIcon,
  Home,
  Compass,
  CompassIcon,
  MessageCircle,
  MessageCircleIcon,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { useAuthStore } from "@/stores/useAuthStore";
import { cn } from "@/lib/utils";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import {
  Drawer,
  DrawerTrigger,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  DrawerClose,
} from "@/components/ui/drawer";
import { useUIStore } from "@/stores/useUIStore";
import { useMediaQuery } from "@/hooks/useMediaQuery";
import { DESKTOP_MEDIA_QUERY, MOBILE_MEDIA_QUERY } from "@/constants/breakpoints";
import WaveAnalyzer from "@/layout/WaveAnalyzer";
import SearchBox from "@/components/search/SearchBox";
import { useTranslation } from "react-i18next";
import UpdateButton from "@/components/UpdateButton";
import DownloadAppLink from "@/components/DownloadAppLink";
import { downloadAppUrl } from "@/lib/downloadApp";
import MoodifyLogo from "@/components/MoodifyLogo";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { getUserAvatarUrl } from "@/lib/cdn";
import { useChatStore } from "@/stores/useChatStore";
import { useAudioSettingsStore } from "@/lib/webAudio";
import { webAudioFxSupported } from "@/lib/platform";
import { useConnectStore } from "@/stores/useConnectStore";
import { usePlayerStore } from "@/stores/usePlayerStore";

const Topbar = () => {
  const { t, i18n } = useTranslation();
  const downloadUrl = downloadAppUrl(i18n.resolvedLanguage);
  const navigate = useNavigate();
  const location = useLocation();
  const [isSearchVisible, setIsSearchVisible] = useState(false);
  const { user: authUser, logout } = useAuthStore();
  const isMobile = useMediaQuery(MOBILE_MEDIA_QUERY);
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY);
  const waveAnalyzerSetting = useAudioSettingsStore(
    (s) => s.waveAnalyzerEnabled,
  );
  const remote = useConnectStore((s) => s.remote);
  // Safari: the analyser node reads silence, so never show it there. The same
  // while another device plays.
  const waveAnalyzerEnabled =
    webAudioFxSupported && waveAnalyzerSetting && !remote;
  const { isPlaying } = usePlayerStore();

  const {
    isUserSheetOpen,
    setUserSheetOpen,
    rightPanel,
    setRightPanel,
  } = useUIStore();

  const { unreadMessages } = useChatStore();
  const totalUnread = Array.from(unreadMessages.values()).reduce(
    (acc, count) => acc + count,
    0,
  );

  // Состояния для кнопок навигации
  const [canGoBack, setCanGoBack] = useState(false);
  const [canGoForward, setCanGoForward] = useState(false);

  useEffect(() => {
    // Используем Navigation API (если доступно) для точного отслеживания истории Вперед/Назад
    const updateNavState = () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const nav = (window as any).navigation;
      if (nav) {
        setCanGoBack(nav.canGoBack);
        setCanGoForward(nav.canGoForward);
      } else {
        // Fallback для старых браузеров
        setCanGoBack((window.history.state?.idx ?? 0) > 0);
      }
    };

    updateNavState();

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const nav = (window as any).navigation;
    if (nav) {
      nav.addEventListener("currententrychange", updateNavState);
      return () => {
        nav.removeEventListener("currententrychange", updateNavState);
      };
    }
  }, [location]);

  useEffect(() => {
    if (!location.pathname.startsWith("/search") && isSearchVisible) {
      setIsSearchVisible(false);
    }
  }, [location.pathname, isSearchVisible]);

  const handleLogout = async () => {
    await logout();
  };

  const UserMenuItems = () => (
    <>
      <DrawerClose asChild>
        <Link
          to={`/users/${authUser?.id}`}
          className="flex items-center p-2 cursor-pointer hover:bg-zinc-700 rounded-md"
        >
          <UserIcon className="w-4 h-4 mr-2" />
          {t("topbar.profile")}
        </Link>
      </DrawerClose>
      <DrawerClose asChild>
        <Link
          to="/requests"
          className="flex items-center p-2 cursor-pointer hover:bg-zinc-700 rounded-md"
        >
          <ListPlus className="w-4 h-4 mr-2" />
          {t("topbar.addAlbum")}
        </Link>
      </DrawerClose>
      <DrawerClose asChild>
        <Link
          to="/settings"
          className="flex items-center p-2 cursor-pointer hover:bg-zinc-700 rounded-md"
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
            className="flex items-center p-2 cursor-pointer hover:bg-zinc-700 rounded-md"
          >
            <Download className="w-4 h-4 mr-2" />
            {t("topbar.downloadApp")}
          </a>
        </DrawerClose>
      )}

      <div className="w-full h-px bg-zinc-700 my-1" />
      <DrawerClose asChild>
        <div
          onClick={handleLogout}
          className="flex items-center text-red-400 p-2 cursor-pointer hover:bg-zinc-700 rounded-md"
        >
          <LogOut className="w-4 h-4 mr-2" />
          {t("topbar.logout")}
        </div>
      </DrawerClose>
    </>
  );

  return (
    // "topbar": the macOS app makes it the window's title bar (desktop/src/window.css).
    <div className="topbar flex items-center justify-between px-4 py-3 sticky top-0 bg-[#0f0f0f] z-20 border-b border-[#2a2a2a]">
      <div className="flex-1 flex justify-start">
        <div
          className={`flex gap-4 items-center ${
            isSearchVisible ? "hidden sm:flex" : "flex"
          }`}
        >
          <Link to="/" className="hover-brightness">
            <MoodifyLogo />
          </Link>

          {/* Navigation & WaveAnalyzer */}
          <div className="hidden lg:flex items-center h-8 ml-2">
            <div className="relative w-[100px] h-full group flex items-center justify-center">
              {/* Контейнер Анализатора (скрывается при наведении или если не играет) */}
              <div
                className={cn(
                  "absolute inset-0 flex items-center justify-center transition-all duration-300 pointer-events-none",
                  waveAnalyzerEnabled && isPlaying
                    ? "opacity-100 group-hover:opacity-0"
                    : "opacity-0",
                )}
              >
                {waveAnalyzerEnabled && (
                  <WaveAnalyzer width={100} height={24} />
                )}
              </div>

              {/* Контейнер Кнопок (появляется при наведении или если анализатор выключен/музыка на паузе) */}
              <div
                className={cn(
                  "absolute inset-0 flex items-center justify-center gap-2 transition-all duration-300",
                  waveAnalyzerEnabled && isPlaying
                    ? "opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto"
                    : "opacity-100 pointer-events-auto",
                )}
              >
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={!canGoBack}
                  className="h-8 w-8 rounded-full text-zinc-400 hover:text-white hover:bg-transparent! disabled:opacity-30 disabled:hover:bg-transparent! disabled:cursor-not-allowed"
                  onClick={() => navigate(-1)}
                >
                  <ChevronLeft className="size-7" />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={!canGoForward}
                  className="h-8 w-8 rounded-full text-zinc-400 hover:text-white hover:bg-transparent! disabled:opacity-30 disabled:hover:bg-transparent! disabled:cursor-not-allowed"
                  onClick={() => navigate(1)}
                >
                  <ChevronRight className="size-7" />
                </Button>
              </div>
            </div>
          </div>
        </div>
      </div>
      <div className="hidden md:block mr-2">
        <Link
          to="/"
          className={cn(
            buttonVariants({
              variant: "ghost",
              size: "sm",
              className: cn(
                "h-8 rounded-full transition-colors hover:bg-transparent! ",
                location.pathname === "/"
                  ? "text-white"
                  : "text-zinc-300 hover:text-white",
              ),
            }),
          )}
        >
          {location.pathname === "/" ? (
            <Home className="w-4 h-4 text-primary" />
          ) : (
            <HomeIcon className="w-4 h-4" />
          )}
        </Link>
      </div>
      <div
        className={`relative w-full max-w-lg ${
          isSearchVisible ? "block" : "hidden md:block"
        }`}
      >
        <SearchBox
          emptyPath="/"
          inputClassName="w-full bg-zinc-800/50 rounded-full py-2 pl-10 pr-12 text-sm text-white placeholder:text-zinc-400 focus:outline-none focus:ring-1 focus:ring-primary transition"
          trailing={
            <Link
              to="/search"
              className={cn(
                "absolute right-3 top-1/2 -translate-y-1/2 hover:text-white transition-colors",
                location.pathname === "/search"
                  ? "text-primary"
                  : "text-zinc-400",
              )}
              title={t("sidebar.search")}
            >
              {location.pathname === "/search" ? (
                <CompassIcon className="w-4 h-4" />
              ) : (
                <Compass className="w-4 h-4" />
              )}
            </Link>
          }
        />
        {isSearchVisible && (
          <Button
            variant="ghost"
            size="sm"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-zinc-400 hover:text-white md:hidden"
            onClick={() => {
              setIsSearchVisible(false);
              if (location.pathname.startsWith("/search")) {
                navigate(-1);
              }
            }}
          >
            {t("topbar.cancel")}
          </Button>
        )}
      </div>
      <div className="flex-1 flex justify-end">
        <div
          className={`flex items-center gap-4 ${
            isSearchVisible ? "hidden" : "flex"
          }`}
        >
          <UpdateButton />
          {authUser && <DownloadAppLink iconOnly />}
          {authUser && (
            <Button
              size="icon"
              variant="ghost"
              className="md:hidden hover:bg-transparent!"
              onClick={() => setIsSearchVisible(true)}
            >
              <Search className="w-4 h-4" />
            </Button>
          )}

          {isDesktop && (
            <Button
              size="icon"
              variant="ghost"
              className={`hover:bg-transparent! h-8 w-8 ${
                rightPanel === "friends" ? "text-primary" : "text-zinc-400"
              }`}
              onClick={() =>
                setRightPanel(rightPanel === "friends" ? null : "friends")
              }
              aria-pressed={rightPanel === "friends"}
              title={t("topbar.friendsActivity")}
            >
              <Users className="w-4 h-4" />
            </Button>
          )}
          {authUser && (
            <Link
              to="/chat"
              className={cn(
                buttonVariants({
                  variant: "ghost",
                  size: "icon",
                  className: cn(
                    "hover:bg-transparent! h-8 w-8 relative",
                    location.pathname === "/chat"
                      ? "text-primary"
                      : "text-zinc-400",
                  ),
                }),
              )}
              title={t("sidebar.messages")}
            >
              {location.pathname === "/chat" ? (
                <MessageCircleIcon className="w-4 h-4" />
              ) : (
                <MessageCircle className="w-4 h-4" />
              )}
              {totalUnread > 0 && (
                <span className="absolute -top-1 -right-1 bg-primary text-white text-xs rounded-full h-4 px-1.5 flex items-center justify-center font-semibold min-w-[16px]">
                  {totalUnread > 99 ? "99+" : totalUnread}
                </span>
              )}
            </Link>
          )}
          {authUser ? (
            isMobile ? (
              <Drawer
                direction="right"
                open={isUserSheetOpen}
                onOpenChange={setUserSheetOpen}
              >
                <DrawerTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="relative h-8 w-8 rounded-full hover:bg-transparent!"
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
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="relative h-8 w-8 rounded-full hover:bg-transparent! hover:cursor-pointer"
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
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent className="w-48 p-1" align="end">
                  {authUser.fullName && (
                    <DropdownMenuItem className="text-sm font-semibold cursor-default text-white p-2 opacity-100 hover:bg-zinc-800/50">
                      {authUser.fullName}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator className="bg-zinc-800/50" />
                  <DropdownMenuItem asChild className="p-0">
                    <Link
                      to={`/users/${authUser?.id}`}
                      className="flex items-center w-full p-2 cursor-pointer hover:bg-zinc-800/50 rounded-sm"
                    >
                      <UserIcon className="w-4 h-4 mr-2" />
                      {t("topbar.profile")}
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() =>
                      isDesktop ? setRightPanel("albums") : navigate("/requests")
                    }
                    className="p-2 cursor-pointer hover:bg-zinc-800/50"
                  >
                    <ListPlus className="w-4 h-4 mr-2" />
                    {t("topbar.addAlbum")}
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild className="p-0">
                    <Link
                      to="/settings"
                      className="flex items-center w-full p-2 cursor-pointer hover:bg-zinc-800/50 rounded-sm"
                    >
                      <Settings className="w-4 h-4 mr-2" />
                      {t("topbar.settings")}
                    </Link>
                  </DropdownMenuItem>
                  {downloadUrl && (
                    <DropdownMenuItem asChild className="p-0">
                      <a
                        href={downloadUrl}
                        target="_blank"
                        rel="noopener"
                        className="flex items-center w-full p-2 cursor-pointer hover:bg-zinc-800/50 rounded-sm"
                      >
                        <Download className="w-4 h-4 mr-2" />
                        {t("topbar.downloadApp")}
                      </a>
                    </DropdownMenuItem>
                  )}

                  <DropdownMenuItem
                    onClick={handleLogout}
                    className="text-red-400 p-2 cursor-pointer hover:bg-zinc-800/50"
                  >
                    <LogOut className="w-4 h-4 mr-2" />
                    {t("topbar.logout")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )
          ) : (
            <div className="flex items-center gap-2">
              <DownloadAppLink />
              {/* Keeps the app apart from the two buttons of an account. */}
              {downloadUrl && (
                <div className="hidden lg:block h-5 w-px bg-zinc-700" />
              )}
              <Button
                asChild
                variant="ghost"
                className="text-zinc-300 hover:text-white hover:bg-zinc-800/50"
              >
                <Link to="/register" state={{ mode: "signup" }}>
                  {t("auth.registerTitle")}
                </Link>
              </Button>
              <Button
                asChild
                className="bg-primary text-white hover:bg-violet-600"
              >
                <Link to="/login">{t("auth.signIn")}</Link>
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default Topbar;
