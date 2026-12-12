import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  captionsUrl,
  createVideo,
  deleteVideo,
  getProgress,
  listTtsVoices,
  listVideos,
  videoFileUrl,
} from "../../api/client.js";
import { useProgressSaver } from "../../lib/progress.js";
import ResumeNotice from "../ResumeNotice.jsx";
import { formatDuration, pageRangeLabel } from "./format.js";
import VideoForm from "./VideoForm.jsx";

export const POLL_MS = 1500;
const isActive = (job) => job.status === "queued" || job.status === "running";

function JobProgress({ job, onCancel }) {
  const pct = Math.round(job.progress * 100);
  return (
    <div className="job-card" aria-live="polite">
      <div className="job-head">
        <strong>Generating video · {pageRangeLabel(job.start_page, job.end_page)}</strong>
        <button className="tool-btn" onClick={() => onCancel(job)}>Cancel</button>
      </div>
      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label="Video progress">
        <div className="progress-fill" style={{ width: `${pct}%` }} />
      </div>
      <p className="muted small">
        {job.status === "queued" ? "Waiting for another video to finish…" : `${job.stage || "Working"} · ${pct}%`}
      </p>
    </div>
  );
}

function Player({ docId, job, voiceName, resumeAt, progress }) {
  const videoRef = useRef(null);
  const [notice, setNotice] = useState(null);

  const position = (v) => ({
    video_job_id: job.id,
    video_time: Math.round(v.currentTime * 10) / 10,
    percent: v.duration ? Math.min(100, Math.round((v.currentTime / v.duration) * 1000) / 10) : 0,
  });

  return (
    <div className="player-card">
      {notice && (
        <ResumeNotice
          message={notice}
          onClose={() => setNotice(null)}
          onStartOver={() => {
            setNotice(null);
            if (videoRef.current) videoRef.current.currentTime = 0;
          }}
        />
      )}
      {/* key forces the element to reload when switching videos */}
      <video
        key={job.id}
        ref={videoRef}
        className="video"
        controls
        preload="metadata"
        src={videoFileUrl(docId, job.id)}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          // Resume unless the saved spot is at the very end.
          if (resumeAt > 1 && resumeAt < v.duration - 3) {
            v.currentTime = resumeAt;
            setNotice(`Continuing from ${formatDuration(resumeAt)}.`);
          }
        }}
        onTimeUpdate={(e) => e.currentTarget.currentTime > 0 && progress.save(position(e.currentTarget))}
        onPause={(e) => {
          progress.save(position(e.currentTarget));
          progress.flush();
        }}
      >
        <track kind="captions" label="Captions" srcLang={navigator.language || "en"} src={captionsUrl(docId, job.id)} default />
        Your browser can't play this video. Use the download link below.
      </video>
      <div className="player-meta">
        <span className="muted small">
          {pageRangeLabel(job.start_page, job.end_page)} · {formatDuration(job.duration_seconds)} · {job.slide_count} slides
          {job.figure_count ? ` · ${job.figure_count} figures` : ""} · {voiceName || "Default voice"} · {job.rate}×
        </span>
        <span className="player-links">
          <a href={videoFileUrl(docId, job.id)} download>Download MP4</a>
          <a href={captionsUrl(docId, job.id)} download>Captions (.vtt)</a>
        </span>
      </div>
      {job.warnings?.map((w) => (
        <p key={w} className="warning">{w}</p>
      ))}
    </div>
  );
}

/**
 * Watch Mode: generate a narrated slide video of the original text (on the server)
 * and play it with captions. Mount with key={document.id}.
 */
