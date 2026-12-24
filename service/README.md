# Cerno review service

The one hosted piece of Cerno, at **review.forme.md**. It never sees the work: files and notes arrive sealed, and the key lives only in each link's `#fragment`. The one exception is a delivery whose sender chose a plain link.

- `/live/<room>`: live sessions. One Durable Object per room forwards sealed messages between the people in it and keeps nothing (WebSocket hibernation, so idle rooms cost nothing).
- `/api/shares/...`: client links. One Durable Object per link holds its record, its sealed notes, and how often it was opened (a count and the last time, nothing about who). Files go in R2 under `<link id>/<file>/<part>`. Each link deletes itself with an alarm when it expires, or a day after its upload stopped halfway. Files are served by byte range, so a client's browser plays a feature while it downloads.
- Deliveries (`delivery.ts`): files to download rather than review, on the same links. A folder is one file here: its zip. `/d/<id>` is their page. When the sender allows download tools, `/get/<id>/<n>/<name>` serves a file as it is, unsealed; the runtime pipes the parts together, so it takes almost no CPU time.
- Storage: one `Ledger` Durable Object per project and per person adds up what their links hold and refuses a new one past the cap (`TEAM_CAP_GB` in `wrangler.toml`).
- `/s/<id>`: the client viewer page, served from `../dist-viewer` (built by `npm run build:viewer`).
- Sign-in: making a link needs an attestation from the Forme account service (Atrium's email-code sign-in at `ACCOUNTS_URL`). The Worker fetches that service's public key from `/auth/key`. A Worker can fetch another Worker on the same zone because the relay runs on a Custom Domain.

The protocol is in `docs/format.md`. `core.ts` holds the API and is shared by the Worker (`worker.ts`) and the local server (`dev-server.ts`), so the tests in `tests/unit/service.test.ts` cover both.

## Run locally

```sh
npm run build:viewer
npm run dev:service          # http://127.0.0.1:8790, links kept in memory
```

Set `ACCOUNTS_KEY=<hex public key>` to require sign-in locally. Without it, anyone can make links (development only).

## Deploy (needs Evan's go-ahead)

From the Mac Studio, in a checkout of this repo, signed in to the Cloudflare account that runs atrium-relay.forme.md (`npx wrangler login`; the OAuth page needs a click on Allow within about 2 minutes):

```sh
npm ci
npm run build:viewer
cd service
npx wrangler@4 r2 bucket create cerno-review   # once
npx wrangler@4 deploy
curl https://review.forme.md/api/config        # → {"signIn":true,"maxLink":21474836480}
```

- `wrangler.toml` holds the `review.forme.md` custom domain, so every deploy keeps it. Cloudflare makes the DNS record. Don't add a CNAME for `review` by hand, because a Custom Domain can't be created over one.
- Enabling R2 on the account may ask for a card on file, even inside the free tier (10 GB stored, no download fees).
- Durable Objects (SQLite) and alarms work on the free Workers plan, the same plan the Atrium relay uses.
- Optional: pin the account service's public key with `ACCOUNTS_KEY` in `[vars]`. It's public, not a secret. Then link-making doesn't depend on fetching it.
- R2 storage costs about $0.015 per GB a month past the free 10 GB, so a project that fills its 50 GB costs about $0.75 a month. Downloads are free.
- Deploy the service before an app release that needs it. Older apps keep working with a newer service.
- Roll back with `npx wrangler@4 rollback` in `service/`.

## Limits

20 GB and 31 days per link, 50 GB for all of a project's links together (and for all of one person's), files in 32 MiB parts (the Workers request limit is 100 MB), 2000 notes of up to 64 KB per link, 64 people per live room, live messages up to 32 KB.
