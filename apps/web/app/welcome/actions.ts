"use server";
import { redirect } from "next/navigation";
import { finishWelcomeVideo } from "@tc-hunter/db";
import { app, requireSessionForSetup } from "@/lib/server";

/** "Continue to TC Hunter": only offered once the video has played to the end. */
export async function finishWelcomeAction(form: FormData): Promise<void> {
  const session = await requireSessionForSetup();
  const id = String(form.get("id") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) redirect("/welcome");
  // False when the admin swapped the video meanwhile: the page shows the new one.
  const ok = await finishWelcomeVideo(app().pool, session, id);
  redirect(ok ? "/" : "/welcome?changed=1");
}
