/**
 * Online / offline, like the web's useOfflineStore: the interface (NetInfo)
 * says "there is a network", a probe of the API and the CDN says whether
 * anything answers. While unreachable, re-probe until it does.
 */
import NetInfo from '@react-native-community/netinfo';
import { AppState } from 'react-native';
import { create } from 'zustand';
import { API_URL, CDN_HOSTNAME } from '@/lib/config';

const PROBE_TIMEOUT_MS = 5000;
const CONFIRM_DELAY_MS = 2000;
const RECOVERY_MS = 10_000;
const FAILURE_THROTTLE_MS = 4000;

interface NetworkState {
  isOffline: boolean;
  /** Cellular or a metered hotspot. */
  isExpensive: boolean;
}

export const useNetworkStore = create<NetworkState>()(() => ({ isOffline: false, isExpensive: false }));

export const isOffline = () => useNetworkStore.getState().isOffline;

let connected = true;
/** Dev autotest: behave as if there were no network. */
let forced = false;

export function forceOffline(value: boolean) {
  forced = value;
  if (value) useNetworkStore.setState({ isOffline: true });
  else void check();
}

const origins = () => [new URL(API_URL).origin, `https://${CDN_HOSTNAME}`];

async function answers(origin: string): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROBE_TIMEOUT_MS);
  try {
    // Any HTTP status means reachable.
    await fetch(`${origin}/?_probe=${Date.now()}`, { method: 'HEAD', signal: controller.signal });
    return true;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

const probe = async () => (await Promise.all(origins().map(answers))).every(Boolean);

let recovery: ReturnType<typeof setInterval> | null = null;

function apply(offline: boolean) {
  if (forced) return;
  if (offline && connected && !recovery) recovery = setInterval(() => void check(), RECOVERY_MS);
  if ((!offline || !connected) && recovery) {
    clearInterval(recovery);
    recovery = null;
  }
  if (useNetworkStore.getState().isOffline !== offline) {
    useNetworkStore.setState({ isOffline: offline });
  }
}

let checking: Promise<void> | null = null;

function check(): Promise<void> {
  checking ??= (async () => {
    if (!connected) return apply(true);
    let reachable = await probe();
    // One failed probe is not enough to flip the whole app offline.
    if (!reachable && !isOffline()) {
      await new Promise((r) => setTimeout(r, CONFIRM_DELAY_MS));
      reachable = await probe();
    }
    apply(!reachable || !connected);
  })().finally(() => {
    checking = null;
  });
  return checking;
}

let lastFailureAt = 0;

/** A request left and nothing came back: confirm with a probe. */
export function reportNetworkFailure() {
  if (isOffline() || Date.now() - lastFailureAt < FAILURE_THROTTLE_MS) return;
  lastFailureAt = Date.now();
  void check();
}

// NetInfo's own reachability check pings a Google URL: ours covers it.
NetInfo.configure({ reachabilityShouldRun: () => false });
NetInfo.addEventListener((state) => {
  connected = state.isConnected !== false;
  const details = state.details as { isConnectionExpensive?: boolean } | null;
  useNetworkStore.setState({
    isExpensive: state.type === 'cellular' || Boolean(details?.isConnectionExpensive),
  });
  if (!connected) apply(true);
  else void check();
});

AppState.addEventListener('change', (state) => {
  if (state === 'active') void check();
});
