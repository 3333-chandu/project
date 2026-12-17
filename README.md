# ReadLess AI – Multimodal Reading Companion

Consume documents without reading them manually. Upload a PDF (DOCX later) and choose:

| Mode | What it does | Status |
|------|--------------|--------|
| **Read** | Shows the original document text with navigation, search and reading settings | ✅ Milestone 2 |
| **Listen** | Reads the exact original text aloud with playback controls and word-by-word synchronized highlighting | ✅ Milestones 3–4 |
| **Watch** | Turns the original text into narrated slide videos with captions and the PDF's own figures | ✅ Milestone 5 |

ReadLess AI **never summarizes or rewrites** your document. Every mode works from the
verbatim extracted text, and the uploaded original is kept byte for byte.

## Project structure

```
backend/                FastAPI + PyMuPDF
  app/
    main.py             App factory, CORS, router registration
    config.py           Settings (env vars prefixed READLESS_)
    schemas.py          Pydantic models (DocumentContent, Page, TextBlock, …)
    api/documents.py    REST endpoints: upload, list, get, original file, delete
    api/videos.py       Watch Mode endpoints: generate, status, video, captions, voices
    api/progress.py     Reading progress endpoints
    api/deps.py         Shared dependencies (sessions, store, progress, video jobs)
    db/__init__.py      Engine/session setup, automatic migrations
    db/models.py        ORM models: Document, ReadingProgress
    video/
      text.py           Reflow + sentence splitting (same rules as the frontend)
      planner.py        Original text → slides (headings, budgets, figures)
      visuals.py        Figures from the PDF: embedded images + vector diagrams
      tts.py            Narration engines (system voices via pyttsx3, silent)
      tts_worker.py     Child process that drives the OS speech engine
      audio.py          WAV reading/trimming and the narration timeline
      render.py         Pillow slide frames with the narrated sentence highlighted
      captions.py       WebVTT captions
      pipeline.py       End-to-end generation + MoviePy/FFmpeg encoding
      jobs.py           Background job manager (progress, cancel, recovery)
    services/
      extraction.py     PDF → pages → text blocks, heading hints, PDF outline
      storage.py        Document store: metadata in the database, files on disk
      progress.py       Reading progress service (upsert per document + mode)
  migrations/           Alembic migrations (schema history; applied at startup)
  alembic.ini
  tests/                Pytest suite
  data/                 readless.db + uploaded documents (created at runtime, git-ignored)
frontend/               React + Vite
  src/
    api/client.js       Fetch wrapper with error handling
    lib/
      progress.js       Debounced progress saving + word-based percentages
      time.js           "5 minutes ago" formatting
      text.js           Reflow, search and contents helpers (display only)
      preferences.js    Reader + listen settings persisted in localStorage
      speech/
        segments.js     Document → playlist of short, exact text slices
        controller.js   Playback engine over window.speechSynthesis (framework-free)
        voices.js       Voice discovery, ranking and default choice
        words.js        Word ranges used for highlighting and click-to-word
    dom.js              Click → text offset, visibility helpers
        useSpeech.js    React hook binding the controller to components
    components/
      UploadDropzone, DocumentList
      DocumentViewer    Document header + Read/Listen/Watch mode tabs
      ModeTabs
      reader/           Read Mode: ReadMode, ReaderToolbar, ReaderSettings,
                        ContentsPanel, PageView (shared with Listen) (+ tests)
      listen/           Listen Mode: ListenMode, ListenPlayer (+ tests)
      watch/            Watch Mode: WatchMode, VideoForm (+ tests)
    test/               Vitest setup, fixtures and a fake speech engine
    App.jsx             Document selection (kept in the URL as ?doc=<id>)
```

## Prerequisites

- Python 3.10+ (tested on 3.14)
- Node.js 18+ (tested on 24)
- No paid API keys are needed. **FFmpeg is installed automatically** (bundled with
  `imageio-ffmpeg`).
- For narrated videos, a system speech engine. Windows and macOS have one built in. On
  Linux, install eSpeak NG (`sudo apt install espeak-ng`).

## Run locally (Windows PowerShell)

### 1. Backend

```powershell
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements-dev.txt
uvicorn app.main:app --reload --port 8001
```

The API is at http://127.0.0.1:8001; interactive docs are at http://127.0.0.1:8001/api/docs.

> Port 8001 is used because 8000 is often taken by other local tools. Any free port works,
> as long as the frontend proxy (below) points to it.

### Natural voices (recommended, once)

