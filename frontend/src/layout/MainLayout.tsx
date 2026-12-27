// frontend/src/layout/MainLayout.tsx

import { Outlet, useLocation } from "react-router-dom";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "../components/ui/resizable";
import LeftSidebar from "./LeftSidebar";
import { MaximizedLibrary } from "./MaximizedLibrary";
import { RightPanel } from "./RightPanel";
import AudioPlayer from "./AudioPlayer";
import DesktopPlayer from "./DesktopPlayer";
import { isDesktopApp } from "@/lib/desktopApp";
import PlaybackControls from "./PlaybackControls";
import Topbar from "@/layout/Topbar";
import MobileHeader from "@/layout/MobileHeader";
import BottomNavigationBar from "./BottomNavigationBar";
import { useEffect, useState, useRef } from "react";
import type { ImperativePanelHandle } from "react-resizable-panels";
import { usePlayerStore } from "../stores/usePlayerStore";
import LyricsPage from "@/pages/LyricsPage/LyricsPage";
import DynamicTitleUpdater from "@/components/DynamicTitleUpdater";
import { useContainerScroll } from "../hooks/useContainerScroll";
import { useUIStore } from "../stores/useUIStore";
import { useAuthStore } from "../stores/useAuthStore";
import { useMediaQuery } from "../hooks/useMediaQuery";
import { DESKTOP_MEDIA_QUERY, MOBILE_MEDIA_QUERY } from "@/constants/breakpoints";
import { cn } from "../lib/utils";
import { useTranslation } from "react-i18next";
import { JamInvites } from "@/components/jam/JamInvites";
import { PlaylistFormDialog } from "@/components/PlaylistFormDialog";
import { ShareDialog } from "./ShareDialog";
import { Drawer } from "vaul";

/** The library as a column of covers. */
const COLLAPSED_SIDEBAR_WIDTH = 72;
const MIN_SIDEBAR_WIDTH = 240;
/** The queue needs about 280px. */
const MIN_RIGHT_PANEL_WIDTH = 280;

/** Panel sizes are percents of the window, the store keeps px. */
const getSideSizes = (
  windowWidth: number,
  minWidth: number,
  maxPercent: number,
  width: number | null,
) => {
  const toPercent = (px: number) => (px / windowWidth) * 100;
  const min = Math.min(50, Math.max(15, toPercent(minWidth)));
  const max = Math.max(maxPercent, min);
  const size =
    width === null ? min : Math.min(max, Math.max(min, toPercent(width)));
  return { min, max, size };
};

