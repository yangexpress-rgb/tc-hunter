import { redirect } from "next/navigation";
import { mustSetUpMfa } from "@tc-hunter/db";
import { t } from "@tc-hunter/domain";
import { TopBar } from "@/components/TopBar";
import { app, requireSessionForSetup, welcomeVideoOwed } from "@/lib/server";
import { signOutAction } from "../settings/actions";
import { finishWelcomeAction } from "./actions";
import { WelcomePlayer } from "./WelcomePlayer";

export const dynamic = "force-dynamic";

/**
 * Welcome video (Yong, 2026-11-30): someone's first sign-in lands here, and the rest of TC Hunter
 * opens only after the video has played to the end. Two-step setup (when required) comes first.
 */
export default async function WelcomePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await requireSessionForSetup();
  if (mustSetUpMfa(session, app().cfg)) redirect("/setup-two-step");
  if (!welcomeVideoOwed(session)) redirect("/");
  const changed = (await searchParams).changed === "1";
  const name = session.preferredName?.trim();
  return (
    <>
      <TopBar signedIn={false} />
      <div className="card welcome-video">
        <h1>{name ? `Welcome to TC Hunter, ${name}` : "Welcome to TC Hunter"}</h1>
        <p>Please watch this short video before you start. TC Hunter opens as soon as it has played to the end.</p>
        {changed ? <p className="error">The welcome video was just replaced with a newer one. Please watch this one.</p> : null}
        <WelcomePlayer videoId={session.welcomeVideo!.id} finish={finishWelcomeAction} />
        <form action={signOutAction} style={{ marginTop: 24 }}>
          <button type="submit" className="secondary small">{t("signout.cta")}</button>
        </form>
      </div>
    </>
  );
}