```powershell
cd backend
.venv\Scripts\python -m app.voice.download
```

This downloads two free offline voices (about 215 MB), checks their checksums and saves them
in `backend/models/`. No account or key is needed. Without them the app still works, using
the browser's and the operating system's voices.

### 2. Frontend (in a second terminal)

```powershell
cd frontend
npm install
$env:VITE_API_PROXY = "http://127.0.0.1:8001"
npm run dev
```

Open http://localhost:5173. In development Vite proxies `/api/*` to the backend, so the
browser talks to a single origin. If `VITE_API_PROXY` is not set, the proxy targets
`http://127.0.0.1:8000`.

On macOS/Linux, activate the venv with `source .venv/bin/activate` and set the variable
with `VITE_API_PROXY=http://127.0.0.1:8001 npm run dev`.

### 3. Tests

All test commands are shown for Windows PowerShell; CI runs the same ones on Linux.

| Suite | Command | What it covers |
|-------|---------|----------------|
| Backend unit + API | `cd backend; .venv\Scripts\python -m pytest --cov` | 129 tests, about 94% coverage (85% minimum enforced) |
| Backend on PostgreSQL | set `READLESS_TEST_DATABASE_URL=postgresql+psycopg://…` first | The same suite against a real PostgreSQL |
| Backend lint | `.venv\Scripts\ruff check app tests migrations` | Ruff lint and format rules |
| Frontend unit + component | `cd frontend; npm test` (`npm run coverage` for the report) | 147 tests, about 94% line coverage (85% minimum enforced) |
| Frontend lint | `npm run lint` | ESLint, including React hooks rules |
| End-to-end (browser) | `npm run test:e2e` | Upload → read → resume → listen → video → delete, using the production build, a real backend and the installed Edge |
| End-to-end vs. Docker | `$env:E2E_BASE_URL="http://localhost:8080"; npm run test:e2e` | The same journeys against the deployed stack |

## Deployment

See **[DEPLOYMENT.md](DEPLOYMENT.md)**. In short:

```powershell
copy .env.example .env   # then set POSTGRES_PASSWORD
docker compose up -d --build
```

Then open http://localhost:8080. The stack is Nginx (static app, `/api` proxy and
security headers), FastAPI with eSpeak NG narration and bundled FFmpeg, and
PostgreSQL. `.github/workflows/ci.yml` runs lint, unit tests (SQLite and PostgreSQL),
browser tests and a Docker build with a health check on every push.

## Natural voices

| Used for | Voice | Why |
|---|---|---|
| Listen mode | Piper (4 voices) | About 10 times faster than real time on a laptop, so it can speak live |
| Videos | Kokoro (6 voices) | Sounds the most natural, but takes about 2 to 3 times the length of the speech to make |

Both run on your own computer and speak English. Text is never sent to another service.
Browser voices remain in the list, for example for other languages. For quicker videos,
choose one of the narrators marked "quick to make".

## Code and notes

- **Code** is recognised by its fixed-width font, or by lines that look like code. It is shown
  with its line breaks and indentation.
- **Notes** are blocks starting with a label such as "Note:", "Tip:", "Warning:" or
  "Important:". They are shown as highlighted boxes.
- **Listen mode asks at each code block** whether to read it or skip it. The answer can be
  remembered, and changed later with the *Code* menu. Clicking code reads it directly.
- **Videos ask before they are made.** Code that isn't read is announced ("Code example, 6
  lines") and shown on screen.
- Code is said in words: `total += item` is read as "total plus equals item".
- Documents uploaded earlier are updated automatically the next time they are opened.

## Read Mode features

- **Reflowed text.** PDF line breaks are joined so text fits the window. Optionally, the
  PDF's original line breaks can be kept instead.
- **Headings.** Larger or bold heading lines are styled as headings. This is detected from
  font size and weight, and the words are not changed.
- **Contents panel.** Uses the PDF's own bookmarks, or detected headings when there are
  none. The current section is highlighted as you scroll.
- **Page navigation.** Previous/next buttons and a "Page N of M" box you can type into.
  The current page updates as you scroll.
- **Search in document.** Case-insensitive, with all matches highlighted. Enter and
  Shift+Enter (or the ↑ ↓ buttons) move between matches; Escape clears the search.
- **Reading settings (Aa).** Text size, line spacing, serif or sans font, and
  light/sepia/dark theme. They are remembered in this browser.
- **Shareable URL.** The open document is in the URL, so refreshing or bookmarking keeps
  your place in the library.

