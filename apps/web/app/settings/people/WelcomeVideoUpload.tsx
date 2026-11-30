"use client";

import { useRef, useState } from "react";

const MB = 1024 * 1024;

/**
 * Upload a welcome video with a live progress bar (Yong likes visible status). The file goes
 * straight to /api/welcome-video as the request body, so a big video isn't held up by form limits.
 */
export function WelcomeVideoUpload({ hasVideo, maxBytes }: { hasVideo: boolean; maxBytes: number }) {
  const file = useRef<HTMLInputElement>(null);
  const [everyone, setEveryone] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const upload = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setDone(false);
    const f = file.current?.files?.[0];
    if (!f) { setError("Pick a video file first."); return; }
    if (f.size > maxBytes) { setError(`That video is ${Math.round(f.size / MB)} MB; the most TC Hunter takes is ${Math.round(maxBytes / MB)} MB. Export a smaller copy (for example 1080p MP4) and upload that.`); return; }
    const type = f.type || (/\.mov$/i.test(f.name) ? "video/quicktime" : /\.webm$/i.test(f.name) ? "video/webm" : /\.mp4$/i.test(f.name) ? "video/mp4" : "");
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/welcome-video");
    xhr.setRequestHeader("Content-Type", type || "application/octet-stream");
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(f.name));
    xhr.setRequestHeader("X-Everyone", everyone ? "1" : "0");
    xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) setProgress(ev.loaded / ev.total); };
    xhr.onload = () => {
      let body: { error?: string } = {};
      try { body = JSON.parse(xhr.responseText); } catch { /* not JSON */ }
      if (xhr.status >= 200 && xhr.status < 300) {
        setProgress(1);
        setDone(true);
        window.location.assign("/settings/people?saved=1#welcome-video");
      } else {
        setProgress(null);
        setError(body.error ?? `The upload didn't go through (error ${xhr.status}). Try again.`);
      }
    };
    xhr.onerror = () => { setProgress(null); setError("The upload stopped (the connection dropped). Try again."); };
    setProgress(0);
    xhr.send(f);
  };

  const busy = progress !== null && !done && !error;
  return (
    <form onSubmit={upload} className="welcome-upload">
      <label>
        {hasVideo ? "Upload a newer version" : "Upload the video"}
        <input ref={file} type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov" disabled={busy} />
      </label>
      <label className="check">
        <input type="checkbox" checked={everyone} onChange={(e) => setEveryone(e.target.checked)} disabled={busy} />
        {" "}Also ask everyone who already uses TC Hunter to watch this one
      </label>
      <p className="muted small">
        MP4 plays on every browser and phone; WebM and MOV work too. Up to {Math.round(maxBytes / MB)} MB.
        {hasVideo ? " The current video is replaced and its file deleted." : null}
      </p>
      <button type="submit" disabled={busy}>{busy ? "Uploading…" : "Upload"}</button>
      {progress !== null && !error ? (
        <div role="status" aria-live="polite" style={{ marginTop: 10 }}>
          <progress max={1} value={progress} style={{ width: "100%" }} />
          <span className="muted small">{done ? "Uploaded. Refreshing…" : progress >= 1 ? "Saving on the server…" : `Uploading… ${Math.round(progress * 100)}%`}</span>
        </div>
      ) : null}
      {error ? <p className="error" role="alert">{error}</p> : null}
    </form>
  );
}
