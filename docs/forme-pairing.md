# Forme pairing

Forme apps on the same computer find each other without any setup, so one can
hand work to another. The first use: Limn card updates post to an Atrium
channel through your own Atrium, as you, with the right people tagged. The
second: Atrium previews Locus board links from Locus's card. The third: Cerno
posts frames and client links to Atrium and makes Limn cards from review
notes. This file is the same in the Limn, Atrium, Locus and Cerno repos;
change them together.

## Rules

- **One computer only.** Apps never talk across computers. Atrium is the one
  link between people; other apps reach teammates through your own Atrium.
- **No keys, no message text.** Cards and notes hold names, ids and paths.
  Atrium writes and signs every message itself.
- **Each app writes only its own card** and only notes addressed to another
  app. The receiving app deletes a note once it's handled.
- **Opt in per Limn workspace.** A vault posts nothing until someone picks an
  Atrium channel in that vault's Limn Settings. The choice is saved in the
  vault, so it reaches everyone who shares it and never touches personal vaults.

## Where

`Forme/` in the system's app-data folder (what Tauri calls `data_dir`):

- macOS: `~/Library/Application Support/Forme/`
- Windows: `%APPDATA%\Forme\`
- Linux: `~/.local/share/Forme/`

```
Forme/
  apps/<app>.json          each app's card ("here I am"), rewritten whole
  notes/<app>/<name>.json  notes for <app>, one file each
  files/<name>             pictures a note points to (Cerno: a frame for a Limn card)
```

App names are lowercase letters (`limn`, `atrium`, `locus`, `cerno`). Note names are
`[A-Za-z0-9_-]{1,80}.json`, sortable by time (Limn uses
`<ms>-<random>.json`), written to a dot-file first and renamed into place.
Cards are at most 1 MB and notes 64 KB.

## Limn's card (`apps/limn.json`)

```json
{
  "app": "limn",
  "format": 1,
  "vaults": [
    {
      "id": "workspace_mbx2k9q1a7f3kd",
      "name": "Studio",
      "path": "/Users/evan/Google Drive/Studio",
      "me": { "id": "member_abc", "name": "Evan", "email": "evan@example.com" },
      "atrium": { "workspace": "<Atrium workspace id>", "channel": "general" },
      "boards": [{ "id": "board_mbx2k9q1a7f3kd", "name": "Edit" }]
    }
  ]
}
```

Every vault Limn has open on this computer. `id` is the vault's stable id
(`workspaceId` in its `settings.json`; empty until it's linked). `me` is who
you picked yourself to be in that vault (or null). `atrium` is the channel the
vault's settings link it to (or null). Atrium reads `path` for live card
previews and `me` to tell the team "in this vault I'm Evan" once. A person may
carry an optional `email` (the member's email in Limn's Members settings).
`boards` (Limn 1.2+) are the vault's boards in sidebar order, for Cerno to offer; a
vault that hasn't been on screen since the update has none yet.

## Atrium's card (`apps/atrium.json`)

```json
{
  "app": "atrium",
  "format": 1,
  "workspaces": [
    {
      "id": "<workspace id>",
      "name": "Studio",
      "channels": [{ "id": "general", "name": "general" }],
      "email": "evan@example.com"
    }
  ]
}
```

Limn's Settings lists these to pick a channel. Channels are known for
workspaces opened on this computer. `email` is the address you signed in to
that workspace with, present only once the relay has verified it.

Sharing your Atrium sign-in with Limn: when you haven't picked who you are in
a vault, Limn picks the member whose `email` matches your Atrium email (the
linked workspace's email first, else the one email all your workspaces share).
It never overrides a choice you made. Limn has no sign-in of its own.

## Locus's card (`apps/locus.json`)

```json
{
  "app": "locus",
  "format": 1,
  "boards": [
    { "id": "board_3f9c0a7e12b45d68", "name": "Pre-production", "path": "/Users/evan/Google Drive/Pre-production" }
  ]
}
```

The boards Locus has opened on this computer, most recent first (up to 40;
boards whose folder is gone drop off). `id` is the board's stable id, kept in
the board folder's `.locus/id.json` and written once by the first computer
that opens it, so it's the same for everyone sharing the folder. A board link
is `locus://board/<id>?folder=<path inside the board>`, or the web form
`https://forme.md/open/locus/board/<id>?folder=…`. Locus opens a link by
finding the id here and checking it against that folder's `.locus/id.json`.
Atrium does the same to preview a board link (name, image count, thumbnails
from the board's shared previews in `.locus/thumbs/`).

## A Limn note (`notes/atrium/<name>.json`)

```json
{
  "format": 1,
  "from": "limn",
  "vault": "workspace_mbx2k9q1a7f3kd",
  "workspace": "<Atrium workspace id>",
  "channel": "general",
  "event": "assigned",
  "card": "card_mbx2k9q1a7f3kd",
  "by": { "id": "member_abc", "name": "Evan", "email": "evan@example.com" },
  "people": [{ "id": "member_def", "name": "Maya", "email": "maya@example.com" }],
  "detail": "",
  "at": 1765843200000
}
```

`event` is `assigned` (people = the assignees), `completed`, `step` (detail =
the step), `moved` (detail = the list) or `mention` (people = who was
@mentioned, detail = the comment). `at` is milliseconds.

Atrium posts a note only when: it's under a day old; its workspace is the one
open (otherwise it waits, or is dropped if Atrium doesn't have that
workspace); Limn's card lists the vault linked to exactly that workspace and
channel; the channel exists; and the card file (`cards/<id>.md`) is in the
vault. The text comes from the card file's title, not the note. The message
carries `["via", "limn"]` and a `["p", person]` per tagged person.

Tagging, in order: a Limn member's `email` matches exactly one person's
signed-in (relay-verified) Atrium email; or `["limn", vault, member]` on that
person's own profile (their Atrium adds it from their Limn's card); or,
failing that, one Atrium name that matches.

