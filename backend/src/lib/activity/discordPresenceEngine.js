/**
 * Keeps each connected user's Discord status equal to what they play.
 * `setPlayback` only records what should be shown; calls to Discord are
 * spaced out per user, so quick skips send just the last song.
 *
 * In memory: the API runs as a single process, like the socket code.
 * Selfcheck: cd backend && node src/lib/activity/discordPresence.selfcheck.js
 */
const DEFAULTS = {
  /** Between two songs the player is paused for a moment. */
  settleMs: 1_000,
  /** Discord allows about 5 updates in 20 seconds. */
  minIntervalMs: 5_000,
  /** Discord removes a session after 20 minutes without an update. */
  keepAliveMs: 10 * 60_000,
  /** Doubles with every failure in a row, up to maxErrorDelayMs. */
  errorDelayMs: 30_000,
  maxErrorDelayMs: 30 * 60_000,
  /** Position differences below this are not worth an update. */
  toleranceMs: 2_000,
};

const text = (value) => String(value ?? "").slice(0, 128);

/**
 * Discord's activity for a song. `webUrl`: the web app, for the links.
 * @param {{ position: number, rate: number, at: number }} playback
 */
export function buildActivity(song, { position, rate, at }, webUrl) {
  const start = Math.round(at - (position / rate) * 1000);
  // Discord wants public links.
  const link = (path) =>
    webUrl?.startsWith("https://") ? `${webUrl.replace(/\/+$/, "")}${path}` : null;
  const songUrl = link(`/track/${song.id}`);
  const artistUrl = song.artistId && link(`/artists/${song.artistId}`);
  return {
    type: 2, // Listening
    name: "Moodify",
    status_display_type: 2, // the song title in the member list
    details: text(song.title),
    ...(songUrl ? { details_url: songUrl } : {}),
    ...(song.artists ? { state: text(song.artists) } : {}),
    ...(artistUrl ? { state_url: artistUrl } : {}),
    timestamps: {
      start,
      end: Math.round(start + (song.duration / rate) * 1000),
    },
    ...(song.coverUrl
      ? {
          assets: {
            large_image: song.coverUrl,
            ...(song.album ? { large_text: text(song.album) } : {}),
          },
        }
      : {}),
  };
}

const isSame = (a, b, toleranceMs) => {
  if (!a || !b) return a === b;
  const { timestamps: ta, ...restA } = a;
  const { timestamps: tb, ...restB } = b;
  return (
    JSON.stringify(restA) === JSON.stringify(restB) &&
    Math.abs(ta.start - tb.start) <= toleranceMs &&
    Math.abs(ta.end - tb.end) <= toleranceMs
  );
};

/**
 * @param {object} deps
 * @param {(userId: string, playback: object) => Promise<object|null>} deps.describe
 *   the activity for a playback, null when it must stay hidden
 * @param {(userId: string, sessionToken: string|null, activity: object) => Promise<string>} deps.put
 * @param {(userId: string, sessionToken: string) => Promise<void>} deps.remove
 * @param {(userId: string, sessionToken: string|null) => Promise<void>} deps.saveSession
 */
export function createDiscordPresence({
  describe,
  put,
  remove,
  saveSession,
  now = Date.now,
  ...options
}) {
  const config = { ...DEFAULTS, ...options };
  /** userId -> what plays, for everybody: they may connect Discord mid-song */
  const playbacks = new Map();
  /** userId -> state of the connected account */
  const links = new Map();

  const schedule = (userId, link, delay) => {
    const wait = Math.max(delay, link.nextCallAt - now());
    clearTimeout(link.timer);
    link.timer = setTimeout(() => void sync(userId, link), wait);
    link.timer.unref?.();
  };

  const setSession = async (userId, link, sessionToken) => {
    if (link.sessionToken === sessionToken) return;
    link.sessionToken = sessionToken;
    await saveSession(userId, sessionToken);
  };

  const apply = async (userId, link) => {
    const playback = playbacks.get(userId);
    const wanted = playback ? await describe(userId, playback) : null;
    if (links.get(userId) !== link) return;

    if (!wanted) {
      link.shown = null;
      if (!link.sessionToken) return;
      link.nextCallAt = now() + config.minIntervalMs;
      try {
        await remove(userId, link.sessionToken);
      } catch (error) {
        // Already gone.
        if (error.status !== 400 && error.status !== 404) throw error;
      }
      await setSession(userId, link, null);
      return;
    }

    const fresh = now() - link.shownAt < config.keepAliveMs;
    if (!fresh || !isSame(link.shown, wanted, config.toleranceMs)) {
      link.nextCallAt = now() + config.minIntervalMs;
      try {
        const token = await put(userId, link.sessionToken, wanted);
        link.shown = wanted;
        link.shownAt = now();
        await setSession(userId, link, token);
      } catch (error) {
        if (error.status !== 400 && error.status !== 404) throw error;
        if (link.sessionToken) {
          // The session has expired: start a new one.
          await setSession(userId, link, null);
          link.dirty = true;
          return;
        }
        // Discord does not accept this activity; the next song may be fine.
        console.warn("[Discord] Status rejected:", error.message);
        link.shown = wanted;
        link.shownAt = now();
      }
    }
    schedule(userId, link, link.shownAt + config.keepAliveMs - now());
  };

  const sync = async (userId, link) => {
    if (link.running) {
      link.dirty = true;
      return;
    }
    link.running = true;
    link.dirty = false;
    link.job = apply(userId, link)
      .then(() => {
        link.failures = 0;
      })
      .catch((error) => {
      console.warn("[Discord] Status update failed:", error.message);
      link.nextCallAt =
        now() +
        (error.retryAfterMs ??
          Math.min(
            config.errorDelayMs * 2 ** link.failures,
            config.maxErrorDelayMs,
          ));
      link.failures += 1;
      link.dirty = true;
    });
    await link.job;
    link.running = false;
    if (link.dirty && links.get(userId) === link) {
      schedule(userId, link, config.settleMs);
    }
  };

  const refresh = (userId) => {
    const link = links.get(userId);
    if (!link) return;
    if (link.running) link.dirty = true;
    else schedule(userId, link, config.settleMs);
  };

  return {
    /** `playback`: { songId, position, rate, at }, or null when nothing plays. */
    setPlayback(userId, playback) {
      if (playback) playbacks.set(userId, playback);
      else if (!playbacks.delete(userId)) return;
      refresh(userId);
    },

    /** Something else changed: anonymous mode. */
    refresh,

    link(userId, sessionToken = null, delayMs = config.settleMs) {
      clearTimeout(links.get(userId)?.timer);
      const link = {
        sessionToken,
        shown: null,
        shownAt: 0,
        nextCallAt: 0,
        failures: 0,
        timer: null,
        running: false,
        dirty: false,
        job: null,
      };
      links.set(userId, link);
      schedule(userId, link, delayMs);
    },

    /** Stops updates; returns the session left to remove, if any. */
    async unlink(userId) {
      const link = links.get(userId);
      if (!link) return null;
      links.delete(userId);
      clearTimeout(link.timer);
      await link.job;
      clearTimeout(link.timer);
      return link.sessionToken;
    },
  };
}
