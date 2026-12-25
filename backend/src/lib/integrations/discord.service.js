/**
 * Discord OAuth2 and headless sessions: a "Listening to" status set from the
 * server, with no Discord client involved. The headless-sessions endpoint is
 * not in Discord's official docs (https://docs.discord.food/resources/presence).
 */
const API = "https://discord.com/api/v10";
const SCOPE = "openid sdk.social_layer_presence";
const TIMEOUT_MS = 10_000;

export class DiscordError extends Error {
  constructor(op, status, { code, retryAfterMs } = {}) {
    super(`Discord ${op}: ${status}${code ? ` ${code}` : ""}`);
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

const clientId = () => process.env.DISCORD_CLIENT_ID?.trim();
const clientSecret = () => process.env.DISCORD_CLIENT_SECRET?.trim();

export const isDiscordConfigured = () => Boolean(clientId() && clientSecret());

/** A page of the web app; it has to be listed in the Discord application. */
const redirectUri = () =>
  `${process.env.CLIENT_ORIGIN_URL.replace(/\/+$/, "")}/discord/callback`;

async function request(op, path, { token, form, json, method = "POST" } = {}) {
  const headers = {};
  let body;
  if (token) headers.Authorization = `Bearer ${token}`;
  if (form) {
    const basic = Buffer.from(`${clientId()}:${clientSecret()}`);
    headers.Authorization = `Basic ${basic.toString("base64")}`;
    body = new URLSearchParams(form);
  } else if (json) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(json);
  }
  const res = await fetch(`${API}${path}`, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const retryAfter = Number(
      data?.retry_after ?? res.headers.get("retry-after"),
    );
    throw new DiscordError(op, res.status, {
      code: typeof data?.error === "string" ? data.error : data?.code,
      retryAfterMs: retryAfter > 0 ? retryAfter * 1000 : undefined,
    });
  }
  return data;
}

export const getAuthorizeUrl = (state) =>
  `https://discord.com/oauth2/authorize?${new URLSearchParams({
    response_type: "code",
    client_id: clientId(),
    scope: SCOPE,
    redirect_uri: redirectUri(),
    state,
  })}`;

const toTokens = (data) => ({
  accessToken: data.access_token,
  refreshToken: data.refresh_token,
  expiresAt: new Date(Date.now() + data.expires_in * 1000),
});

export const exchangeCode = async (code) =>
  toTokens(
    await request("code exchange", "/oauth2/token", {
      form: {
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri(),
      },
    }),
  );

export const refreshTokens = async (refreshToken) =>
  toTokens(
    await request("token refresh", "/oauth2/token", {
      form: { grant_type: "refresh_token", refresh_token: refreshToken },
    }),
  );

export const revokeToken = (refreshToken) =>
  request("token revoke", "/oauth2/token/revoke", {
    form: { token: refreshToken, token_type_hint: "refresh_token" },
  });

export const getDiscordUser = (token) =>
  request("user", "/users/@me", { token, method: "GET" });

/** Creates the status, or updates the one behind `sessionToken`. */
export const putHeadlessSession = async (token, sessionToken, activity) => {
  const data = await request("status update", "/users/@me/headless-sessions", {
    token,
    json: {
      activities: [
        { ...activity, application_id: clientId(), platform: "desktop" },
      ],
      ...(sessionToken ? { token: sessionToken } : {}),
    },
  });
  return data?.token ?? sessionToken;
};

export const deleteHeadlessSession = (token, sessionToken) =>
  request("status removal", "/users/@me/headless-sessions/delete", {
    token,
    json: { token: sessionToken },
  });
