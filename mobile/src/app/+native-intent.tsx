/** Links that open the app. */
export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  // The return from Discord's consent page: DiscordRow waits for it, no screen to open.
  return /^(moodify:\/\/|\/)?discord(\?|$)/.test(path) ? null : path;
}
