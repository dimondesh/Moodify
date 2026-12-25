import {
  disconnectDiscord,
  finishDiscordConnect,
  getDiscordStatus,
  startDiscordConnect,
} from "../lib/activity/discordPresence.service.js";
import { isDiscordConfigured } from "../lib/integrations/discord.service.js";

export const getStatus = async (req, res, next) => {
  try {
    res.json(await getDiscordStatus(req.user.id));
  } catch (error) {
    next(error);
  }
};

export const startConnect = async (req, res, next) => {
  try {
    if (!isDiscordConfigured()) {
      return res.status(503).json({ message: "Discord is not configured" });
    }
    const url = await startDiscordConnect(req.user.id, {
      app: req.body?.app === true,
    });
    res.json({ url });
  } catch (error) {
    next(error);
  }
};

export const finishConnect = async (req, res, next) => {
  try {
    const { code, state } = req.body ?? {};
    if (typeof code !== "string" || typeof state !== "string") {
      return res.status(400).json({ message: "code and state are required" });
    }
    if (!(await finishDiscordConnect(req.user.id, { code, state }))) {
      return res.status(400).json({ message: "The link has expired" });
    }
    res.json(await getDiscordStatus(req.user.id));
  } catch (error) {
    next(error);
  }
};

export const disconnect = async (req, res, next) => {
  try {
    await disconnectDiscord(req.user.id);
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};
