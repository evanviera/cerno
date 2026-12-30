# Cerno: product and build plan

Name: **Cerno** (Latin "I see clearly, I decide"; Evan chose it Dec 20). Written Dec 20 2026 from the direction Evan agreed in the project chat: folder-based like Locus, local transcode to review proxies, live sessions with tiny playback messages, and browser links for clients.

**Status (Dec 20 2026):** milestones 0 to 0.5 are built in this repo (first PR). What changed from the plan while building is marked **Built:** below, and section 17 lists every change. What's left is in `docs/roadmap.md`.

## 1. The idea in one paragraph

Our take on SyncSketch for a small studio. Point the app at a shared Drive or Dropbox folder of shots and every video, image sequence or still in it becomes something you can review: scrub frame by frame, draw on a frame, leave notes pinned to that exact frame, flip between versions, and approve. The team's media never leaves the team's own storage. The app makes a small, fast-seeking **review proxy** of each file on the computer that added it, and that proxy syncs to everyone like any other file. When the team wants to look together, one person drives and everyone's playhead follows, with live drawing and a laser pointer. When a client needs to look, you send one link that opens in any browser, with no install and no account.

**Why it fits Forme:** local-first, plain files, no database, quiet chrome where the frame is the loudest thing on screen. It reuses what the suite already has: Locus's shared-folder model, Atrium's relay and sign-in, Forme pairing for Limn cards and Atrium posts.

## 2. Principles

1. **Originals are never touched.** The app reads media and writes only its own folder next to it. Delete that folder and you lose notes and proxies, never footage.
2. **Smooth beats exact pixels.** Everyone reviews the same proxy, so playback is fluid on any computer and a synced session sees the same frames. The original is one key away on a Mac for a pixel check.
3. **The frame is the address.** Every note, drawing and approval points at a version and a frame number. Timecode is shown, but the frame number is the truth.
4. **Each computer writes only its own files.** Same rule as Locus and Atrium, so Drive and Dropbox never make conflicted copies.
5. **Nothing streams between people.** Live sessions send tiny "play at frame 112" messages; each person plays their own local copy.
6. **One backend, only where needed.** The internal side needs nothing hosted beyond the relay we already run. The client link is the one real hosted piece.
7. **One look.** forme-brand tokens, themes and Quiet mode, Limn's feel, dark-first.

## 3. Media pipeline

### Why proxies
ProRes and high-bitrate MOVs are built for editing, not playback. Windows can't decode ProRes in real time without help, the files are slow to sync, and long-GOP camera codecs seek badly. A synced session also needs every person decoding the same frames at the same speed. So every file gets a proxy made for review.

### What gets made, per version
Kept in the app's folder under a content id (section 6), never next to the original's name:

| File | What | Why |
|---|---|---|
| `review.mp4` | H.264 High, up to 1920 px wide, source frame rate, **GOP 12, no B-frames**, ~15–25 Mbps, AAC audio | Plays everywhere (WebCodecs, Safari, Chrome, WebView2). Any frame is at most 11 decodes away, so seeking feels instant. |
| `scrub.mp4` | 640 px, **all-intra** (every frame a keyframe), no audio, ~4–6 Mbps | Dragging the playhead shows the exact frame immediately; the full-size frame replaces it a few milliseconds later. |
| `poster.jpg`, `strip.jpg` | First-frame poster, and a filmstrip of evenly spaced frames | Thumbnails in the shot list and on the timeline. |
| `meta.json` | Frame count, fps as a ratio (24000/1001), start timecode, size, pixel aspect, color tags, source hash, encoder version | Notes and timecode line up with the source. |

A 30 s 1080p shot comes to roughly 60–90 MB for both videos, small enough to sync over Drive comfortably.

Why GOP 12 and not all-intra for the main proxy: all-intra 1080p needs 3–5× the bitrate for the same quality, which hurts Drive sync and the client upload. The scrub proxy gives all-intra's instant feel while dragging, and normal playback never seeks.

