import { http } from "./platform";

export interface DiscordStatus {
  /** False when the server has no Discord application set up. */
  available: boolean;
  connected: boolean;
  username: string | null;
}

export async function fetchDiscordStatus(): Promise<DiscordStatus> {
  const res = await http().get("/discord");
  return res.data;
}

/**
 * Discord's consent page. It returns to the web app's /discord/callback, which
 * opens the mobile app when `app` is set.
 */
export async function startDiscordConnect(app = false): Promise<string> {
  const res = await http().post("/discord/connect", { app });
  return res.data.url;
}

export async function finishDiscordConnect(
  code: string,
  state: string,
): Promise<DiscordStatus> {
  const res = await http().post("/discord/callback", { code, state });
  return res.data;
}

export async function disconnectDiscord(): Promise<void> {
  await http().delete("/discord");
}
