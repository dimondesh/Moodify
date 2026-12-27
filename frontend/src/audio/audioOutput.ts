/**
 * The desktop app plays through the output chosen in the system, so the volume keys
 * always change what plays. Only there: a browser names the outputs only after
 * access to the microphone.
 */
import { selectRemoteDevice } from "@moodify/shared/player/connect";
import { useConnectStore } from "@/stores/useConnectStore";
import { usePlayerStore } from "@/stores/usePlayerStore";

/** Chromium's entry for the system's output, next to the real ones. */
const DEFAULT_ID = "default";

/** The system's output; the "default" entry shares it with the device's own. */
let playedGroup: string | null = null;

async function refresh() {
  const outputs = (await navigator.mediaDevices.enumerateDevices()).filter(
    (d) => d.kind === "audiooutput",
  );
  const gone =
    playedGroup !== null && !outputs.some((d) => d.groupId === playedGroup);
  playedGroup = outputs.find((d) => d.deviceId === DEFAULT_ID)?.groupId ?? null;

  // Headphones gone: pause instead of playing out loud, as on the phone.
  if (
    gone &&
    usePlayerStore.getState().isPlaying &&
    !selectRemoteDevice(useConnectStore.getState())
  ) {
    usePlayerStore.setState({ isPlaying: false });
  }
}

/** One at a time: a device coming or going fires several events in a row. */
let queue: Promise<void> = Promise.resolve();
function enqueueRefresh() {
  queue = queue
    .then(refresh)
    .catch((e: unknown) => console.warn("[output]", e));
}

/** Pauses when the device that plays goes away. */
export function watchAudioOutput() {
  navigator.mediaDevices.addEventListener("devicechange", enqueueRefresh);
  enqueueRefresh();
}
