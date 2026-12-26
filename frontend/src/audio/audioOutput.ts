/**
 * Which speakers or headphones the desktop app plays through. Only there: a
 * browser names the outputs only after access to the microphone.
 */
import toast from "react-hot-toast";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { selectRemoteDevice } from "@moodify/shared/player/connect";
import i18n from "@/lib/i18n";
import { useConnectStore } from "@/stores/useConnectStore";
import { usePlayerStore } from "@/stores/usePlayerStore";

/** The output chosen in the system settings, whichever it is. */
export const SYSTEM_OUTPUT = "";
/** Chromium's entry for it, next to the real ones. */
const DEFAULT_ID = "default";

export interface AudioOutput {
  id: string;
  name: string;
  kind: "bluetooth" | "headphones" | "monitor" | "speaker";
  /** The same for a device's own entry and the "default" one that points to it. */
  groupId: string;
}

/** Not in TypeScript's DOM types yet. */
type SinkContext = AudioContext & { setSinkId(id: string): Promise<void> };

interface AudioOutputStore {
  outputs: AudioOutput[];
  /** What the system plays through now. */
  systemOutput: AudioOutput | null;
  /** The user's choice; kept while that device is away. */
  chosenId: string;
  /** What plays: the choice, or the system's output while it is away. */
  activeId: string;
}

export const useAudioOutputStore = create<AudioOutputStore>()(
  persist(
    (): AudioOutputStore => ({
      outputs: [],
      systemOutput: null,
      chosenId: SYSTEM_OUTPUT,
      activeId: SYSTEM_OUTPUT,
    }),
    {
      name: "audio-output",
      partialize: (s) => ({ chosenId: s.chosenId }),
    },
  ),
);

let ctx: SinkContext | null = null;

function toOutput({ deviceId, groupId, label }: MediaDeviceInfo): AudioOutput {
  const kind = /\(bluetooth\)/i.test(label)
    ? "bluetooth"
    : /headphone|headset|airpods/i.test(label)
      ? "headphones"
      : /\((hdmi|displayport)\)/i.test(label)
        ? "monitor"
        : "speaker";
  // "Default - Speakers (Built-in)" -> "Speakers"
  const name = label
    .replace(/^Default - /, "")
    .replace(/ \((bluetooth|built-in|hdmi|displayport|usb|airplay|virtual|[\da-f]{4}:[\da-f]{4})\)/gi, "");
  return { id: deviceId, name, kind, groupId };
}

async function route(id: string) {
  await ctx?.setSinkId(id);
  useAudioOutputStore.setState({ activeId: id });
}

async function refresh() {
  const devices = (await navigator.mediaDevices.enumerateDevices())
    .filter((d) => d.kind === "audiooutput")
    .map(toOutput);
  const outputs = devices.filter((d) => d.id !== DEFAULT_ID);
  const systemOutput = devices.find((d) => d.id === DEFAULT_ID) ?? null;

  const before = useAudioOutputStore.getState();
  const played =
    before.activeId === SYSTEM_OUTPUT
      ? before.systemOutput
      : before.outputs.find((o) => o.id === before.activeId);
  // Headphones gone: pause instead of playing out loud, as on the phone.
  if (
    played &&
    !outputs.some((o) => o.groupId === played.groupId) &&
    usePlayerStore.getState().isPlaying &&
    !selectRemoteDevice(useConnectStore.getState())
  ) {
    usePlayerStore.setState({ isPlaying: false });
  }

  useAudioOutputStore.setState({ outputs, systemOutput });
  const wanted = outputs.some((o) => o.id === before.chosenId)
    ? before.chosenId
    : SYSTEM_OUTPUT;
  if (wanted !== before.activeId) await route(wanted);
}

/** One at a time: a device coming or going fires several events in a row. */
let queue: Promise<void> = Promise.resolve();
function enqueue(task: () => Promise<void>): Promise<void> {
  const run = queue.then(task);
  queue = run.catch((e: unknown) => console.warn("[output]", e));
  return run;
}

/** Follows the choice from now on; resolves once the first route is set. */
export function startAudioOutput(context: AudioContext): Promise<void> {
  ctx = context as SinkContext;
  navigator.mediaDevices.addEventListener("devicechange", () => {
    void enqueue(refresh).catch(() => {});
  });
  return enqueue(refresh).catch(() => {});
}

export function chooseAudioOutput(id: string) {
  enqueue(async () => {
    await route(id);
    useAudioOutputStore.setState({ chosenId: id });
  }).catch(() => toast.error(i18n.t("connect.unreachable")));
}
