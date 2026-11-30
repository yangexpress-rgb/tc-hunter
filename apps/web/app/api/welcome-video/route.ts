import { randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, stat, unlink } from "node:fs/promises";
import { Readable } from "node:stream";
import { currentWelcomeVideo, setWelcomeVideo, WELCOME_VIDEO_MAX_BYTES, WELCOME_VIDEO_TYPES, type WelcomeVideoType } from "@tc-hunter/db";
import { errorCode, plainError } from "@tc-hunter/domain";
import { app, currentSession, log } from "@/lib/server";
import { mediaDir, videoPath } from "@/lib/welcomeVideo";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const fail = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

/**
 * The welcome video file (Yong, 2026-11-30), for anyone signed in, including someone who still
 * has to watch it (so this doesn't go through requireSession, which would send them to /welcome).
 * Supports byte ranges: Safari and phones won't play a video without them.
 */
export async function GET(req: Request): Promise<Response> {
  const session = await currentSession();
  if (!session) return fail(401, "Sign in to see this.");
  const video = await currentWelcomeVideo(app().pool);
  if (!video) return fail(404, "There's no welcome video right now.");
  const path = videoPath(video.storedName);
  let size: number;
  try {
    size = (await stat(path)).size;
  } catch {
    return fail(404, "The welcome video's file is missing on the server.");
  }
  const headers: Record<string, string> = {
    "Content-Type": video.contentType, "Accept-Ranges": "bytes", "Cache-Control": "private, max-age=3600",
    ETag: `"${video.id}"`,
  };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (m && (m[1] || m[2])) {
    let start: number, end: number;
    if (!m[1]) { start = Math.max(0, size - Number(m[2])); end = size - 1; }   // last N bytes
    else { start = Number(m[1]); end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1; }
    if (start >= size || start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
    return new Response(body, { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": String(end - start + 1) } });
  }
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { headers: { ...headers, "Content-Length": String(size) } });
}

/**
 * Upload a new welcome video (admin only; the database checks admin again). The file is the raw
 * request body, so it can be far bigger than a form post; the name comes in X-File-Name and
 * "ask everyone" in X-Everyone. The previous video (if any) is replaced and its file deleted.
 */
export async function POST(req: Request): Promise<Response> {
  const session = await currentSession();
  if (!session) return fail(401, "Sign in again, then upload the video.");
  if (!session.isAdmin) return fail(403, "Only the person who runs TC Hunter can change the welcome video.");
  const type = (req.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase() as WelcomeVideoType;
  const ext = WELCOME_VIDEO_TYPES[type];
  if (!ext) return fail(415, "That isn't a video TC Hunter can show. Use an MP4 (best: it plays everywhere), WebM or MOV file.");
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > WELCOME_VIDEO_MAX_BYTES) return fail(413, tooBig());
  if (!req.body) return fail(400, "No video came through. Pick the file and try again.");
  let originalName = "video";
  try { originalName = decodeURIComponent(req.headers.get("x-file-name") ?? "video").replace(/[\u0000-\u001f]/g, "").trim() || "video"; } catch { /* keep "video" */ }
  const everyone = req.headers.get("x-everyone") === "1";

  const id = randomUUID();
  const storedName = `${id}.${ext}`;
  await mkdir(mediaDir(), { recursive: true });
  const final = videoPath(storedName);
  const part = `${final}.part`;
  let bytes = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      const out = createWriteStream(part, { mode: 0o600 });
      const src = Readable.fromWeb(req.body as import("node:stream/web").ReadableStream);
      src.on("data", (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > WELCOME_VIDEO_MAX_BYTES) src.destroy(new Error("TC_VIDEO_TOO_BIG"));
      });
      src.on("error", reject);
      out.on("error", reject);
      out.on("finish", resolve);
      src.pipe(out);
    });
    if (bytes === 0) throw new Error("TC_VIDEO_EMPTY");
    await rename(part, final);
  } catch (e) {
    await unlink(part).catch(() => {});
    const msg = (e as Error).message;
    if (msg === "TC_VIDEO_TOO_BIG") return fail(413, tooBig());
    if (msg === "TC_VIDEO_EMPTY") return fail(400, "That file is empty. Pick the video again.");
    log.warn("welcome_video.upload_failed", { reason: msg.slice(0, 200) });
    return fail(500, "The upload stopped before the whole video arrived. Try again.");
  }

  try {
    const { replaced } = await setWelcomeVideo(app().pool, { userAccountId: session.userAccountId, applicantId: session.applicantId },
      { id, storedName, originalName, contentType: type, sizeBytes: bytes, everyone });
    if (replaced) await unlink(videoPath(replaced.storedName)).catch(() => {});
  } catch (e) {
    await unlink(final).catch(() => {});
    return fail(500, plainError(errorCode(e)));
  }
  return Response.json({ ok: true, id, sizeBytes: bytes }, { headers: { "Cache-Control": "no-store" } });
}

function tooBig(): string {
  return `That video is over ${Math.round(WELCOME_VIDEO_MAX_BYTES / 1024 / 1024)} MB. Export a smaller copy (for example 1080p MP4) and upload that.`;
}