### Where and how it's made
- **On the computer that adds the file**, in the background, with a bundled ffmpeg sidecar. Others see the shot right away with "Being prepared on Evan's Mac" until the proxy lands.
- **Encoders:** hardware first, so it's faster than real time and we avoid GPL x264. VideoToolbox on Mac (`h264_videotoolbox`), Media Foundation / NVENC / QuickSync / AMF on Windows, falling back to OpenH264 (Cisco, BSD) in software. ffmpeg is built LGPL-only. ProRes **decodes** fine on Windows through ffmpeg's own decoder; it's only real-time playback that struggles, and the proxy removes that.
- **One maker per file:** the first computer to see a new file writes a claim (`media/<id>/claim-<device>.json`). Others wait while the claim is fresh (heartbeat every 30 s, stale after 3 min) and take over only if it goes stale.
- **Online-only files:** a computer only transcodes a file that's already local (usually the person who just dropped it in). It never downloads someone's original in the background.
- **Inputs:** MOV/MP4/MXF (ProRes, DNxHR, H.264, HEVC), image sequences (PNG, JPG, TIFF, DPX by numbered name, with a frame-rate prompt), and stills (PNG, JPG, TIFF, PSD flattened, HEIC on Mac). EXR is not planned.
- **Color:** proxies are tagged Rec.709 / sRGB. Wide-gamut and HDR sources are tone-mapped once in ffmpeg so the Mac and Windows webviews show the same picture. The "View original" toggle uses the system player on Mac for an exact check.

### Playback engine
- Demux `review.mp4` and `scrub.mp4` in the webview (mp4box.js), decode with **WebCodecs** `VideoDecoder`, and draw frames to a WebGL canvas. This works in WKWebView (Safari 16.4+) and WebView2 (Chromium), and the same engine runs in the client's browser.
- Keep a ring of decoded frames around the playhead (about 1 s back, 2 s ahead), so stepping, looping short ranges and J/K/L shuttle never wait on the decoder.
- Audio through Web Audio, with video as the clock follower when audio is on, and a frame clock when it's muted.
- **Fallback if the spike fails:** decode natively in Rust (VideoToolbox / Media Foundation via ffmpeg libs) and hand frames to the webview over a custom protocol, as Locus does for thumbnails. Milestone 0 decides.

## 4. Review UI

### Layout (dark-first, quiet)
- **Frame** fills the window. Nothing overlaps it while playing.
- **Timeline** below: a thin bar with the playhead (blue), small ticks where notes are, a loop range, frame number and timecode, and the version's filmstrip on hover.
- **Notes panel** on the right, slim and collapsible: notes in frame order, each with a tiny frame thumbnail, author, open or resolved. Clicking one jumps to its frame and shows its drawing.
- **Files** on the left, one list: what's a version of what is always in plain sight. A shot with several versions is a stack, and the one you're on is open: every file in it by its own name, newest first, with its folder, status and a **Take out** button. Drag a shot onto another to stack them; both can be undone. When Cerno isn't sure, it asks right under the file. Search covers names, folders and what notes say; a note it finds is listed under its file, one click away. There is no second view to pick: the filter button next to search narrows the list (status, ready to watch, notes, type, when it changed), sorts it, and can give every version its own row (personal). Folders fold away. Rows have a poster, latest version, status dot (an outline until someone sets a status, grey in review, green approved, amber needs changes), and an unread dot for new notes since you last looked.
- **Top bar:** shot name, version switcher (v001, v002…), the open file's own name, compare, share, session.

### Playback keys
Space play/pause, J/K/L shuttle (tap L twice for 2×), ←/→ one frame, Shift+←/→ ten frames, Home/End, I/O set loop, L-loop toggle, `[`/`]` previous/next version, ↑/↓ previous/next shot, 1–4 playback speed. Every command goes through a keymap like Locus's, so keys can be rebound.

