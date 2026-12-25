import mongoose from "mongoose";

/** A user's connected Discord account. Tokens are stored encrypted. */
const discordLinkSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      unique: true,
    },
    username: { type: String, default: null },
    accessToken: { type: String, required: true },
    refreshToken: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    /** The status shown now: lets a restarted server remove it. */
    sessionToken: { type: String, default: null },
  },
  { timestamps: true },
);

export const DiscordLink = mongoose.model("DiscordLink", discordLinkSchema);
