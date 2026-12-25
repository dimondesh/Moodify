import type { AppIcon } from "@moodify/shared/lib/appIcon";

/** The bridge of the macOS app (desktop/src/preload.cjs); absent in a browser. */

/** What the app and Dock menus show. */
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

export interface DesktopBridge {
  publish(state: DesktopPlayerState): void;
  onCommand(listener: (command: DesktopCommand) => void): () => void;
  /** The Dock icon; kept for the next start. */
  setIcon(icon: AppIcon): void;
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
