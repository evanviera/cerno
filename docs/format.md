# Cerno formats

Three places hold Cerno's data: the review folder (`cerno-data/`), the review service (sealed client links and live rooms), and the Forme pairing folder on each computer (`docs/forme-pairing.md`). When the folder or event format changes, update `AGENTS_MD` in `src/lib/folder.ts` too and bump `FORMAT_VERSION`.

## The review folder

The AGENTS.md that Cerno writes into every `cerno-data/` folder is the reference for the layout, the events and drawings. Its source is `AGENTS_MD` in `src/lib/folder.ts`. In short:

```
<review folder>/
  sh010/sh010_anim_v001.mov      originals, never touched
  cerno-data/
    project.json                 { format, id, name, live, createdAt, createdBy? }
    AGENTS.md
    media/<id16>/                review.mp4, scrub.mp4, audio.m4a, wave.bin, poster.jpg, strip.jpg, still.jpg, meta.json, claim-<device16>.json
    notes/<pub16>.jsonl          one computer's signed events, append only
    notes/client-<share16>.jsonl a client link's events, copied in by the computer that made the link
```

- `meta.json` is written last, so a folder with `meta.json` has a complete set of review copies.
- `review.mp4` is H.264 up to 1920 px wide at about 0.2 bits per pixel per frame (about 10 Mbit/s for 1080p at 24 fps), GOP 12, no B-frames, with AAC sound. `scrub.mp4` is 640 px wide, all keyframes, about 2 Mbit/s, the same frames as the review copy; items longer than 20 minutes get a 384 px one at about 0.6 Mbit/s (about 430 MB for a 97-minute cut). Copies made by 0.1.1 have none past 20 minutes (`"scrub": false` in meta.json); a computer that has the review copy on disk makes one from it later, under a claim, and then drops the field from meta.json (format 3). `audio.m4a` is the sound on its own (`"audio": "audio.m4a"`), so a long item streams its sound instead of decoding it all into memory. Copies made by 0.1.0 have neither field.
- Color: every movie copy is Rec. 709, limited range, and tagged so; every JPEG is Rec. 601, full range, as JPEG is. A source that doesn't say what it holds is taken as Rec. 709 when it's HD and Rec. 601 when it's SD. `"color": "bt709"` in meta.json (since 0.4) says a copy follows this. Copies made before could be off (image sequences, and movies that aren't tagged Rec. 709 in every frame), so a computer with the original on disk checks each one, under a claim, and makes it again if needed, with the same frames.
- `wave.bin` is the sound's waveform for the timeline (`"wave": true` in meta.json, format 4): one byte per bucket, the square root of the bucket's peak level scaled to 0–255, buckets spread evenly over the item at 50 a second (at least 512, at most 8192). It's read from 4 kHz mono, so it's small (8 KB at most). Copies made before 0.2 have none; a computer that has the review copy or audio.m4a on disk adds one later, under a claim.
- meta.json's `source` is `{ name, size, path, mtime, hash }` (`mtime` and `hash` since format 6; see Content ids). A computer where the original is online only (Drive's streaming mode) can't read it for its id, so it looks for a meta.json with the same `path` and `size` (or `name` and `size`, if the file moved) and plays those copies. The player reads review copies a GOP at a time (byte ranges through `cmedia://`), so a feature-length cut never sits in memory.
- A claim is refreshed every 30 seconds while ffmpeg runs and counts as stale after 3 minutes. Another computer takes over only a stale claim, and only for a file it has locally.
- `project.json` is written when someone sets the folder up (never just by opening it). After that only `name` changes, when someone renames the project for everyone (`folders::rename`). `createdBy` (format 7) is the name of the person who set it up.
- Rust refuses writes outside `cerno-data/`, refuses to replace `project.json`, and appends only to this computer's own notes file.

### Shots and versions

Nothing in the folder says which files are versions of one shot, so Cerno works it out, on each computer, from three things: the name, the folders and the running time. Names are read in `src/lib/names.ts`, files are grouped in `src/lib/versions.ts` (`groupFiles` in `src/lib/shots.ts` first gathers image sequences), and `tests/unit/versions.test.ts` has an example of every rule.

**The name.** `sh010_anim_v003.mov`, `sh010 anim v3.mp4` and `sh010_anim.v003.mov` are all version 3 of `sh010_anim`. The first version in a name counts. Dates (`2026-12-15`, `20261215`, `261215`), sizes, codecs, `final`, `approved` and the like aren't part of the shot. A second number makes a point version (`v70_Reel_01_v09` is 70.9 of that reel). Labels keep the name's own digits (`v69`, `v003`).

**Words after the version** (`v56_Harbor`, `v004_brighter`, `v70_Reel_01`) are either a remark on that version or a different thing:

