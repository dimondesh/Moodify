import fs from "fs";
import path from "path";
import mongoose from "mongoose";
import dotenv from "dotenv";
import { fileURLToPath } from "url";
import { exec } from "child_process";
import util from "util";
import axios from "axios";
import FormData from "form-data";
import { Song } from "../../models/song.model.js";
import "../../lib/integrations/modalAuth.js";

const execPromise = util.promisify(exec);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, "../../../.env") });

const MONGO_URL = process.env.MONGODB_URI || process.env.MONGO_URI;
const EMBEDDING_SERVICE_URL =
  process.env.EMBEDDING_SERVICE_URL || "http://127.0.0.1:5006";
if (!MONGO_URL) {
  console.error("MONGODB_URI or MONGO_URI is required");
  process.exit(1);
}

// Функция для получения эмбеддинга через микросервис
async function getEmbedding(filePath) {
  const stats = fs.statSync(filePath);
  if (stats.size === 0) {
    throw new Error("Файл пустой после склейки ffmpeg!");
  }

  const fileBuffer = fs.readFileSync(filePath);

  const formData = new FormData();
  formData.append("file", fileBuffer, {
    filename: path.basename(filePath),
    contentType: "audio/mpeg",
    knownLength: stats.size,
  });

  const response = await axios.post(
    `${EMBEDDING_SERVICE_URL}/embed`,
    formData,
    {
      headers: {
        ...formData.getHeaders(),
        "Content-Length": formData.getLengthSync(),
      },
      timeout: 0,
      maxBodyLength: Infinity,
      maxContentLength: Infinity,
    },
  );

  return response.data.embedding;
}

async function downloadAudio(audioUrl, tempPath) {
  const command = `ffmpeg -y -i "${audioUrl}" -c:a libmp3lame -q:a 2 "${tempPath}"`;
  await execPromise(command);
}

async function runEmbeddingMigration() {
  try {
    await mongoose.connect(MONGO_URL);
    console.log("[embed] Connected to MongoDB");

    // Ищем треки, у которых отсутствует вектор (null, пустой массив или нет поля)
    const songs = await Song.find({
      $or: [
        { "audioFeatures.embedding": null },
        { "audioFeatures.embedding": { $exists: false } },
        { "audioFeatures.embedding": { $size: 0 } },
        { "audioFeatures.embedding": { $size: 39 } },
        { "audioFeatures.embedding": { $size: 1280 } },
      ],
    });

    console.log(`[embed] ${songs.length} tracks to process`);

    const tempDir = path.resolve(__dirname, "../../tmp");
    if (!fs.existsSync(tempDir)) {
      fs.mkdirSync(tempDir, { recursive: true });
    }

    let updatedCount = 0;

    for (const song of songs) {
      if (!song.audioUrl) {
        console.warn(`[embed] Skip ${song._id}: no audioUrl`);
        continue;
      }

      console.log(`[embed] ${song.title} (${song._id})`);
      const tempFilePath = path.join(tempDir, `embed_${song._id}.mp3`);

      try {
        console.log("[embed] Downloading audio...");
        await downloadAudio(song.audioUrl, tempFilePath);

        console.log("[embed] Sending to embedding service...");
        const embeddingVector = await getEmbedding(tempFilePath);

        if (!embeddingVector || embeddingVector.length === 0) {
          throw new Error("Микросервис вернул пустой вектор.");
        }

        song.audioFeatures.embedding = embeddingVector;
        await song.save();
        updatedCount++;

        console.log(
          `[embed] OK: vector length ${embeddingVector.length}`,
        );
      } catch (error) {
        console.error(
          `[embed] Failed ${song.title}:`,
          error.message,
        );
      } finally {
        if (fs.existsSync(tempFilePath)) {
          fs.unlinkSync(tempFilePath);
        }
      }
    }

    console.log(`[embed] Done. Updated ${updatedCount}`);
  } catch (error) {
    console.error("[embed] Fatal:", error);
  } finally {
    await mongoose.disconnect();
    process.exit(0);
  }
}

runEmbeddingMigration();