## Cerno

Cerno is the review app.

### Cerno's card (`apps/cerno.json`)

```json
{
  "app": "cerno",
  "format": 1,
  "projects": [
    { "id": "project_3f9c0a7e12b45d68", "name": "Shots", "path": "/Users/evan/Google Drive/Shots" }
  ]
}
```

The review folders Cerno has opened on this computer, most recent first (up
to 40). `id` comes from the folder's `cerno-data/project.json`, written once
by the first computer that opens it, so it's the same for everyone. A link to
a frame is `cerno://open/<project id>/<media id>?frame=<n>` (frame 0-based,
shown +1), or the web form
`https://forme.md/open/cerno/<project id>/<media id>?frame=<n>`, which opens
the app from a browser. Cerno opens it by finding the project here. Atrium
does the same to preview one: the shot's name, length and poster, from
`cerno-data/media/<media>/meta.json` and `poster.jpg` only.

### A Cerno note for Atrium (`notes/atrium/<name>.json`)

```json
{
  "format": 1,
  "from": "cerno",
  "project": "project_3f9c0a7e12b45d68",
  "workspace": "<Atrium workspace id>",
  "channel": "general",
  "event": "link",
  "media": "3f9c0a7e12b45d68",
  "more": 0,
  "frame": 112,
  "url": "https://review.forme.md/s/…#…",
  "link": "cerno://open/project_3f9c0a7e12b45d68/3f9c0a7e12b45d68?frame=112",
  "by": { "name": "Evan", "email": "evan@example.com" },
  "at": 1766200000000
}
```

`event` is `link` (look at this frame), `approved`, `share` (a client link,
in `url`; `media` is its first item and `more` how many others it holds) or
`client-note` (a client left notes). Cerno sends `link` and `share` today,
only when you ask it to, and remembers the channel you picked once per
project, on this computer.

Atrium (0.6+) posts a note only when: it's under a day old; its workspace is
the one open (otherwise it waits, or is dropped if Atrium doesn't have that
workspace); the channel exists; and Cerno's card lists the project. Atrium
writes the text itself from `event` and the version's name in
`<project path>/cerno-data/media/<media>/meta.json` (`source`), never from
free text in the note. A `url` is posted only if it starts with
`https://review.forme.md/s/`. The message carries `["via", "cerno"]`.

### A Cerno note for Limn (`notes/limn/<name>.json`)

```json
{
  "format": 1,
  "from": "cerno",
  "event": "card",
  "vault": "workspace_mbx2k9q1a7f3kd",
  "path": "/Users/evan/Google Drive/Studio",
  "board": "board_mbx2k9q1a7f3kd",
  "title": "sh010 v003, frame 113: Lift the shadows here",
  "text": "Lift the shadows here",
  "image": "1766200000000-k3j2h1g0.png",
  "link": "cerno://open/project_3f9c0a7e12b45d68/3f9c0a7e12b45d68?frame=112",
  "by": { "name": "Evan", "email": "evan@example.com" },
  "at": 1766200000000
}
```

Make a card from a review note. `path` is the vault's path on Limn's card,
which finds it even when it has no `id` yet (notes from Cerno before 0.4 have
only `vault`). `board` is one of the vault's `boards`; without it, or when
it's gone, the card goes on the vault's first board. `image` names a PNG in
`Forme/files/` (the frame with the note's drawing).

Limn (1.2+) makes the card in the first list of that board, with the image
attached and the web link in its notes, then deletes the note and the image.
The card's id comes from the note's name, so a note handled twice makes one
card. The vault must be open in Limn; a note for one that isn't waits, up to
30 days. Making a card is something you ask for each time, so a vault doesn't
have to be linked to anything first.

### Frames for Locus

No note: "Send to Locus" writes a PNG into `<board path>/From Cerno/`, picked
from Locus's card. Locus sees it like any other new file.