- A reel, part, episode, scene or shot number is always its own item: `Cut · Reel 01`.
- If another file has the same version (`v55`, `v55_ENDING_B`), it's its own item, unless the two run exactly as long.
- Otherwise the running times decide: about as long as the versions next to it is a remark, anything else is its own item.
- No running time yet (an online-only file): its own item, and Cerno asks, right under it in the list ("A version of sh080_anim?").

**The folders.** The same name in another folder is the same shot, so versions are found across delivery folders (`2026-12-18/`, `to client/`, `batch 012/`). Folders keep files apart when they name another shot or episode (`ep101/sh010_comp`, `ep102/sh010_comp`), another department the name doesn't mention (`sh010/anim/`, `sh010/comp/`), or when the name alone says too little (`sh010/comp_v001`, `sh020/comp_v001`). A `v003/` folder gives its version to what's inside. When two shots end up with the same name, the folder that tells them apart is added to it (`sh010_comp · ep101`).

**The running time.** A clip less than a quarter as long as the cut, and at least a minute shorter, isn't a version of it, whatever its name: it's listed as `Cut · clip`.

**Copies.** The same file (same content id) in several places is listed once, unless the names give two different shots. **Dates** stand in for versions when there are no numbers (`Trailer_240624`, `Trailer_240628`), and screen recordings are never versions of each other. Numbered images (`comp.0001.png` … `comp.0120.png`) make one sequence when the numbers follow on; `key_v001.png`, `key_v002.png` are versions. EXR files are listed, but ffmpeg's color handling for them is basic (no OCIO).

**Corrections** (format 5) are events, so the whole team gets them, and they always win over the rules. Files are never renamed or moved for them.

- `group { list: { id, name, items } }`: these files belong to shot `id`. An item is a media id, or `name:<trail>` for every file named that way, now and later. A media id beats a trail; the latest event about an item stands; an empty `id` puts the items back to automatic. An `id` starting with `own:` is a shot someone made by separating a file, and `name` is what it's called.
- `number { media, text }`: this version's number, `12` or `12.2`; empty for the one in its name.

A trail is `<folder scope>/<name words>|<words after the version>`, for example `/sh010_anim|brighter`. Apps before 0.3 ignore both events and group files their own way; notes, statuses and lists aren't affected, because they're about the file's content id, not its shot.

### Review lists

A `list` event holds a whole review list: `{ id, name, items, was? }`, `items` in the order they're watched (`src/lib/lists.ts`, `tests/unit/lists.test.ts`).

- An item is a media id. A file that's online only and that nobody has prepared has no id yet, so it's named by its place, `path:<file in the folder>` (since format 8), and gets its id the next time someone changes the list. If the file moves first, its review copies' `source.path` still finds it.
- `was` (format 8) is the name and items the author saw. When the list changed meanwhile, both changes count: what each person added stays, what each removed goes. Events without it (before format 8) replace the list, and the latest wins.
- Empty items are dropped. Apps before 0.8 added every file without an id as `""`, which then matched all of them.
- Apps before 0.8 show a list's `path:` items in its count but not in the list.
- `unlist` deletes a list; a later `list` event brings it back (Undo).

### Content ids

The id is 16 hex characters of xxh3 over the file size, the first MiB and the last MiB. For a sequence it covers the frame count and the first and last frames. Renaming or moving a file keeps its id, so its notes and review copies follow it.

Two files that differ only in the middle get the same id that way: a sequence with a few frames rendered again, or an export that happens to be as big as the last one. So (format 6):

- The computer that makes the review copies records which file they're of: its date (`source.mtime`) and a hash of all of it (`source.hash`: 32 hex of xxh3-128 over the bytes, or for a sequence over each frame's size as a little-endian u64 and then its bytes). Sources over 8 GB get their hash later, if another file needs comparing with them; so do copies made before 0.4, if the file they were made from is still there and no newer than they are.
- A file with an id whose copies were made from exactly it (same path, size and date) needs nothing more. Any other one is read through once, in the background, while no review copies are being made. If its hash isn't `source.hash`, its id becomes 16 hex of xxh3 over `cerno-split:<id>:<its hash>`, so it gets its own review copies and notes, and every computer works out the same id for it.
- Each computer remembers hashes by path, size and date (`hashes.json` in its config folder), so a file is read through once. Online-only files never are.

## Client links

A link is `https://review.forme.md/s/<id>#<key>`. `<key>` is 32 random bytes in hex. Browsers never send the `#fragment` to a server.

