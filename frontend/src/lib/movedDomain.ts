/**
 * The player moved from moodify-music.com to open.moodify-music.com, and a
 * browser keeps the sign-in and the settings per domain. On the first visit
 * here a hidden page of the old domain (landing/public/handoff.html) sends them
 * over. Downloads stay behind: they have to be made again.
 */
const PLAYER_HOST = "open.moodify-music.com";
const OLD_ORIGIN = "https://moodify-music.com";
const DONE_KEY = "moodify-handoff-done";
/**
 * Enough for the old domain's service worker to update first: until then it
 * answers with the player's own page, which sends nothing.
 */
const TIMEOUT_MS = 4000;

function askOldDomain(): Promise<Record<string, string>> {
  return new Promise((resolve) => {
    const frame = document.createElement("iframe");
    const finish = (entries: Record<string, string>) => {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      frame.remove();
      resolve(entries);
    };
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== OLD_ORIGIN || event.data?.type !== "moodify-handoff") return;
      finish(event.data.entries ?? {});
    };
    const timer = setTimeout(() => finish({}), TIMEOUT_MS);
    window.addEventListener("message", onMessage);
    frame.hidden = true;
    frame.src = `${OLD_ORIGIN}/handoff.html`;
    document.body.append(frame);
  });
}

/** Has to end before the stores load: they read localStorage as they are created. */
export async function takeOverOldDomain(): Promise<void> {
  try {
    if (window.location.hostname !== PLAYER_HOST) return;
    if (localStorage.getItem(DONE_KEY) || !navigator.onLine) return;
    if (!localStorage.getItem("moodify-auth-storage")) {
      const entries = await askOldDomain();
      for (const [key, value] of Object.entries(entries)) localStorage.setItem(key, value);
    }
    localStorage.setItem(DONE_KEY, "1");
  } catch {
    // Without it they sign in again.
  }
}
