import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { hashPassword, newWrappedDataKey } from "@tc-hunter/domain";
import {
  currentWelcomeVideo, finishWelcomeVideo, getSession, listPeople, migrate, removeWelcomeVideo, setWelcomeVideo, signIn, signUp,
  welcomeVideoForAdmin, withApplicant, type AdminContext, type Session,
} from "../src";
import { OWNER_URL, appPool, ownerQuery, testConfig } from "./helpers";

/**
 * Welcome video (Yong, 2026-11-30): a person's first sign-in waits on watching the admin's
 * video; accounts that already existed don't, unless the admin asks everyone; admins never do;
 * no video means nobody waits. Built up to 102 with two existing accounts, then 103 on top.
 */
const cfg = testConfig({ requireMfa: false });
const PASSWORD = "correct horse battery staple 42";
let pool: pg.Pool;
let yong: Session, leo: Session;
const who = (s: Session): AdminContext => ({ userAccountId: s.userAccountId, applicantId: s.applicantId });

async function oldAccount(email: string, name: string, createdAt: string) {
  const a = (await ownerQuery("INSERT INTO user_account (email, password_hash, created_at) VALUES ($1, $2, $3) RETURNING id",
    [email, await hashPassword(PASSWORD), createdAt])).rows[0].id;
  const id = (await ownerQuery("SELECT gen_random_uuid() AS id")).rows[0].id;
  await ownerQuery("INSERT INTO applicant (id, user_account_id, data_key_wrapped, preferred_name) VALUES ($1, $2, $3, $4)",
    [id, a, newWrappedDataKey(cfg.masterKey, id), name]);
}

async function signedIn(email: string): Promise<Session> {
  const r = await signIn(pool, cfg, email, PASSWORD);
  if (r.status !== "ok") throw new Error(r.status);
  const s = await getSession(pool, cfg, r.token);
  if (!s) throw new Error("no session");
  return s;
}
const again = (s: Session) => signedIn(s.email);

const video = (over: Partial<Parameters<typeof setWelcomeVideo>[2]> = {}) => {
  const id = randomUUID();
  return { id, storedName: `${id}.mp4`, originalName: "Welcome.mp4", contentType: "video/mp4" as const, sizeBytes: 1234, everyone: false, ...over };
};

beforeAll(async () => {
  const admin = new pg.Client({ connectionString: process.env.TEST_ADMIN_URL ?? "postgres://postgres:postgres@localhost:5432/postgres" });
  await admin.connect();
  await admin.query("DROP DATABASE IF EXISTS tc_hunter_test WITH (FORCE)");
  await admin.query("CREATE DATABASE tc_hunter_test");
  await admin.end();
  await migrate(OWNER_URL, { until: "102_pinpoint.sql" });
  await ownerQuery("ALTER ROLE tc_app LOGIN PASSWORD 'tc_app_test'");
  await oldAccount("yong@example.test", "Yong", "2026-11-14T16:32:00Z");
  await ownerQuery("UPDATE user_account SET is_admin = true WHERE email = 'yong@example.test'");
  await oldAccount("leo@example.test", "Leo", "2026-11-14T18:00:00Z");
  await migrate(OWNER_URL);
  pool = appPool();
  yong = await signedIn("yong@example.test");
  leo = await signedIn("leo@example.test");
});
afterAll(async () => { await pool.end(); });

describe("welcome video", () => {
  it("existing accounts don't owe it; with no video nobody waits, even someone new", async () => {
    expect(yong.welcomeVideo).toBeNull();
    expect(leo.welcomeVideo).toBeNull();
    const r = await signUp(pool, cfg, { email: "new@example.test", password: PASSWORD, preferredName: "New" });
    expect(r.ok).toBe(true);
    expect((await getSession(pool, cfg, (r as { token: string }).token))!.welcomeVideo).toBeNull();
    expect(await currentWelcomeVideo(pool)).toBeNull();
  });

  it("only an admin can set or remove it", async () => {
    await expect(setWelcomeVideo(pool, who(leo), video())).rejects.toThrow(/TC_NOT_ADMIN/);
    await expect(removeWelcomeVideo(pool, who(leo))).rejects.toThrow(/TC_NOT_ADMIN/);
    // Not by going around the app either: applicant scope can read it but not write it.
    await expect(withApplicant(pool, { ...who(leo), actor: "applicant" }, (c) =>
      c.query("INSERT INTO welcome_video (stored_name, original_name, content_type, size_bytes) VALUES ($1, 'x', 'video/mp4', 1)", [`${randomUUID()}.mp4`]),
    )).rejects.toThrow(/row-level security/);
  });

  it("once set, someone new must watch it; existing people and the admin aren't asked", async () => {
    const v = video();
    expect((await setWelcomeVideo(pool, who(yong), v)).replaced).toBeNull();
    expect((await currentWelcomeVideo(pool))?.id).toBe(v.id);
    expect((await welcomeVideoForAdmin(pool, who(yong)))?.uploadedBy).toBe("yong@example.test");
    const fresh = await again(await signedIn("new@example.test"));
    expect(fresh.welcomeVideo).toEqual({ id: v.id, storedName: v.storedName });
    expect((await again(leo)).welcomeVideo).toBeNull();
    expect((await again(yong)).welcomeVideo).toBeNull();
  });

  it("finishing it lets them in, and the People list shows when", async () => {
    const fresh = await signedIn("new@example.test");
    expect(await finishWelcomeVideo(pool, fresh, randomUUID())).toBe(false);   // not the current one
    expect(await finishWelcomeVideo(pool, fresh, fresh.welcomeVideo!.id)).toBe(true);
    expect((await signedIn("new@example.test")).welcomeVideo).toBeNull();
    const people = await listPeople(pool, who(yong));
    const p = people.find((x) => x.email === "new@example.test")!;
    expect(p.welcomeVideoDue).toBe(false);
    expect(p.welcomeVideoDoneAt).toBeInstanceOf(Date);
    const audit = await ownerQuery("SELECT action FROM audit_event WHERE action LIKE 'welcome_video.%' ORDER BY created_at");
    expect(audit.rows.map((r) => r.action)).toEqual(["welcome_video.uploaded", "welcome_video.watched"]);
  });

  it("a newer version replaces the old one; with 'ask everyone' every non-admin watches it", async () => {
    const old = await currentWelcomeVideo(pool);
    const v2 = video({ everyone: true, originalName: "Welcome v2.mp4" });
    expect((await setWelcomeVideo(pool, who(yong), v2)).replaced?.id).toBe(old!.id);
    expect((await currentWelcomeVideo(pool))?.id).toBe(v2.id);
    expect((await signedIn("leo@example.test")).welcomeVideo?.id).toBe(v2.id);
    expect((await signedIn("new@example.test")).welcomeVideo?.id).toBe(v2.id);
    expect((await signedIn("yong@example.test")).welcomeVideo).toBeNull();
    // The old one no longer counts.
    expect(await finishWelcomeVideo(pool, await signedIn("leo@example.test"), old!.id)).toBe(false);
  });

  it("removing it lets everyone in at once", async () => {
    const gone = await removeWelcomeVideo(pool, who(yong));
    expect(gone?.originalName).toBe("Welcome v2.mp4");
    expect(await currentWelcomeVideo(pool)).toBeNull();
    expect((await signedIn("leo@example.test")).welcomeVideo).toBeNull();
    expect(await removeWelcomeVideo(pool, who(yong))).toBeNull();
  });
});
