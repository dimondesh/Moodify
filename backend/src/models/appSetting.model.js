import mongoose from "mongoose";

/** A switch the admin flips while the app runs; `_id` is its name. */
const appSettingSchema = new mongoose.Schema(
  {
    _id: { type: String },
    value: { type: mongoose.Schema.Types.Mixed },
  },
  { timestamps: true },
);

export const AppSetting = mongoose.model("AppSetting", appSettingSchema);
