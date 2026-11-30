"use client";

import { useRef, useState } from "react";

const clock = (s: number) => {
  if (!Number.isFinite(s)) return "0:00";
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
};

/**
 * Plays the welcome video. Skipping ahead past what has been watched jumps back; going back
 * to re-watch is fine. "Continue" turns on only when it has played to the end.
 */
export function WelcomePlayer({ videoId, finish }: { videoId: string; finish: (form: FormData) => Promise<void> }) {
  const ref = useRef<HTMLVideoElement>(null);
  const furthest = useRef(0);
  const [watched, setWatched] = useState(0);
  const [length, setLength] = useState(0);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const onTime = () => {
    const v = ref.current;
    if (!v || v.seeking) return;
    // Only count time that actually played (no more than a moment past the furthest point).
    if (v.currentTime <= furthest.current + 1.5) furthest.current = Math.max(furthest.current, v.currentTime);
    setWatched(furthest.current);
  };
  const onSeeking = () => {
    const v = ref.current;
    if (!v || done) return;
    if (v.currentTime > furthest.current + 1.5) v.currentTime = furthest.current;
  };
  const onEnded = () => {
    const v = ref.current;
    if (v && (done || furthest.current >= (v.duration || 0) - 2)) {
      setDone(true);
      setWatched(v.duration || furthest.current);
    }
  };

  return (
    <div className="welcome-player">
      <video
        ref={ref}
        src={`/api/welcome-video?v=${videoId}`}
        controls
        playsInline
        preload="metadata"
        controlsList="nodownload noplaybackrate"
        disablePictureInPicture
        onLoadedMetadata={(e) => setLength(e.currentTarget.duration)}
        onTimeUpdate={onTime}
        onSeeking={onSeeking}
        onEnded={onEnded}
        onError={() => setError("The video didn't load. Check your connection and reload this page. If it keeps happening, tell the person who runs TC Hunter.")}
        style={{ width: "100%", maxHeight: "70vh", background: "#000", borderRadius: 8 }}
      />
      {error ? <p className="error">{error}</p> : null}
      <p className="muted small" aria-live="polite">
        {done ? "Finished. Thank you for watching." : length ? `Watched ${clock(watched)} of ${clock(length)}` : "Loading the video…"}
      </p>
      <form action={async (f) => { setSending(true); await finish(f); }}>
        <input type="hidden" name="id" value={videoId} />
        <button type="submit" disabled={!done || sending}>{sending ? "Opening TC Hunter…" : "Continue to TC Hunter"}</button>
        {!done ? <span className="muted small" style={{ marginLeft: 12 }}>Available when the video has played to the end.</span> : null}
      </form>
    </div>
  );
}
