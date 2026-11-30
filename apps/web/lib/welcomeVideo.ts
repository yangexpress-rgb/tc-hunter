import "server-only";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";

/**
 * Where the welcome video file lives: the server's volume on Railway (TC_MEDIA_DIR, set by
 * deploy/railway/start.mjs to /data/media), or a folder beside the app elsewhere.
 * The nightly backup leaves it out on purpose: the admin keeps the original.
 */
export function mediaDir(): string {
  return resolve(process.env.TC_MEDIA_DIR || (process.env.TC_DATA_DIR ? join(process.env.TC_DATA_DIR, "media") : ".data/media"));
}

/** The file for a stored name. Stored names are made by the app (uuid.ext), so they're checked strictly. */
export function videoPath(storedName: string): string {
  if (!/^[0-9a-f-]{36}\.(mp4|webm|mov)$/.test(storedName)) throw new Error("TC_BAD_VIDEO_NAME");
  return join(mediaDir(), storedName);
}

/** Whether the video's file is really there. A missing file never locks anyone out. */
export function videoFileExists(storedName: string): boolean {
  try { return existsSync(videoPath(storedName)); } catch { return false; }
}