const MainLayout = () => {
  const isMobile = useMediaQuery(MOBILE_MEDIA_QUERY);
  const location = useLocation();
  const isChatConversation = useUIStore((s) => s.isChatConversationOpen);
  const prevLocationPathname = useRef(location.pathname);
  const { t } = useTranslation();
  const scrollContainerRef = useContainerScroll();

  const getMobileHeaderTitle = (pathname: string) => {
    const hour = new Date().getHours();
    const getGreeting = () => {
      if (hour < 12) return t("greetings.morning");
      if (hour < 18) return t("greetings.afternoon");
      return t("greetings.evening");
    };

    switch (pathname) {
      case "/":
        return getGreeting();
      case "/search":
        return t("sidebar.search");
      case "/library":
        return t("sidebar.library");
      case "/chat":
        return t("pages.chat.title");
      default:
        return "";
    }
  };

  const [isCompactView, setIsCompactView] = useState(false);
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const leftPanelRef = useRef<ImperativePanelHandle>(null);
  const rightPanelRef = useRef<ImperativePanelHandle>(null);
  const panelsRef = useRef<HTMLDivElement>(null);
  const {
    currentSong,
    isFullScreenPlayerOpen,
    isDesktopLyricsOpen,
    isMobileLyricsFullScreen,
    setIsDesktopLyricsOpen,
    setIsMobileLyricsFullScreen,
    setIsFullScreenPlayerOpen,
    togglePlay,
  } = usePlayerStore();

  const {
    editingPlaylist,
    playlistFormOnSuccess,
    closeAllDialogs,
    shareEntity,
    isEditProfileDialogOpen,
    playlistToDelete,
    songToRemoveFromPlaylist,
    isUserSheetOpen,
    rightPanel,
    setRightPanel,
    isLibraryCollapsed,
    setIsLibraryCollapsed,
    isLibraryMaximized,
    setIsLibraryMaximized,
    leftSidebarWidth,
    setLeftSidebarWidth,
    rightPanelWidth,
    setRightPanelWidth,
  } = useUIStore();
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY);
  const signedIn = useAuthStore((s) => Boolean(s.user));
  const needsAccount = rightPanel === "devices" || rightPanel === "albums";
  const shownPanel =
    isDesktop && (signedIn || !needsAccount) ? rightPanel : null;
  const showMaximizedLibrary =
    isLibraryMaximized && isDesktop && signedIn && !isDesktopLyricsOpen;

  const left = getSideSizes(
    windowWidth,
    MIN_SIDEBAR_WIDTH,
    30,
    leftSidebarWidth,
  );
  const collapsedSize = (COLLAPSED_SIDEBAR_WIDTH / windowWidth) * 100;
  const right = getSideSizes(
    windowWidth,
    MIN_RIGHT_PANEL_WIDTH,
    30,
    rightPanelWidth,
  );

  const toggleLibraryCollapsed = () => {
    if (isLibraryCollapsed) leftPanelRef.current?.resize(left.size);
    else leftPanelRef.current?.collapse();
  };

  const maximizeLibrary = () => {
    setIsDesktopLyricsOpen(false);
    setIsLibraryMaximized(true);
  };

  // Any navigation, even to the page that is already open, shows that page.
  useEffect(() => {
    setIsLibraryMaximized(false);
  }, [location.key, setIsLibraryMaximized]);

  const isAnyDialogOpen =
    !!editingPlaylist ||
    !!shareEntity ||
    isEditProfileDialogOpen ||
    !!playlistToDelete ||
    !!songToRemoveFromPlaylist;

  useEffect(() => {
    if (prevLocationPathname.current !== location.pathname) {
      if (isDesktopLyricsOpen) {
        setIsDesktopLyricsOpen(false);
      }
      if (isMobileLyricsFullScreen) {
        setIsMobileLyricsFullScreen(false);
      }
    }
    prevLocationPathname.current = location.pathname;
  }, [
    location.pathname,
    isDesktopLyricsOpen,
    isMobileLyricsFullScreen,
    setIsDesktopLyricsOpen,
    setIsMobileLyricsFullScreen,
  ]);

  useEffect(() => {
    const rootElement = document.getElementById("root");
    if (rootElement) {
      if (isAnyDialogOpen && !isFullScreenPlayerOpen && !isUserSheetOpen) {
        rootElement.classList.add("dialog-open-root-lock");
      } else {
        rootElement.classList.remove("dialog-open-root-lock");
      }
    }
    return () => {
      if (rootElement) {
        rootElement.classList.remove("dialog-open-root-lock");
      }
      document.body.style.pointerEvents = "";
    };
  }, [isAnyDialogOpen, isFullScreenPlayerOpen, isUserSheetOpen]);

  useEffect(() => {
    const checkScreenSize = () => {
      const isCompact = window.innerWidth < 1024;
      setIsCompactView(isCompact);
      setWindowWidth(window.innerWidth);
    };

    checkScreenSize();
    window.addEventListener("resize", checkScreenSize);
    return () => window.removeEventListener("resize", checkScreenSize);
  }, []);

  useEffect(() => {
    if (isUserSheetOpen && isMobile) {
      document.body.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
    };
  }, [isUserSheetOpen, isMobile]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== " ") {
        return;
      }

      const target = event.target as HTMLElement;
      const isTyping =
        target.tagName === "INPUT" ||
        target.tagName === "TEXTAREA" ||
        target.tagName === "SELECT" ||
        target.isContentEditable;

      if (isTyping) {
        return;
      }

      event.preventDefault();

      if (currentSong) {
        togglePlay();
      }
    };

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [togglePlay, currentSong]);

  return (
    <div
      className={cn(
        "h-screen bg-[#0f0f0f] text-white flex flex-col transition-transform ease-in-out",
        isUserSheetOpen && isMobile
          ? "duration-300 -translate-x-[290px] rounded-none overflow-hidden"
          : "duration-300 translate-x-0 rounded-none",
      )}
    >
      <DynamicTitleUpdater />
      {isDesktopApp ? <DesktopPlayer /> : <AudioPlayer />}
      {isMobile && !isChatConversation && (
        <MobileHeader title={getMobileHeaderTitle(location.pathname)} />
      )}
      {!isMobile && <Topbar />}
      <div ref={panelsRef} className="relative min-h-0 flex-1 overflow-hidden">
        <ResizablePanelGroup
          direction="horizontal"
          className="overflow-hidden"
          id="main-layout-group"
        >
          {!isMobile && (
            <>
              <ResizablePanel
                ref={leftPanelRef}
                id="left-sidebar-panel"
                order={1}
                collapsible
                collapsedSize={collapsedSize}
                defaultSize={isLibraryCollapsed ? collapsedSize : left.size}
                minSize={left.min}
                maxSize={left.max}
                onCollapse={() => setIsLibraryCollapsed(true)}
                onExpand={() => setIsLibraryCollapsed(false)}
                className="hidden lg:block"
                inert={showMaximizedLibrary}
              >
                <LeftSidebar
                  variant={isLibraryCollapsed ? "collapsed" : "sidebar"}
                  onToggleCollapsed={toggleLibraryCollapsed}
                  onToggleMaximized={maximizeLibrary}
                />
              </ResizablePanel>
              <ResizableHandle
                id="left-handle"
                disabled={showMaximizedLibrary}
                className="hidden lg:block"
                onDragging={(isDragging) => {
                  const panel = leftPanelRef.current;
                  if (isDragging || !panel || panel.isCollapsed()) return;
                  setLeftSidebarWidth((panel.getSize() / 100) * windowWidth);
                }}
              />
            </>
          )}

          <ResizablePanel
            id="main-content-panel"
            order={2}
            className="flex-1 bg-[#0f0f0f]"
            inert={showMaximizedLibrary}
          >
            <div
              ref={scrollContainerRef}
              className="h-full w-full overflow-y-auto hide-scrollbar "
            >
              {isMobile ? (
                <>
                  <Outlet />
                  <Drawer.Root
                    dismissible
                    closeThreshold={0.15}
                    open={isMobileLyricsFullScreen}
                    onOpenChange={(open) => {
                      if (!open) {
                        setIsMobileLyricsFullScreen(false);
                        setIsFullScreenPlayerOpen(true);
                      }
                    }}
                  >
                    <Drawer.Portal>
                      <Drawer.Overlay className="fixed inset-0 bg-black/50 z-[80]" />
                      <Drawer.Content
                        aria-describedby={undefined}
                        className="isolate bg-zinc-950 flex flex-col pt-0! w-full max-w-none h-[100dvh] max-h-[100dvh] min-h-0 overflow-hidden fixed bottom-0 left-0 right-0 z-[80] outline-none border-0 pt-[max(env(safe-area-inset-top),0.5rem)]"
                      >
                        <LyricsPage variant="mobile-drawer" />
                      </Drawer.Content>
                    </Drawer.Portal>
                  </Drawer.Root>
                </>
              ) : !isCompactView && isDesktopLyricsOpen ? (
                <div className="relative h-full w-full min-h-0">
                  <LyricsPage variant="desktop" />
                </div>
              ) : (
                <Outlet />
              )}
            </div>
          </ResizablePanel>

          {shownPanel && (
            <>
              <ResizableHandle
                id="right-handle"
                onDragging={(isDragging) => {
                  const panel = rightPanelRef.current;
                  if (isDragging || !panel) return;
                  setRightPanelWidth((panel.getSize() / 100) * windowWidth);
                }}
              />
              <ResizablePanel
                ref={rightPanelRef}
                id="right-panel"
                order={3}
                defaultSize={right.size}
                minSize={right.min}
                maxSize={right.max}
                onResize={(size) =>
                  panelsRef.current?.style.setProperty(
                    "--right-panel-share",
                    String(size / 100),
                  )
                }
              >
                <RightPanel view={shownPanel} onViewChange={setRightPanel} />
              </ResizablePanel>
            </>
          )}
        </ResizablePanelGroup>
        <MaximizedLibrary
          isOpen={showMaximizedLibrary}
          sidebarWidth={
            isLibraryCollapsed
              ? COLLAPSED_SIDEBAR_WIDTH
              : (left.size / 100) * windowWidth
          }
          hasRightPanel={!!shownPanel}
          onClose={() => setIsLibraryMaximized(false)}
        />
      </div>
      <PlaybackControls />
      <JamInvites />
      {isCompactView &&
        !isChatConversation &&
        !isFullScreenPlayerOpen &&
        !isMobileLyricsFullScreen && <BottomNavigationBar />}
      <ShareDialog entity={shareEntity} onClose={closeAllDialogs} />
      <PlaylistFormDialog
        isOpen={!!editingPlaylist}
        playlist={editingPlaylist}
        onClose={closeAllDialogs}
        editSuccessCallback={playlistFormOnSuccess}
      />
    </div>
  );
};

export default MainLayout;