| Derived from the key | How | Used for |
|---|---|---|
| link id | first 16 chars of base64url(sha256("cerno-share:" + key)) | the service's name for the link |
| content key | HKDF-SHA256(key, salt = password or "", info "cerno-content-v1") | seals the manifest and files |
| notes key | HKDF-SHA256(key, info "cerno-notes-v1") | seals notes in both directions |
| live room | first 32 hex of sha256("cerno-live:" + key) | live sessions with the client |

A wrong password gives the wrong content key, so the manifest won't open. The service never checks passwords.

### Sealed files

AES-256-GCM in 1 MiB chunks: `"CRN1"`, an 8-byte random nonce base, a u32 chunk size, a u64 plain length, then each chunk's ciphertext with its 16-byte tag. A chunk's nonce is the base followed by its u32 index. Its additional data is `<name>:<index>:<1 if last else 0>`, so chunks can't be reordered, cut short or swapped between files.

Chunk `i` starts at byte `24 + i × (1 MiB + 16)`, so any stretch of a file can be fetched and opened on its own. The client's browser reads long copies that way (`src/lib/sealedSource.ts`): the first chunk, then a few chunks at a time around the playhead. Sound over five minutes long plays from `audio.m4a` the same way (`src/player/segments.ts`).

Files are named `manifest` and `<media id>.<file>` (for example `3f9c0a7e12b45d68.review.mp4`). The manifest is JSON:

```json
{ "format": 1, "title": "sh010, sh020", "from": "Evan", "createdAt": 1766200000000, "downloads": false,
  "items": [{ "id": "<media id>", "shot": "sh010", "label": "v003", "name": "sh010_anim_v003.mov", "kind": "movie", "meta": { }, "files": ["review.mp4", "audio.m4a", "scrub.mp4", "poster.jpg", "strip.jpg"] }],
  "notes": [] }
```

`notes` holds the team's events on those versions if the sharer chose to include them. `meta` is the version's meta.json with only the original's name and size under `source`: where it is on the team's drive stays with the team.

### Notes through a link

Notes are the same signed events as in the folder, sealed with the notes key. A client's browser makes its own key (kept in its localStorage) and may only add `note`, `reply`, `edit`, `delete` and `status` events about the shared media, each marked `client: true` (`clientAllowed` in `src/lib/share.ts`). The computer that made the link:

- pulls new client events every 20 seconds into `notes/client-<share16>.jsonl`, and
- pushes the team's newer events back with its owner token. If the team's notes weren't included in the link, it pushes only events about the client's own notes (replies, edits, resolves).

## Deliveries

Files handed to a client to download, with nothing to review ("Send files"). They use the same links, keys, sealing and storage as client links. What differs:

- The link is `https://review.forme.md/d/<id>#<key>`.
- Files are `data.0`, `data.1`… in the order of the manifest, which is sealed with the content key: `{ "format": 1, "title", "from", "note", "createdAt", "plain": false, "files": [{ "name", "size", "folder"? }] }`.
- A folder goes as one file, a zip named after it, and `folder` says how many files are in it. The app makes the zip as it reads it and never writes it anywhere. Files are stored as they are (no compression), each record carries its checksum, and it's zip64 past 4 GB, so any unzip tool opens it. Hidden files, `Thumbs.db`, `desktop.ini` and the folders `cerno-data` and `atrium-data` are left out, and so are empty folders.
- Each part holds 31 whole chunks (31 MiB; the first also has the header), so a part can be sealed, sent and fetched on its own, in any order. The sender picks each file's nonce base once and keeps it, so a part sent again is the same bytes. The app stops if the file's size or date changed since it was picked.
- The client's page writes each checked chunk to the browser's private storage (`delivery-<id>/data.<n>`) and marks it in `data.<n>.here`, one byte per chunk. Where the browser can write into a folder (Chrome, Edge), a folder's files go straight into a new folder where the client chose, and which ones are in place is kept in IndexedDB (`cerno-deliveries`); files from 256 MB are gathered in the private storage first (`data.<n>.<i>`), so they carry on too. For anything else it hands the finished file to the browser's downloads, and clears its own copy on a later visit.
- With "Allow download tools" on, the files aren't sealed, the service knows their names, and each also has a plain link, `/get/<id>/<n>/<name>`. Such a delivery can't have a password.
- Deliveries are kept on the computer that sent them, not in the review folder.

## Review service API

Base URL `https://review.forme.md` (`service/`). Everything is JSON except files.

