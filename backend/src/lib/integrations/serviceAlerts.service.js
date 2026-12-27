import { User } from "../../models/user.model.js";
import { renderEmail } from "../core/emailTemplate.js";
import { sendTransactionalEmail } from "../core/mail.service.js";
import redisClient from "../core/redis.js";

/** Emails the admins who asked for it when Deezer or Gemini stops accepting our key. */
const SENT_KEY = (name) => `service-alert-sent:${name}`;

const MESSAGES = {
  badArl: "Deezer ARL has expired. Update DEEZER_ARL in backend/.env.",
  noCredits: "Gemini has run out of credits. Top up the balance.",
  badKey: "Gemini rejects the API key. Check GEMINI_API_KEY in backend/.env.",
};

/** One email per outage: the flag stays until the service works again. Never throws. */
export const alertAdmins = async (name, reason) => {
  try {
    if (!reason) return void (await redisClient.del(SENT_KEY(name)));
    // A developer's own broken key is not an outage.
    if (process.env.NODE_ENV === "development") return;
    // NX: parallel failures of one ingest send one email.
    if (!(await redisClient.set(SENT_KEY(name), reason, { NX: true }))) return;

    const admins = await User.find({ role: "admin", serviceAlerts: true, blockedAt: null })
      .select("email")
      .lean();
    for (const { email } of admins) {
      const res = await sendTransactionalEmail({
        to: email,
        subject: `Moodify: ${name === "deezer" ? "Deezer" : "Gemini"} stopped working`,
        html: renderEmail({
          title: `${name === "deezer" ? "Deezer" : "Gemini"} stopped working`,
          text: MESSAGES[reason] ?? reason,
          note: "Album requests are off until it works again. You can turn these emails off on the admin status page.",
        }),
      });
      if (res?.error) console.error("[ServiceAlerts] Send failed:", res.error.message);
    }
  } catch (err) {
    console.error("[ServiceAlerts] Alert failed:", err?.message || err);
  }
};