## Listen Mode features

- **Reads the exact original text** using the browser's built-in text-to-speech. It is
  free, needs no API key, and works offline with local voices.
- **Playback controls:** play/pause, previous/next part, stop, and a seek slider for the
  whole document.
- **Speed** from 0.5× to 2× and **voice** choice. Voices in your language are listed
  first, and natural-sounding voices (marked ★) are chosen automatically when available.
  Both settings are remembered.
- **Synchronized highlighting.** A bar marks the paragraph, the sentence being read is
  shaded, and the word being spoken is highlighted as the voice says it. Word
  highlighting can be turned off.
- **Follow along** keeps the spoken word in view, but only scrolls when it drifts out of
  the middle of the screen, so the page doesn't jump on every word.
- **Click any word** to start reading from that exact word. Selecting text doesn't start
  playback.
- **Keyboard:** Space = play/pause, ← / → = previous/next part.
- **Time remaining** estimate, adjusted for the speed.

For the best voices, use Microsoft Edge: its free "Online (Natural)" voices sound much
more natural than the default system voices. Chrome offers "Google …" voices.

## Watch Mode features

- **Narrated slide video of the selected pages** (up to 50 pages per video). The video
  reads the original text in full and doesn't summarise anything.
- **Slides follow the document's structure.** Each heading starts a slide and becomes its
  title. Long sections continue on "(continued)" slides.
- **The sentence being narrated is highlighted on the slide,** so you can read along.
- **Captions** come as a WebVTT track and are on by default in the player. One cue per
  sentence, with the exact text. You can download the MP4 and the `.vtt` file.
- **Images and diagrams from the PDF** appear next to the text from their page. This
  covers embedded pictures and vector drawings such as charts and flowcharts. Icons,
  page borders and rules are ignored.