### Drawing and notes
- Tools: pen, arrow, line, rectangle, ellipse, text, eraser, and a move tool. D toggles drawing, N writes a note at the current frame.
- Colors and stroke widths are user content (marked `brand-ignore`), not UI colors.
- **Hold:** a drawing lives on its frame by default, or for N frames, or until the next drawing. A faint **ghost** of nearby drawings helps when drawing over motion.
- A note is text plus an optional drawing, a frame (or a frame range), and a version. It can be replied to, edited by its author, and resolved by anyone.
- Drawings are stored as vectors in normalized coordinates (0–1 across the frame), so they line up on the proxy, the original and the client viewer.

### Versions and compare
- Versions are worked out from names, folders and running times (`docs/format.md`, "Shots and versions"), and anyone can correct them. A new version simply appears at the top.
- Compare: **wipe** (drag the split), **side by side**, **onion skin** (opacity slider), and **difference**. Versions with different frame counts align at frame 1, with an offset you can nudge.
- A note goes on the frame where you started writing or drawing it: clicking into the note pauses, and moving the playhead before you save doesn't take the note along (Move to this frame does).
- Notes still open on earlier versions show faded on the new one and count as open. Clicking one goes to the same moment in the version on screen, to see whether it was dealt with; from there it can be answered, resolved, or seen on the version it was left on.

### Status and approval
- Each version has a status: In review, Needs changes, Approved, or none until someone sets one, so a folder of dailies doesn't look like a pile of approvals. Approving is one click (green check) and everyone sees who approved and when.
- **Review lists**: a saved, ordered set of files for a meeting or a client send, shared with the team. They sit right under All files; opening one shows exactly what's in it, in the order it's watched. Rename with the pencil or a double-click; add with Add files… (a whole folder at once, too), by dragging onto the list's name, by right-click or with A; drag to reorder, × to take out, all with Undo. A list keeps the version that was put in and says when a newer one is out. Files that aren't ready can be downloaded and prepared from the list. Play all, sessions, exports and client links follow the open list and its order.
- Export notes as a PDF (frame thumbnail with drawing, text, timecode) or CSV for editors (a range has both its timecodes), from the button at the top of the notes. If a picture can't be read, it says so.
- Notes as markers on the editor's own timeline (`lib/markers.ts`): a tab-separated list for Avid, an EDL for Resolve, a Final Cut 7 XML for Premiere, which imports markers no other way. Open notes only unless asked, with the open ones from earlier versions. Notes on one frame share a marker, since editing apps keep one per frame. The dialog asks where the timeline starts, because an exported cut often doesn't say.

## 5. Live sessions

### What it feels like
Click Session, and teammates with the folder see "Evan is reviewing sh010 – Join". The driver plays, scrubs, switches shots and versions; everyone follows within a frame. Anyone can hold the laser pointer (a soft dot) or draw live; strokes appear for everyone as they're drawn and become saved notes only when someone presses Save. Anyone can ask for control; the driver hands it over with one click.

### How it works
- **Transport:** a Cloudflare Worker + Durable Object room whose id is a hash of the project's live key. Messages are sealed (XChaCha20-Poly1305), so the service never sees shot names or notes, and it keeps nothing.
  - **Built:** a separate Cerno review service (`service/`, review.forme.md) rather than a new room type in Atrium's relay, so the production Atrium relay isn't touched. The same service holds client links.
- **Messages are tiny:** `state {shot, version, playing, frame, rate, at}` from the driver on every change plus a heartbeat every second; `pointer {x, y}` throttled to 30 Hz; `stroke` points batched every 50 ms; `presence`.
- **Clock sync:** on joining, each person measures their offset to the driver with a few ping round trips (NTP-style, best of five). A follower computes where the driver is now: `frame + (now − at) × fps × rate`. Under one frame off: nothing. One to three frames: nudge playback speed by up to 3% until caught up (invisible). More: jump straight there.
- **Before playing:** everyone needs the proxy locally. Joining shows "3 of 4 ready" and starts downloading the session's shots. The driver can start anyway; anyone still downloading sees the poster frame and catches up.
- **Identity:** you type a name once. The project's live key is in `cerno-data/project.json`, so anyone with the folder can join. Making client links needs a verified email: **Built:** the app signs in through the Forme account service that Atrium's email-code sign-in runs (same email, one-time code) and the review service checks the attestation.