| Request | Who | What |
|---|---|---|
| `GET /api/config` | anyone | `{ signIn, maxLink }`: whether making links needs sign-in, and the most one link may hold (bytes) |
| `POST /api/shares` | signed-in device | `{ id, expires, downloads, password, size, team, att, device, at, sig }` → `{ token }`. `sig` is the device's Ed25519 signature of sha256(`cerno-share:<id>:<expires>:<size>:<at>`). `att` is the Forme account attestation for the device. `team` is the project (see Storage). Up to 20 GB and 31 days. For a delivery also `kind: "delivery"`, and `plain: [names]` for plain links. 507 when the project's or the person's links are at their cap. |
| `POST /api/usage` | signed-in device | `{ team, att, device, at, sig }` → `{ used, cap }`, in bytes. `sig` is over sha256(`cerno-usage:<team>:<at>`). |
| `PUT /api/shares/<id>/files/<name>?part=<n>` | owner (Bearer token) | a 32 MiB part of a sealed file, in order (the last part may be sent again). A delivery's parts come in any order. |
| `POST /api/shares/<id>/ready` | owner | finishes the upload; the link opens from now on. 409 if a delivery isn't all there. |
| `GET /api/shares/<id>` | anyone | `{ id, expires, password, downloads, ready, files: [{ name, size }] }` |
| `GET /api/shares/<id>` | owner | `{ id, expires, ready, parts: { name: [size, …] }, got }`, also before it's ready. A part that isn't there is 0. `got` is how often a client had every file, and when last. |
| `POST /api/shares/<id>/got` | anyone | a client's browser has every file of a delivery; only counted |
| `GET /get/<id>/<n>/<name>` | anyone | file n of a plain delivery, as an attachment, with `Range`, `If-Range` and `HEAD` |
| `GET /d/<id>` | anyone | the delivery's download page |
| `GET /api/shares/<id>/files/<name>` | anyone | the sealed file, or the part of it a `Range` header asks for (206, 416 past the end) |
| `POST /api/shares/<id>/notes` | anyone | `{ box }`, one sealed event, up to 64 KB and 2000 per link. With the owner's token it's marked `team`. |
| `GET /api/shares/<id>/notes?after=<seq>` | anyone | `{ notes: [{ seq, box, team? }] }` |
| `POST /api/shares/<id>/opens` | anyone | a client's browser opened the link (once per 30 minutes; after the password, if it has one) |
| `GET /api/shares/<id>/opens` | the project's team, or the owner | `{ opens: { count, last, partial? } }`, with `team` or the owner's token as the Bearer. `null`: the link is from before openings were counted; `partial`: counting began after it was made. Nothing is kept about who opened it. |
| `DELETE /api/shares/<id>` | owner | deletes the link, its files and notes now |
| `GET /live/<room>` | anyone | WebSocket: every sealed message is forwarded to the room's other sockets; nothing is kept; up to 64 people |
| `GET /s/<id>` | anyone | the client viewer page |

An expired link answers 410 and its Durable Object deletes the record, notes and R2 files with an alarm. So does a link whose upload stopped halfway, a day after its last part.

### Storage

A project's links may hold 50 GB together, and so may one person's across projects. A link's size is set aside when it's made and given back when it's taken down or expires. `team` is the first 32 hex of sha256("cerno-team:" + the project's `live` key): the service can tell that two links are from one project, not which project it is. One `Ledger` Durable Object per project and per person keeps `{ link: [bytes, until] }`; a link that's a day past its end no longer counts even if nobody said it's gone.

## Live messages

Sealed text over `/live/<room>` with a key from HKDF(project or link key, info "cerno-live-v1"). The room is the project's `live` key from `project.json`, or a link's key. The app also listens in on the rooms of the project's links (the latest 20) without sending anything, and only takes part in one while in a session there. That makes a link's room the place where team and client meet: teammates hear the leader there and are asked to join, and followers go along when their leader (the same `peer`) turns up leading in a link's room right after ending a session. Messages (`src/lib/live.ts`):

- `here` (presence every few seconds: name, color, desktop or web, session, driving), `bye`. In a session the leader's also names what it's about (`items`: the media ids of the open review list, or of the version on screen), and everyone's says how much of it they can play now (`ready`: `{ have, of, pct }`), which makes "3 of 4 ready"
- `state` from the driver on every change and every second: `{ session, shot, media, frame, playing, rate, at }`
- `ping` and `pong` for clock sync (best of five round trips)
- `pointer` (laser, about 30 per second), `stroke` (live drawing), `sheet` (finished strokes not saved yet, from number `from` on)
- `ask`, `give` (hand over control), `end`

A follower works out where the driver is now as `frame + (now − at) × fps × rate`. Under one frame off it does nothing. Up to three frames off it changes speed by at most 3%. Further off, it jumps.

Joining or starting a session gets its review copies onto this computer first: copies still to be made here go to the front of the line, and online-only ones are downloaded, the version on screen before the rest. The leader can start anyway; whoever is still waiting sees the poster frame, then catches up.
