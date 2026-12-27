import type { AppIcon } from "@moodify/shared/lib/appIcon";

/** The bridge of the macOS and Windows app (desktop/src/preload.cjs); absent in a browser. */

/** What the app, Dock and tray menus show. */
export interface DesktopPlayerState {
  song: { id: string; title: string; artists: string } | null;
  isPlaying: boolean;
  liked: boolean;
  /** Liking needs an account. */
  canLike: boolean;
  language: string;
}

export type DesktopCommand =
  | { type: "toggle" | "next" | "previous" | "like" }
  | { type: "navigate"; path: string };

export interface DesktopUpdate {
  version: string;
  status: "available" | "downloading" | "installing" | "failed";
  /** Of the download, 0 to 1. */
  progress: number;
}

export interface DesktopBridge {
  /** Node's name of the system: "darwin" or "win32". Missing in macOS apps before Windows had one. */
  platform?: string;
  publish(state: DesktopPlayerState): void;
  onCommand(listener: (command: DesktopCommand) => void): () => void;
  /** The icon in the Dock or on the taskbar; kept for the next start. */
  setIcon(icon: AppIcon): void;
  /** Calls at once and on every change; null while there is no new version. Since 1.1.0. */
  onUpdate?(listener: (update: DesktopUpdate | null) => void): () => void;
  /** Download, replace the app and restart; after a failure, open the downloads page. */
  installUpdate?(): void;
  /** Sign in with Google in the system browser: a Google access token. */
  googleLogin(): Promise<string>;
}

declare global {
  interface Window {
    moodifyDesktop?: DesktopBridge;
  }
}

export const desktop: DesktopBridge | undefined =
  typeof window === "undefined" ? undefined : window.moodifyDesktop;

export const isDesktopApp = Boolean(desktop);
export const isWindowsApp = desktop?.platform === "win32";
