-- Welcome video (Yong, 2026-11-30): "a place in the app for a video clip, so when a user
-- signs in the first time, it's required to watch the video before using it." The admin
-- uploads it in Settings › People, and can remove it or upload a newer version later.
--
-- The file itself lives on the server's volume (TC_MEDIA_DIR); this table keeps what it is.
-- At most one video is current (removed_at IS NULL). With no current video, nobody waits.
CREATE TABLE welcome_video (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Name on disk, made by the app (never the uploaded name), e.g. 6f1c...e2.mp4.
  stored_name    text NOT NULL UNIQUE CHECK (stored_name ~ '^[0-9a-f-]{36}\.(mp4|webm|mov)$'),
  original_name  text NOT NULL CHECK (length(original_name) BETWEEN 1 AND 255),
  content_type   text NOT NULL CHECK (content_type IN ('video/mp4', 'video/webm', 'video/quicktime')),
  size_bytes     bigint NOT NULL CHECK (size_bytes > 0),
  -- Uploaded with "Ask everyone who already uses TC Hunter to watch this one too".
  everyone       boolean NOT NULL DEFAULT false,
  uploaded_by    uuid REFERENCES user_account(id) ON DELETE SET NULL,
  uploaded_at    timestamptz NOT NULL DEFAULT now(),
  removed_at     timestamptz
);
CREATE UNIQUE INDEX welcome_video_one_current ON welcome_video ((true)) WHERE removed_at IS NULL;

-- Per account: still owes the welcome video, and when they last finished one.
-- New accounts owe it (their first sign-in). Accounts that already exist today have
-- been using TC Hunter, so they don't, unless the admin later asks everyone.
ALTER TABLE user_account
  ADD COLUMN welcome_video_due     boolean NOT NULL DEFAULT true,
  ADD COLUMN welcome_video_done_at timestamptz;
UPDATE user_account SET welcome_video_due = false;

GRANT SELECT, INSERT, UPDATE ON welcome_video TO tc_app;
ALTER TABLE welcome_video ENABLE ROW LEVEL SECURITY;
-- Anyone signed in (and sign-in itself) may see which video is current: it holds no one's data.
CREATE POLICY welcome_video_read ON welcome_video FOR SELECT TO tc_app USING (true);
-- Only an admin, in the admin scope, adds or removes one.
CREATE POLICY admin_welcome_video ON welcome_video TO tc_app USING (app_is_admin()) WITH CHECK (app_is_admin());

-- The People list shows who has watched it. The return type changes, so drop and make again.
DROP FUNCTION admin_people();
CREATE FUNCTION admin_people() RETURNS TABLE (
  user_account_id uuid, email text, preferred_name text, joined_at timestamptz,
  mfa_enabled boolean, has_passkey boolean, is_admin boolean, disabled_at timestamptz,
  welcome_video_due boolean, welcome_video_done_at timestamptz
) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT a.id, a.email, p.preferred_name, a.created_at, a.mfa_enabled,
         EXISTS (SELECT 1 FROM passkey_credential k WHERE k.user_account_id = a.id), a.is_admin, a.disabled_at,
         a.welcome_video_due, a.welcome_video_done_at
    FROM user_account a LEFT JOIN applicant p ON p.user_account_id = a.id
   WHERE app_is_admin()
   ORDER BY a.created_at, a.id
$$;
REVOKE EXECUTE ON FUNCTION admin_people() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_people() TO tc_app;
