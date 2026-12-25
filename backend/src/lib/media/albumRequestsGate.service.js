import { AppSetting } from "../../models/appSetting.model.js";
import { checkGemini } from "../integrations/ai.service.js";
import { checkDeezer } from "../integrations/deemixDownload.service.js";
import { getServiceHealth } from "../integrations/serviceHealth.service.js";

/**
 * Users can request albums while the admin's switch is on and both services work: without Deezer
 * nothing downloads, without Gemini albums end up with no genres and moods.
 */
const SETTING_ID = "albumRequestsEnabled";
const CHECK_EVERY_MS = 15 * 60 * 1000;

/** `enabled` is the admin's switch, `open` is what users get. */
export const getAlbumRequestsGate = async () => {
  const [setting, services] = await Promise.all([
    AppSetting.findById(SETTING_ID).lean(),
    getServiceHealth(),
  ]);
  const enabled = setting?.value !== false;
  return {
    enabled,
    services,
    open: enabled && Object.values(services).every((s) => s.ok),
  };
};

export const setAlbumRequestsEnabled = (enabled) =>
  AppSetting.updateOne(
    { _id: SETTING_ID },
    { $set: { value: enabled } },
    { upsert: true },
  );

/** Both report to serviceHealth and never throw. */
export const checkIngestServices = () => Promise.all([checkDeezer(), checkGemini()]);

/** Notices a dead key before a user does, and opens requests again once it is replaced. */
export const startIngestServicesMonitor = () => {
  void checkIngestServices();
  setInterval(() => void checkIngestServices(), CHECK_EVERY_MS).unref();
};
