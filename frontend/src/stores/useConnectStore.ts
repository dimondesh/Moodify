/**
 * Playback on one of the account's devices, controlled from any of them:
 * @moodify/shared/player/connect wired to the web app. Imported in main.tsx,
 * before the first render, as it wraps the player store's actions.
 */
import { create } from "zustand";
import toast from "react-hot-toast";
import {
  createConnect,
  initialConnectState,
  type ConnectDevice,
  type ConnectState,
} from "@moodify/shared/player/connect";
import { createJam, isInJam } from "@moodify/shared/player/jam";
import i18n from "@/lib/i18n";
import { isDesktopApp } from "@/lib/desktopApp";
import { isIosDevice, webAudioFxSupported } from "@/lib/platform";
import { silentAudioService } from "@/lib/silentAudioService";
import { unlockAudioElement } from "@/lib/audioBridge";
import { useAudioSettingsStore } from "@/lib/webAudio";
import { useAuthStore } from "./useAuthStore";
import { useChatStore } from "./useChatStore";
import { useJamStore } from "./useJamStore";
import { usePlayerStore } from "./usePlayerStore";

export const useConnectStore = create<ConnectState>(() => initialConnectState);

const DEVICE_ID_KEY = "moodify-connect-device-id";

/** getRandomValues, not randomUUID: that one is missing on plain http. */
const newId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");

/**
 * Every tab is a device of its own. The id survives a reload, but a duplicated
 * tab copies sessionStorage: the lock, held while the tab lives, tells them apart.
 */
async function tabDeviceId(): Promise<string> {
  const saved = sessionStorage.getItem(DEVICE_ID_KEY);
  const hold = (id: string) =>
    new Promise<boolean>((resolve) => {
      if (!navigator.locks) return resolve(true);
      navigator.locks
        .request(`${DEVICE_ID_KEY}:${id}`, { ifAvailable: true }, (lock) => {
          resolve(Boolean(lock));
          return lock ? new Promise<void>(() => {}) : undefined;
        })
        .catch(() => resolve(true));
    });
  if (saved && (await hold(saved))) return saved;
  const id = newId();
  sessionStorage.setItem(DEVICE_ID_KEY, id);
  void hold(id);
  return id;
}

/** Silence, 8 samples of it. */
const SILENT_WAV =
  "data:audio/wav;base64,UklGRiwAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQgAAACAgICAgICAgA==";

/** Whether the browser lets this page start sound without a click (yet). */
function mayStartSound(): Promise<boolean> {
  return Promise.race([
    new Audio(SILENT_WAV).play().then(
      () => true,
      (e: unknown) => !(e instanceof DOMException && e.name === "NotAllowedError"),
    ),
    // No answer, as in a tab opened in the background: a click will tell.
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 500)),
  ]);
}

function describeDevice(): Omit<ConnectDevice, "id" | "canPlay"> {
  const ua = navigator.userAgent;
  const browser = /Edg(A|iOS)?\//.test(ua)
    ? "Edge"
    : /OPR\//.test(ua)
      ? "Opera"
      : /Firefox\/|FxiOS\//.test(ua)
        ? "Firefox"
        : /Chrome\/|CriOS\//.test(ua)
          ? "Chrome"
          : "Safari";
  const android = /Android/.test(ua);
  const ios = !android && isIosDevice();
  const tablet = ios ? !/iPhone|iPod/.test(ua) : android && !/Mobile/.test(ua);
  const phone = !tablet && (ios || android);
  const system = ios
    ? tablet
      ? "iPad"
      : "iPhone"
    : android
      ? "Android"
      : /Mac/.test(ua)
        ? "Mac"
        : /Win/.test(ua)
          ? "Windows"
          : "Linux";
  return {
    name: `${system} (${isDesktopApp ? "Moodify" : browser})`,
    type: phone ? "phone" : tablet ? "tablet" : "computer",
    // As in the player bar: phones and tablets use their own volume buttons.
    supportsVolume: !phone && !tablet,
    supportsEffects: webAudioFxSupported,
  };
}

let controller: ReturnType<typeof createConnect> | null = null;
/** Clicked before the controller was there. */
let unlocked = false;
let mayPlay = false;

/** Before createConnect: both wrap the player's actions, this one first. */
export const jam = createJam({
  player: usePlayerStore,
  jam: useJamStore,
  connect: useConnectStore,
  socket: useChatStore.getState().socket,
  getUser: () => {
    const { user, accessToken } = useAuthStore.getState();
    return user && accessToken && !user.isAnonymous
      ? { id: user.id, name: user.fullName }
      : null;
  },
  mayPlay: () => mayPlay || unlocked,
  onNotice: (notice) => {
    const message = i18n.t(`jam.notice.${notice}`);
    const id = `jam.${notice}`;
    if (notice === "ended") toast(message, { id });
    else toast.error(message, { id });
  },
  // JamInvites shows them.
  onInvite: () => {},
  takeSound: () => transferPlayback(useConnectStore.getState().deviceId),
  activate: () => controller?.activate(),
});

void Promise.all([tabDeviceId(), mayStartSound()]).then(([id, canPlay]) => {
  mayPlay = canPlay;
  controller = createConnect({
    player: usePlayerStore,
    connect: useConnectStore,
    socket: useChatStore.getState().socket,
    device: { id, ...describeDevice(), canPlay: canPlay || unlocked },
    settings: useAudioSettingsStore,
    isSignedIn: () => {
      const { user, accessToken } = useAuthStore.getState();
      return Boolean(user && accessToken);
    },
    onUnreachable: () =>
      toast.error(i18n.t("connect.unreachable"), { id: "connect.unreachable" }),
    onRegistered: jam.register,
    normalSpeed: () => isInJam(useJamStore.getState()),
  });
});

useConnectStore.subscribe((s, prev) => {
  // The iOS keepalive is for sound from this device.
  if (s.remote && !prev.remote) silentAudioService.pause();
});

export const takeResumePosition = (songId: string) =>
  jam.takeResume(songId) || (controller?.takeResume(songId) ?? 0);

/** The browser refused to start the sound without a click on this page. */
export function stopBlockedPlayback() {
  mayPlay = false;
  unlocked = false;
  usePlayerStore.setState({ isPlaying: false });
  controller?.setCanPlay(false);
}

/** A click on this page allowed sound: the other devices may start it now. */
export function allowRemotePlayback() {
  unlocked = true;
  controller?.setCanPlay(true);
}

/** Call from a click: moving playback here needs the browser's permission. */
export function transferPlayback(deviceId: string) {
  if (deviceId === useConnectStore.getState().deviceId) unlockAudioElement();
  controller?.transferTo(deviceId);
}