## 6. Where data lives

### The app folder
One visible folder at the root of the review folder, synced like everything else. Visible, not a dot-folder, because Atrium learned that dot-folders sync badly on some Drive setups.

```
Shots/                         the folder you opened
  sh010/
    sh010_anim_v001.mov        originals, never touched
    sh010_anim_v002.mov
  cerno-data/
    project.json               name, review lists, shot order (rewritten rarely, by one device at a time)
    media/<id>/                review.mp4, scrub.mp4, poster.jpg, strip.jpg, meta.json, claim-<device>.json
    notes/<device>.jsonl       each computer's notes, replies, edits, resolves, approvals; append-only
    notes/client-<share>.jsonl client notes, imported by the computer that made the share
    people/<device>.json       name, verified email, color, last-read marks are NOT here (device-only)
    AGENTS.md                  the file format, for AI agents (as Limn and Atrium do)
```

- `<id>` is a content hash (file size plus a hash of the first and last megabyte, then a full hash in the background), so a renamed or moved original keeps its proxy and notes. Locus already does the same.
- Notes are events: `note.add`, `note.edit`, `note.delete`, `note.reply`, `note.resolve`, `status.set`. Each is signed with the device key, like Atrium, and only the author can edit or delete their own note. The app merges all files in time order.
- Personal state (theme, Quiet mode, read marks, panel widths, keymap) stays on the device, never in the folder.

### Local cache (per computer)
Decoded frame cache and waveform data live in the app's cache directory and can be deleted at any time.

## 7. Client review links

### For the client
They open `review.forme.md/<id>` (link host open, see 12), type their name once, and see the same viewer, pared down: shot list, player with frame-accurate stepping, drawing, frame-pinned notes, version compare if you included more than one version, and an Approve / Request changes button. No install, no account, no Drive.

### For us
In the app: pick a review list or some shots, click Share, choose password, expiry (default 14 days) and whether downloads are allowed, and copy the link. Live sessions work with clients too, whoever starts. A link has its own room, so a client never sees the team's: the app listens in on its links' rooms, says when a client starts a session, and Session asks who can join: the team only, or the team and a client link. A session on a link is open to everyone on the team with the project open, and a running team session can let a link in (everyone in it comes along).

### How it works
- **Only proxies leave the folder.** The app uploads `review.mp4`, `scrub.mp4`, posters and the version's notes to Cloudflare **R2** through a small Worker. Originals stay on Drive.
- **End-to-end sealed:** files are encrypted in 1 MB chunks before upload, and the key rides in the link's `#fragment`, which browsers never send to a server. The Worker and R2 only ever hold ciphertext, keeping Atrium's rule that our servers can't see the work. The viewer decrypts with WebCrypto and feeds WebCodecs.
  - **Built:** files use AES-256-GCM through WebCrypto (fast in every browser; about 30 ms for 8 MB), text uses XChaCha20-Poly1305. Uploads go in 32 MiB parts (the Workers request limit is 100 MB). A password, if set, is mixed into the content key, so it's checked by decryption rather than by the server.
- **Client notes come back** through a Durable Object per share (also sealed). When the sharer's app is online it pulls them into `notes/client-<share>.jsonl`, tagged as client notes. A client note or approval can post straight into an Atrium channel through Forme pairing, so you see it right away.
- **Who can share:** only people signed in with the Forme email sign-in. **Built:** a cap of 20 GB and 31 days per link, and 50 GB for a project's links together (and for one person's); each link's Durable Object deletes its files and notes with an alarm when it expires (no daily job needed). The Share dialog shows how much is used.
- **Cost:** R2 has no download fees; storage is about $0.015 per GB-month after the free 10 GB. A busy month of 50 shares of 1 GB each stays under a dollar or two. The Worker and Durable Objects fit the plan the Atrium relay already runs on.
- **Later, if it grows:** this hosted part is the natural paid tier (more storage, longer links, custom domain for the studio).

