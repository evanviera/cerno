# Cerno

Frame-accurate review for shots and versions, part of the Forme suite.

Open a shared Drive or Dropbox folder of shots and every movie, image sequence and still in it becomes something you can review: step frame by frame, draw on a frame, leave notes pinned to that exact frame, flip between versions, compare them, and approve. Review together in a live session where everyone follows the person driving, or send a client one link that opens in any browser.

- **Your media stays yours.** Originals are never touched. Cerno keeps its notes and small review copies in a visible `cerno-data/` folder next to them, synced like everything else.
- **Fast on any computer.** The computer that adds a file makes two review copies with a bundled ffmpeg (a GOP-12 H.264 for playback, an all-intra one for scrubbing), and everyone plays those.
- **Nothing streams between people.** Live sessions send tiny "frame 112, playing" messages; each person plays their own copy.
- **Client links are sealed.** Review copies are encrypted before upload and the key lives only in the link, so the review service can't see the work.

## Run it

```sh
npm install
npm run demo:media            # demo project for the browser build (needs ffmpeg)
npm run dev:service &         # local review service on :8790 (live sessions, links)
VITE_SERVICE_URL=http://127.0.0.1:8790 npm run dev:vite
```

Open http://127.0.0.1:1460 for the browser build. It uses the demo project in place of a folder. WebCodecs needs a secure context, and localhost counts as one.

The desktop app: `npm run tauri:dev`. Debug builds expect ffmpeg on your PATH. Release builds bundle it (see below).

The client viewer: `npm run build:viewer` builds `dist-viewer/`, which the review service serves at `/s/<id>`. In development, Vite serves it at http://127.0.0.1:1460/s/<id>#<key>.

## Test

```sh
npm run build:web && npm run check:service && npm run test:unit
(cd src-tauri && cargo test)
npx playwright test --trace off
```

The Playwright suite starts its own review service and Vite. It checks exact frames, notes with drawings, approve and compare, a two-person live session, and a full client-link round trip.

## Bundled ffmpeg

`npm run tauri:build` runs `scripts/fetch-ffmpeg.mjs`, which puts ffmpeg and ffprobe in `src-tauri/binaries/` as Tauri sidecars:

- **macOS:** builds FFmpeg 7.1.1 from source as LGPL with VideoToolbox (`scripts/build-ffmpeg-mac.sh`), cached in `~/Library/Caches/cerno-ffmpeg/`. It needs Xcode command line tools and takes a few minutes the first time.
- **Windows:** downloads BtbN/FFmpeg-Builds' LGPL build of FFmpeg 8.1, or their newest release branch if 8.1 is gone.
- **Linux:** copies the ffmpeg on your PATH (development only).

The script refuses any build configured with `--enable-gpl` or `--enable-nonfree`. Cerno picks the best working H.264 encoder at launch: VideoToolbox on a Mac; NVENC, QuickSync, AMF or Media Foundation on Windows; then x264 or OpenH264 if the build has them. See [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

## Release

Cerno follows the Forme release standard (forme-website `docs/release-standard.md`). It uses the app kit's `release.yml`, the suite update key, and forme.md download links. Run the Release workflow with a version number. The Mac build runs on the Mac Studio runner.

## Review service

`service/` is the small hosted piece at review.forme.md. It forwards sealed live-session messages and holds sealed client links in R2. See [service/README.md](service/README.md).
