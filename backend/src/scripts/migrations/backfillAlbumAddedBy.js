#!/usr/bin/env node
/**
 * Set Album.addedBy on albums saved before the field existed. Albums that have the field,
 * even as null (their account was deleted), are left alone, so it can run again.
 *
 * Run:
 *   cd backend && npm run migrate:album-added-by -- --email=<account> --dry-run
 *   cd backend && npm run migrate:album-added-by -- --email=<account>
 */
import "dotenv/config";
import mongoose from "mongoose";
import { Album } from "../../models/album.model.js";
import { User } from "../../models/user.model.js";

const TAG = "[migrate:album-added-by]";
const dryRun = process.argv.includes("--dry-run");
const email = process.argv
  .find((arg) => arg.startsWith("--email="))
  ?.slice("--email=".length)
  .toLowerCase();

async function main() {
  const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
  if (!mongoUri) throw new Error("MONGO_URI or MONGODB_URI is required");
  if (!email) throw new Error("--email=<account> is required");

  await mongoose.connect(mongoUri);
  const user = await User.findOne({ email }).select("_id").lean();
  if (!user) throw new Error(`No user with email ${email}`);

  const filter = { addedBy: { $exists: false } };
  const count = await Album.countDocuments(filter).setOptions({
    includeQueued: true,
  });
  console.log(`${TAG} ${count} album(s) without addedBy`);
  if (dryRun) return;

  // updatedAt stays: the sitemap uses it as the date of the last change.
  const { modifiedCount } = await Album.updateMany(
    filter,
    { $set: { addedBy: user._id } },
    { timestamps: false },
  );
  console.log(`${TAG} updated ${modifiedCount}`);
}

main()
  .catch((err) => {
    console.error(`${TAG} Failed:`, err);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