## 8. Integrations

- **Limn:** right-click a note, "Make a Limn card": title from the note, the frame with its drawing as the card image, a link back to the frame. Goes through a Forme pairing note to Limn (Limn needs a small note inbox, as Atrium has).
- **Atrium:** "Post to channel" for a shot, a version or a share link, with a preview card. Approvals and client notes can post automatically to a channel picked once per project. Atrium also previews review links pasted in chat, as it does for Limn cards and Locus boards.
- **Locus:** "Send frame to Locus" saves a PNG of the frame (with or without drawings) into a board folder you pick. It's just a file, so Locus picks it up on its own.
- **Snapback:** overlap to decide (see 12). The drawing tools could be shared code.

## 9. Look and feel (forme-brand)

- Dark is the default theme here because review rooms are dark, but all six themes and Quiet mode work.
- Blue only for the playhead, the active tool, selection, focus and unread dots. Green for Approved, amber for Needs changes, as small dots, never fills.
- The frame sits on true neutral grey so judgment of color isn't skewed by tinted chrome.
- Text never under 11 px or over weight 600. Run `node scripts/check.mjs ../<repo>` from forme-brand before finishing visual work.

## 10. Tech stack

- Tauri 2 (Rust) + React/TypeScript, like Locus and Atrium.
- Rust: folder scan and watch, content ids, the ffmpeg sidecar queue, claim files, per-device note files (append-only, enforced in Rust as Atrium does), Forme pairing card.
- Web: player engine (mp4box.js + WebCodecs + WebGL), drawing layer, UI.
- Review service: **Built** as its own Worker (`service/`) with two Durable Objects (live rooms, link boxes) and an R2 bucket, rather than extending `atrium/relay`.
- Client viewer: a static app plus a Worker at the link host, sharing the player and drawing code with the desktop app through a small shared package.
- Release: app kit from forme-website (suite update key, forme.md download links, Mac build on the Studio), per the new-app playbook. Note that bundling ffmpeg adds about 30–60 MB to the installer.

## 11. Milestones

**0. Playback spike (about a week, throwaway code).** Make proxies from a real ProRes 4444 and a high-bitrate H.264 MOV on the Studio and on a Windows machine; measure encode speed. Play them with the WebCodecs engine in WKWebView and WebView2: frame-accurate stepping, J/K/L, scrub, 24 and 23.976 fps, audio sync. Decides webview versus native decode, and the GOP setting. Nothing ships until this passes.

**0.1 Review on your own folder.** Open a folder, shot list, automatic proxies with claim files, player, drawing, frame-pinned notes and replies, resolve, versions by name, per-device note files syncing through Drive or Dropbox, AGENTS.md. Released through the app kit.

**0.2 Compare and approve.** Wipe, side by side, onion skin, difference; statuses and approvals; review lists; earlier notes faded on new versions; export PDF and CSV; Atrium sign-in borrowed through pairing.

**0.3 Live sessions.** Relay live rooms, driver and followers, clock sync, laser pointer, live drawing, hand over control, readiness check.

**0.4 Client links.** Worker, R2, sealed uploads, browser viewer, client notes and approvals back into the app, passwords and expiry, live sessions with a client.

**0.5 Suite links.** Limn cards from notes, Atrium posts and previews, Locus frames. (Small pieces of this can land earlier.)

## 12. Open questions for Evan

1. ~~Name~~: decided, Cerno (Dec 20).
2. ~~Snapback overlap~~: decided (Dec 20). Snapback stays separate for now; fold it in later.
3. ~~Client link host~~: decided, `review.forme.md/s/<id>`.
4. ~~Sealed client links~~: decided, yes.
5. ~~Who needs Atrium?~~: decided, team members sign in through the Forme account service Atrium runs (email code). They don't need the Atrium app itself; only making links needs sign-in.

## 13. Not now

