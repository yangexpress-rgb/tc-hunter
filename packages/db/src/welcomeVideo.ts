import type pg from "pg";
import { auditAsAdmin } from "./admin";
import { recordAudit } from "./audit";
import type { Session } from "./auth";
import { withAdminScope, withApplicant, withSignInScope, type AdminContext } from "./context";

/**
 * Welcome video (Yong, 2026-11-30): the admin uploads a clip in Settings › People, and a
 * person's first sign-in waits on watching it to the end before the rest of TC Hunter opens.
 * The admin can remove it or upload a newer version; a newer version can ask everyone who
 * already uses TC Hunter to watch it too. No current video means nobody waits.
 *
 * Only what the video is lives here; the file sits on the server's volume (the web app's
 * lib/welcomeVideo.ts). Admins never wait on it: they're the ones who put it there.
 */

export const WELCOME_VIDEO_TYPES = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
} as const;
export type WelcomeVideoType = keyof typeof WELCOME_VIDEO_TYPES;
/** Largest video the app takes (Railway volumes are a few GB, and it's watched on phones too). */
export const WELCOME_VIDEO_MAX_BYTES = 500 * 1024 * 1024;

export interface WelcomeVideo {
  id: string;
  storedName: string;
  originalName: string;
  contentType: WelcomeVideoType;
  sizeBytes: number;
  everyone: boolean;
  uploadedAt: Date;
  uploadedBy: string | null;
}

const toVideo = (r: Record<string, any>): WelcomeVideo => ({
  id: r.id, storedName: r.stored_name, originalName: r.original_name, contentType: r.content_type,
  sizeBytes: Number(r.size_bytes), everyone: r.everyone, uploadedAt: r.uploaded_at, uploadedBy: r.uploaded_by_email ?? null,
});

const CURRENT = `SELECT v.*, a.email AS uploaded_by_email FROM welcome_video v LEFT JOIN user_account a ON a.id = v.uploaded_by
                  WHERE v.removed_at IS NULL`;

/** The current video, or null. Anyone signed in may read it (it holds no one's data). */
export async function currentWelcomeVideo(pool: pg.Pool): Promise<WelcomeVideo | null> {
  return withSignInScope(pool, async (c) => {
    const r = await c.query("SELECT * FROM welcome_video WHERE removed_at IS NULL");
    return r.rows[0] ? toVideo(r.rows[0]) : null;
  });
}

/** For the admin's card: the current video with who uploaded it. */
export async function welcomeVideoForAdmin(pool: pg.Pool, who: AdminContext): Promise<WelcomeVideo | null> {
  return withAdminScope(pool, who, async (c) => {
    const r = await c.query(CURRENT);
    return r.rows[0] ? toVideo(r.rows[0]) : null;
  });
}

/**
 * Makes a newly stored file the current video. The one before (if any) is marked removed in the
 * same step, and returned so the caller can delete its file. With `everyone`, every account that
 * isn't an admin is asked to watch this one too, at their next page.
 */
export async function setWelcomeVideo(
  pool: pg.Pool, who: AdminContext,
  v: { id: string; storedName: string; originalName: string; contentType: WelcomeVideoType; sizeBytes: number; everyone: boolean },
): Promise<{ replaced: WelcomeVideo | null }> {
  return withAdminScope(pool, who, async (c) => {
    const old = await c.query("UPDATE welcome_video SET removed_at = now() WHERE removed_at IS NULL RETURNING *");
    for (const o of old.rows) await auditAsAdmin(c, who, "welcome_video.removed", "welcome_video", o.id, { video_ref: o.id });
    await c.query(
      `INSERT INTO welcome_video (id, stored_name, original_name, content_type, size_bytes, everyone, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [v.id, v.storedName, v.originalName.slice(0, 255) || "video", v.contentType, v.sizeBytes, v.everyone, who.userAccountId]);
    if (v.everyone) await c.query("UPDATE user_account SET welcome_video_due = true WHERE NOT is_admin AND NOT welcome_video_due");
    await auditAsAdmin(c, who, "welcome_video.uploaded", "welcome_video", v.id, { video_ref: v.id, everyone: v.everyone });
    return { replaced: old.rows[0] ? toVideo(old.rows[0]) : null };
  });
}

/** Removes the current video: nobody waits on it any more. Returns it (to delete its file), or null. */
export async function removeWelcomeVideo(pool: pg.Pool, who: AdminContext): Promise<WelcomeVideo | null> {
  return withAdminScope(pool, who, async (c) => {
    const r = await c.query("UPDATE welcome_video SET removed_at = now() WHERE removed_at IS NULL RETURNING *");
    if (!r.rows[0]) return null;
    await auditAsAdmin(c, who, "welcome_video.removed", "welcome_video", r.rows[0].id, { video_ref: r.rows[0].id });
    return toVideo(r.rows[0]);
  });
}

/**
 * This person finished the video (watched it to the end). Only counts for the current video:
 * if the admin swapped it meanwhile, they watch the new one.
 */
export async function finishWelcomeVideo(pool: pg.Pool, session: Session, videoId: string): Promise<boolean> {
  return withApplicant(pool, { userAccountId: session.userAccountId, applicantId: session.applicantId, actor: "applicant" }, async (c) => {
    const cur = await c.query("SELECT 1 FROM welcome_video WHERE id = $1 AND removed_at IS NULL", [videoId]);
    if (!cur.rowCount) return false;
    await c.query("UPDATE user_account SET welcome_video_due = false, welcome_video_done_at = now() WHERE id = app_user_account_id()");
    await recordAudit(c, "welcome_video.watched", { objectType: "welcome_video", objectId: videoId, payload: { video_ref: videoId } });
    return true;
  });
}