- **Choice of narrator and speed** (the server's system voices).
- **Background generation with live progress** (stage and percent). You can cancel. If
  generation fails, you get a readable reason and a "Try again" button.
  Measured on a Windows laptop: a 2-page document with two figures became a 32-second
  video in about 15 seconds, and 2 pages of dense text (a 1:52 video) took 13 seconds.

## Reading progress

- **Each mode remembers its place:**
  - Read: the paragraph at the top of the screen.
  - Listen: the exact word.
  - Watch: the video and the time within it.
- **Opening a document returns you to the mode you used last, at the saved position.**
  A banner says where you're continuing from, with a "Start from the beginning" button.
- **The library shows each document's progress** (percentage bar, mode and "read 5
  minutes ago") and lists the most recently read first.
- **Progress is saved automatically.** It is sent 1.5 s after you stop moving, straight
  away when you pause, and when you close or hide the tab (a `keepalive` request).
  Nothing is lost on reload.

## Database

- SQLite file `backend/data/readless.db` by default. It's created and migrated
  automatically on first start.
- **Existing documents are imported automatically.** Documents uploaded before the
  database existed (with `meta.json` files) are imported on first start. The import can
  safely run more than once.
- **Switching to PostgreSQL:** run `pip install "psycopg[binary]"`, set
  `READLESS_DATABASE_URL=postgresql+psycopg://user:password@host:5432/readless`, then
  restart. Migrations create the schema. To copy existing data, the
  `import_legacy_metadata` import still works from the document folders; reading
  progress would need copying separately.
- **Migrations by hand** (optional, from `backend/`): `alembic upgrade head`,
  `alembic downgrade -1`, or `alembic revision -m "..."` for a new migration.

## API

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/documents` | Upload a PDF (multipart field `file`). Returns the extracted content. |
| `GET` | `/api/documents` | List documents (metadata only). |
| `GET` | `/api/documents/{id}` | Metadata plus extracted pages and blocks. |
| `GET` | `/api/documents/{id}/file` | The original uploaded file, unchanged. |
| `DELETE` | `/api/documents/{id}` | Delete a document and its files. |
| `GET` | `/api/health` | Liveness check (and version). |
| `GET` | `/api/health/ready` | Readiness: database, data folder, FFmpeg (503 if any fail). |
| `GET` | `/api/tts/voices` | Narration voices available on the server. |
| `GET` | `/api/documents/{id}/progress` | Saved positions per mode, plus `last_mode`. |
| `PUT` | `/api/documents/{id}/progress/{read\|listen\|watch}` | Save a position: `{page, block, char_offset}` or `{video_job_id, video_time}`, plus `percent`. |
| `DELETE` | `/api/documents/{id}/progress` | Forget all positions for a document. |
| `POST` | `/api/documents/{id}/videos` | Start a video: `{start_page, end_page, voice, rate, include_figures}` → 202 + job. |
| `GET` | `/api/documents/{id}/videos` | List video jobs (newest first). |
| `GET` | `/api/documents/{id}/videos/{job}` | Job status: `queued/running/completed/failed`, `stage`, `progress`. |
| `GET` | `/api/documents/{id}/videos/{job}/video.mp4` | The video (supports range requests for seeking). |
| `GET` | `/api/documents/{id}/videos/{job}/captions.vtt` | WebVTT captions. |
| `DELETE` | `/api/documents/{id}/videos/{job}` | Delete a video, or cancel one in progress. |

Errors return `{"detail": "<message>"}` with these status codes: 400 empty or unnamed
upload, 413 too large, 415 wrong type or not really a PDF, 422 corrupt, encrypted or too
many pages, 404 unknown id. A 409 means a video for that document is already being
generated; you also get one when deleting a document whose video is still in progress.

## Configuration

Set these as environment variables or in `backend/.env`:

| Variable | Default | Meaning |
|----------|---------|---------|
| `READLESS_DATA_DIR` | `backend/data` | Where documents are stored |
| `READLESS_MAX_UPLOAD_MB` | `25` | Upload size limit |
| `READLESS_MAX_PAGES` | `1000` | Page limit per document |
| `READLESS_CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Allowed browser origins |
| `READLESS_DATABASE_URL` | SQLite in data dir | Any SQLAlchemy URL (e.g. PostgreSQL) |
| `READLESS_LOG_LEVEL` | `INFO` | Logging level |
| `READLESS_ENABLE_DOCS` | `true` | Interactive API docs at `/api/docs` (off in the Docker setup) |
| `READLESS_TTS_ENGINE` | `auto` | `auto` (natural voices if installed), `natural`, `system` (OS voices) or `silent` (tests) |
| `READLESS_MODELS_DIR` | `backend/models` | Where the natural voices are stored |
| `READLESS_MAX_VIDEO_PAGES` | `50` | Longest page range for one video |
| `READLESS_VIDEO_FONT` / `READLESS_VIDEO_FONT_BOLD` | auto | TrueType fonts for slides (Segoe UI/Arial/DejaVu are found automatically) |

Frontend: `VITE_API_BASE` sets the backend URL when it is not served behind the same
origin (for example, in production).

## Architecture decisions

1. **Structured extraction (pages → blocks with bounding boxes), not one text blob.**
   Each block keeps its page number, reading-order index and position. Listen Mode needs
   stable units to highlight, Watch Mode needs units to split into slides, and reading
   progress needs a position to save. All three use the same structure.
2. **Verbatim text.** The extractor only trims trailing whitespace and drops blank blocks.
   Line breaks inside a block are kept as `\n`. The reader can reflow them for display,
   but the stored text stays faithful to the source.
3. **The original file is always kept.** If extraction improves later (for example, OCR
   for scanned PDFs), documents can be re-processed without asking users to upload again.
4. **Pluggable extractors.** `EXTRACTORS` maps a file extension to a function that
   returns the format-neutral `DocumentContent`. Adding DOCX means adding one function.
5. **Storage behind an interface.** `DocumentStore` is file-based for now. Milestone 6
   moves metadata and progress into SQLite, then PostgreSQL, without changing the API layer.
6. **Defensive uploads.** Validation checks the extension, the `%PDF-` header bytes, a
   size limit enforced while streaming, encryption and a page limit. Filenames are reduced
   to their base name and document ids must match a strict pattern, so a request can't
   reach paths outside the data directory. PyMuPDF runs in a thread pool so it doesn't
   block the server.
7. **Separate frontend and backend.** They share only the REST API. The Vite dev proxy
   avoids CORS problems in development, and CORS is configured for split deployments.
8. **Display transforms happen in the frontend, not in stored data.** Reflow, search
   highlighting and heading styles are computed when the page is shown. The backend only
   adds *hints* such as `role: "heading"`, `font_size` and the PDF `outline`, so the stored
   text is never changed. New fields have defaults, so documents uploaded before a change
   still load (a test covers this).
9. **Built for long documents.** Pages use CSS `content-visibility: auto`, so the browser
   skips layout for pages that are off screen. Pages are memoised, so typing a search only
   re-renders pages whose matches changed. Search input is deferred to keep typing smooth.
   Page jumps are instant rather than animated, so they always land on the page.
10. **Speech is a small, framework-free engine (`lib/speech/controller.js`)** with a
    thin React hook on top. The engine accepts any `speechSynthesis`-like object, so the
    tests drive it with a fake. Later, a server-side TTS engine can replace the browser
    without changing the UI. It also works around known browser problems:
    - Text is spoken in **segments of at most ~200 characters**, split at sentence ends.
      Chrome silently stops utterances longer than about 15 seconds. Segments are exact
      slices of the text with character offsets, which Milestone 4 uses to map spoken
      word boundaries back to the page.
    - **Pause = cancel and remember the current word; resume = speak again from that
      word.** Native `pause()`/`resume()` is unreliable across browsers.
    - **Generation tokens** ignore late events from cancelled utterances, so playback
      can never skip ahead twice.
    - The active utterance is kept referenced so Chrome can't garbage-collect it
      mid-speech (which would mean `onend` never fires).
    - Changing speed or voice restarts at the current word, so it takes effect
      immediately.
11. **Word sync uses the voice's own timing, with a calibrated fallback.** Most voices
    send `boundary` events with the character position of each word, and those drive the
    highlight directly. Some voices (for example Chrome's online "Google" voices) send
    none. If no event arrives within 0.7 s, the controller estimates the current word
    from elapsed time. It calibrates the voice's real speed from how long earlier parts
    took, and resets at the start of every part, which is at most about 200 characters,
    so errors can't build up. The UI then labels it "Highlight words (estimated)". Voices
    known to send boundaries never start the estimator.
12. **Highlights are positions, not changes to the text.** The engine reports
    `{start, end}` within a part, and parts know their position in the paragraph's
    displayed text. The page splits that text into plain/sentence/word pieces that
    rejoin to exactly the original (a test checks this). Only the block being read
    re-renders on each word.
13. **Videos are narrated on the server, by the operating system's own voices.**
    Browser speech can't be recorded to a file, so Watch Mode uses `pyttsx3`, which
    drives SAPI5 on Windows, NSSpeech on macOS and eSpeak on Linux. It's free, offline
    and needs no keys. It runs in a **child process** (`tts_worker.py`) because pyttsx3's
    event loop can hang when restarted inside a long-running server. Engines share a
    small interface, so a neural open-source voice (for example Piper) can be added
    later. A `silent` engine keeps tests fast and deterministic.
14. **The narration timeline comes first, and everything else is aligned to it.** Each
    sentence is synthesised separately and the engine's padding is trimmed. The audio is
    then joined into one track with known start and end times for every sentence. Slide
    frames (one per sentence, with that sentence highlighted) and caption cues use those
    exact times, so highlighting and captions can't drift from the voice.
15. **Slides are drawn with Pillow; MoviePy and FFmpeg only encode them.** Rendering
    ourselves gives full control over layout: highlighting, font-shrink to fit, and a
    figure panel. It also avoids MoviePy's ImageMagick dependency. During encoding,
    frames are loaded lazily, one slide image in memory at a time, so long videos don't
    need gigabytes of RAM. The output is H.264/AAC `yuv420p` with `+faststart`, which
    plays and seeks in every browser.
16. **Figures are taken from the PDF, never generated.** Embedded images are rendered
    from their area on the page. Vector diagrams are found by clustering nearby drawing
    operations. Each figure is placed on the slide for its page, and extra figures get a
    short figure slide. No AI image generation or summarisation is involved.
17. **One background worker with persisted job state.** Generation runs on a single
    worker thread, so one video at a time keeps CPU use predictable. Progress is saved
    to `job.json`, so it survives page reloads. Jobs that were running when the server
    stopped are marked as interrupted on the next start. Reads and writes of job files
    go through a lock, and active jobs are served from memory. Without this, polling
    raced the worker on Windows, where replacing a file that is open for reading fails;
    an API test caught it. Deleting a document is refused while its video is being
    generated.
18. **The database holds metadata and progress; files hold content.** Document metadata
    and reading progress are small, queried and updated, so they belong in the database.
    The original upload, the extracted text (up to megabytes) and videos are written once
    and read whole, so they stay as files, which can later move to object storage.
    SQLAlchemy 2.0 with portable column types and Alembic migrations make the move to
    PostgreSQL a configuration change. SQLite runs in WAL mode with foreign keys on, so
    deleting a document also deletes its progress.
19. **Positions are stored in document terms, not screen terms.** Progress is saved as
    page, block and character offset, or as video and seconds, never as scroll pixels or
    segment numbers. It stays valid when the window size, font, theme or segmentation
    changes. Percentages are computed from word counts, so they mean the same thing in
    every mode.
20. **Built for more than one reader later.** Progress rows already carry a `reader_id`
    (currently `"local"`, since there are no accounts yet). Adding user accounts won't
    need a schema change for progress.
21. **Saving is debounced and survives the tab closing.** Positions are sent after a
    quiet period, immediately on pause, and with `fetch(..., {keepalive: true})` on
    `pagehide` or when the tab is hidden. Unchanged positions aren't sent again. A mode
    doesn't save until it has finished restoring, so opening a document can never
    overwrite your place with page 1.
22. **Tests at four levels, each catching different bugs.**
    - Unit and component tests cover logic and UI states quickly.
    - API tests cover validation, jobs and the database.
    - Browser tests run the production build against a real backend.
    - The same browser tests also run against the Docker stack.

    The last two levels found real bugs that unit tests couldn't:
    - Video jobs failed when sync or antivirus software briefly locked a status file.
    - Linux narration saved only the last sentence of each batch (a pyttsx3 eSpeak
      driver bug).
    - MoviePy wrote temporary files into the read-only working directory inside the
      container.
    - A fresh data folder crashed database setup.

    Each now has a regression test.
23. **The browser tests are deterministic.** They inject a fake speech engine that sends
    real word-boundary events, use the silent narration engine for videos, and start
    with an empty data folder. Coverage thresholds count every source file, including
    ones no test imports.
24. **Production containers follow standard hardening.** They run as non-root with
    read-only code. Nginx serves hashed assets with a long cache and `index.html` with
    no cache, sends security headers, passes range requests through for video seeking,
    and keeps the API on the same origin. Liveness and readiness checks are separate,
    and the readiness check names whichever dependency is failing.

25. **Two natural voice models, chosen by measurement.** Kokoro needed about 2.3 seconds per
    second of speech on the development laptop: fine for videos, too slow to listen live.
    Piper ran at about 12 times real time, so it handles listening.
26. **`sherpa-onnx` is held below version 2.** Version 2 silently skips words missing from
    its dictionary ("PDF" was dropped), which would break the promise to read the text exactly.
    A test checks that unusual words are spoken.
27. **One speech engine interface for both kinds of voice.** `HybridSynth` looks like the
    browser's `speechSynthesis`, so the player works the same with server clips. The next
    clip is fetched ahead, which keeps gaps at about a quarter of a second.

## Roadmap

1. ✅ PDF upload and text extraction
2. ✅ Document reader interface (Read Mode)
3. ✅ Listen Mode (browser SpeechSynthesis)
4. ✅ Synchronized text highlighting
5. ✅ Narrated slide-based video generation (MoviePy + FFmpeg)
6. ✅ Database and reading progress (SQLite and PostgreSQL)
7. ✅ Testing and deployment preparation

## Known limitations

- Scanned or image-only PDFs have no selectable text. The app warns about this; OCR is
  not supported yet.
- Text in multi-column or complex layouts follows PyMuPDF's reading-order heuristic.
- Headings are detected with a heuristic, so a short bold line inside body text can
  occasionally be styled as a heading. Its text is never affected.
- Available voices depend on the browser and operating system. Some browsers report no
  voices until a moment after the page loads, or none at all (for example, Chromium on
  Linux without speech-dispatcher). In that case the engine's default voice is used.
- With voices that don't report word timings, word highlighting is estimated and can
  run slightly ahead or behind within a sentence. It corrects itself at each new part.
- The natural voices speak English only. Their word highlighting is estimated from the length
  of each clip, so it can be slightly early or late within a sentence.
- Code and note detection uses rules, so an unusual layout can be missed. Comments added
  to a PDF as annotations are not read.
- Only one video is generated at a time; further requests wait in a queue.
- Reading progress is shared by everyone using the same server, because there are no
  user accounts yet. The schema is ready for per-user progress.
- Video job status is still kept in `job.json` files next to each video, not in the
  database.
- Video jobs run inside the API process, so deploy exactly one backend instance (see
  DEPLOYMENT.md). Running several needs a task queue.
- There are no user accounts or authentication yet. Don't expose a public instance with
  sensitive documents.
- Listening stops when you switch to another mode or document.
- Documents uploaded before Milestone 2 show no heading styles or outline until they are
  uploaded again.