3D model review (SyncSketch has it), EXR and OCIO color pipelines, shot tracking and task management (that's Limn), editing or conforming, in-app video calls (use whatever call you already use), mobile apps.

## 14. Risks

- **Webview decode performance.** The biggest unknown, especially WebView2 on modest Windows laptops at 1080p. Milestone 0 exists for this; native decode is the fallback.
- **ffmpeg licensing and size.** Stay LGPL with hardware encoders and OpenH264; never ship x264. Adds tens of MB to the installer.
- **Proxy wait for the first viewer.** 10–30 s per shot on a Mac, longer on Windows in software. The shot shows at once with a clear "being prepared" state.
- **Drive online-only folders.** Followers must download proxies before a session; the readiness check makes that visible instead of a stutter.
- **Color differences** between WKWebView and WebView2. Tag proxies explicitly and test both in milestone 0.
- **Frame-rate edge cases:** 23.976, 29.97 drop-frame timecode, variable frame rate phone footage (conformed to constant rate in the proxy, noted in meta.json).
- **Abuse of share storage.** Only signed-in team members can upload; per-workspace caps; links expire.

## 15. Names

Latin-rooted, short, calm, in the family of Forme, Limn, Locus and Atrium. A quick search found no review or video tool using any of them; as `<name>.forme.md` subdomains there is no domain to buy.

| Name | Meaning | Notes |
|---|---|---|
| **Cerno** (recommended) | "I see clearly, I decide" | Covers both watching and approving. Five letters like Limn and Locus. Pronunciation may vary (SER-no). |
| Vide | "See!" (as in "vide supra") | Shortest, echoes video. Can be misread as "vid" or "sous vide". |
| Glossa | A note in the margin, root of "gloss" | About the notes more than the watching. |
| Specta | "Watch!", root of spectator | Clear meaning, a little louder than the others. |
| Signa | Marks, signs | The marks you draw on a frame; less clearly about video. |

## 16. Decisions so far

- Dec 20: folder-based on Drive or Dropbox like Locus; originals never touched (Evan agreed in chat).
- Dec 20: transcode locally to review proxies on the computer that adds a file; no server transcode for the team (agreed).
- Dec 20: live sessions send playback messages over the relay; nobody streams video (agreed).
- Dec 20: clients get a browser link with uploaded proxies; R2 plus the relay is the one hosted piece (agreed).
- Dec 20: name is **Cerno** (Evan picked it from the shortlist). Repo and site later: evanviera/cerno, cerno.forme.md.
- Dec 20: Snapback stays separate for now; client links at review.forme.md; links sealed end to end; sign-in through the Forme account service (Evan agreed to all of Claude's leanings and asked to build every milestone).

## 17. What changed while building (Dec 20)

- **Separate review service.** Live rooms and client links run in their own Worker (`cerno-review`, review.forme.md) instead of a new room type in Atrium's relay, so building Cerno never risks the Atrium relay people already use. It reuses Atrium's account service only to check sign-in attestations.
- **AES-GCM for files.** Pure-JS XChaCha sealed only about 20 MB/s; WebCrypto AES-256-GCM is over 250 MB/s in every browser. Text stays XChaCha.
- **Uploads in 32 MiB parts** because of the Workers request size limit. Each link's Durable Object keeps its record and sealed notes and deletes everything with an alarm when the link expires.
- **Playback is WebCodecs in the webview, drawn to a 2D canvas** (not WebGL). It's simpler and fast enough for one 1080p frame at a time. Milestone 0 is the engine in `src/player/` plus exact-frame tests (Playwright checks every frame of a frame-numbered chart). The real-hardware part (ProRes 4444 on the Studio, WebView2 on a modest Windows laptop) still needs a person; see the roadmap.
- **ffmpeg:** built from source as LGPL with VideoToolbox on the Mac; LGPL BtbN build on Windows. The encoder is chosen at launch by testing each candidate (VideoToolbox, NVENC, QuickSync, AMF, Media Foundation, x264, OpenH264).
- **Built later (0.4):** drawing hold for N frames and ghosts, eraser and move tools, the "3 of 4 ready" check before a session, links that stream feature-length cuts, a storage cap per project, Atrium and Limn handling Cerno's notes.