export default function WatchMode({ document, onProgress }) {
  const docId = document.id;
  const [jobs, setJobs] = useState(null);
  const [voices, setVoices] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState(null);
  const [retryOptions, setRetryOptions] = useState(null);
  const prevActive = useRef(new Set());
  const progress = useProgressSaver(docId, "watch", onProgress);
  const [savedWatch, setSavedWatch] = useState(undefined); // undefined = still loading

  useEffect(() => {
    getProgress(docId)
      .then((p) => setSavedWatch(p.modes?.watch ?? null))
      .catch(() => setSavedWatch(null));
  }, [docId]);

  const refresh = useCallback(async () => {
    try {
      setJobs(await listVideos(docId));
    } catch (err) {
      setError(err.message);
    }
  }, [docId]);

  useEffect(() => {
    refresh();
    listTtsVoices().then(setVoices).catch(() => setVoices([]));
  }, [refresh]);

  const active = useMemo(() => jobs?.find(isActive) ?? null, [jobs]);
  const completed = useMemo(() => jobs?.filter((j) => j.status === "completed") ?? [], [jobs]);
  const failed = useMemo(() => jobs?.filter((j) => j.status === "failed") ?? [], [jobs]);

  // Poll while a video is being generated.
  useEffect(() => {
    if (!active) return undefined;
    const timer = setInterval(refresh, POLL_MS);
    return () => clearInterval(timer);
  }, [active, refresh]);

  // Select the newest video by default, and a video as soon as it finishes.
  useEffect(() => {
    if (!jobs) return;
    const justFinished = jobs.find((j) => j.status === "completed" && prevActive.current.has(j.id));
    prevActive.current = new Set(jobs.filter(isActive).map((j) => j.id));
    if (justFinished) setSelectedId(justFinished.id);
    else if (!completed.some((j) => j.id === selectedId)) {
      // Prefer the video you were watching last time.
      const last = completed.find((j) => j.id === savedWatch?.video_job_id);
      setSelectedId((last ?? completed[0])?.id ?? null);
    }
  }, [jobs, completed, selectedId, savedWatch]);

  async function handleCreate(options) {
    setStarting(true);
    setError(null);
    try {
      await createVideo(docId, options);
      // A successful retry replaces the failed attempt.
      if (retryOptions) await deleteVideo(docId, retryOptions.id).catch(() => {});
      setShowForm(false);
      setRetryOptions(null);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setStarting(false);
    }
  }

  async function handleDelete(job, confirmText) {
    if (confirmText && !window.confirm(confirmText)) return;
    try {
      await deleteVideo(docId, job.id);
      await refresh();
    } catch (err) {
      setError(err.message);
    }
  }

  if (jobs === null || savedWatch === undefined) {
    return <div className="mode-message"><p className="muted">{error ?? "Loading videos…"}</p></div>;
  }

  const selected = completed.find((j) => j.id === selectedId) ?? null;
  const voiceName = (id) => voices.find((v) => v.id === id)?.name;
  const formVisible = showForm || (!completed.length && !active);

  return (
    <div className="watch">
      <div className="watch-column">
        {error && <p className="error banner-inline" role="alert">{error}</p>}
        {active && <JobProgress job={active} onCancel={(j) => handleDelete(j, "Cancel generating this video?")} />}

        {failed.map((job) => (
          <div key={job.id} className="job-card failed" role="alert">
            <div className="job-head">
              <strong>Video for {pageRangeLabel(job.start_page, job.end_page).toLowerCase()} failed</strong>
              <span>
                <button
                  className="tool-btn"
                  onClick={() => {
                    setRetryOptions(job);
                    setShowForm(true);
                  }}
                >
                  Try again
                </button>{" "}
                <button className="tool-btn" onClick={() => handleDelete(job)}>Dismiss</button>
              </span>
            </div>
            <p className="small">{job.error}</p>
          </div>
        ))}

        {selected && (
          <Player
            docId={docId}
            job={selected}
            voiceName={voiceName(selected.voice)}
            resumeAt={savedWatch?.video_job_id === selected.id ? savedWatch.video_time : 0}
            progress={progress}
          />
        )}

        {formVisible ? (
          <section className="panel">
            <div className="panel-head">
              <h3>Create a narrated video</h3>
              {completed.length > 0 && (
                <button className="link-btn" onClick={() => setShowForm(false)}>Close</button>
              )}
            </div>
            <p className="muted small">
              Turns the selected pages into slides with the original text, narrated aloud with
              synchronized highlighting and captions. Figures from the PDF are shown alongside.
            </p>
            <VideoForm
              key={retryOptions?.id ?? "new"}
              content={document.content}
              voices={voices}
              busy={starting}
              disabled={Boolean(active)}
              onSubmit={handleCreate}
              initial={retryOptions}
            />
          </section>
        ) : (
          <button className="tool-btn new-video" onClick={() => setShowForm(true)} disabled={Boolean(active)}>
            + New video
          </button>
        )}

        {completed.length > 1 && (
          <section className="panel">
            <h3 className="section-title">Your videos</h3>
            <ul className="video-list">
              {completed.map((job) => (
                <li key={job.id} className={job.id === selectedId ? "selected" : ""}>
                  <button className="doc-item" onClick={() => setSelectedId(job.id)}>
                    <span className="doc-name">{pageRangeLabel(job.start_page, job.end_page)}</span>
                    <span className="muted small">
                      {formatDuration(job.duration_seconds)} · {new Date(job.created_at).toLocaleString()}
                    </span>
                  </button>
                  <button
                    className="icon-btn"
                    aria-label={`Delete video of ${pageRangeLabel(job.start_page, job.end_page).toLowerCase()}`}
                    onClick={() => handleDelete(job, "Delete this video? This cannot be undone.")}
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {completed.length === 1 && selected && (
          <button
            className="link-btn danger"
            onClick={() => handleDelete(selected, "Delete this video? This cannot be undone.")}
          >
            Delete this video
          </button>
        )}
      </div>
    </div>
  );
}
