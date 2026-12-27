# Deploying Commandery

Commandery ships as **one container**: the Node server (HTTP + WebSocket), the built web app and the generated card data.
State is one **SQLite** file (WAL mode) on a persistent volume at `/data`. That is the right shape for a friends-scale launch:
**one instance, one volume**. Do not run two instances against the same database.

> **Scaling note (not implemented).** Games live in the memory of the one server process and SQLite is a single file, so the app cannot
> be scaled horizontally yet. Multi-instance scale needs Postgres (shared state), sticky/sharded game rooms and a shared lobby. That is a later
> roadmap step. Capacity has not been load-tested: size for friends-scale (tens of concurrent players) and measure before promising more.

Legend used below: **[verified]** = exercised in the build sandbox; **[unverified]** = could not be run there (no Docker daemon, no hosting accounts,
no outbound access beyond npm and GitHub). Treat every [unverified] item as "check on first deploy".

## What was verified in the sandbox

| Check | Result |
|---|---|
| Build steps of the Dockerfile run in a clean copy (fresh `npm ci`, Forge fetched from GitHub at the pinned SHA through `scripts/fetch-forge.sh` in 6 s, `build:cards`, `build`, coverage, `npm prune --omit=dev`, runtime tree assembled) | [verified] |
| Pruned runtime tree is 105 MB; server boots from it with `NODE_ENV=production`, real engine, 34,482 cards, `/health` = 200 | [verified] |
| Full UI game vs 3 bots (existing Playwright script, 400 steps, reached turn 26, no page errors) against the production-mode instance on another port | [verified] |
| SIGTERM with a running game: players get the "server restarting" chat line and a `1001` close, `/health` flips to 503, a final DB backup is written, process exits 0; the next boot brings the game back (`e2e/tests/restart.spec.ts`, also with SIGKILL) | [verified] |
| Online backup (`node:sqlite` `backup()`): consistent, integrity-checked, thinned and compressed; restoring a snapshot and booting from it | [verified] |
| `docker-entrypoint.sh`: fixes ownership of a root-owned volume then drops to uid `node`; one-shot `RESTORE_FROM` | [verified] (shell, outside Docker) |
| `docker compose config` on `deploy/compose/docker-compose.yml`; YAML/TOML syntax of `render.yaml`, `fly.toml`, `ci.yml` | [verified] (syntax only) |
| `docker build`, `HEALTHCHECK`, image size, `fly deploy`, Render blueprint, Caddy certificate issuance, GitHub Actions run | [unverified] |

Idle memory of the real engine with the full card database is about **320-430 MB RSS**, hence 1 GB machines in the provided configs.

## Configuration reference (deploy-relevant)

The full list is in `apps/server/README.md`. Defaults in the image: `NODE_ENV=production PORT=8080 HOST=0.0.0.0 DATA_DIR=/app/data/generated DB_PATH=/data/commandery.db`.

| Variable | Set it to | Notes |
|---|---|---|
| `PUBLIC_ORIGIN` | `https://play.example.com` | Your canonical public origin. Added to the WebSocket origin allow-list automatically. Scheme + host only. |
| `ALLOWED_ORIGINS` | usually empty | Extra comma-separated origins (e.g. a second domain, `https://www.example.com`). Same-host (Origin host == Host header) is always allowed, which already works behind proxies that preserve `Host` (Fly, Render, Caddy). Without either variable the server logs a warning at boot. Production mode never accepts `localhost` origins. |
| `TRUST_PROXY` | `1` on Fly and Caddy | Number of proxy hops in front of the app. **Leave unset when the app is directly reachable**, otherwise clients can spoof `X-Forwarded-For` and dodge every per-IP limit. With it set, responses to requests that arrive over HTTPS also carry `Strict-Transport-Security`. |
| `DB_PATH` | `/data/commandery.db` | Must be on the persistent volume. |
| `BACKUP_DIR` | `/data/backups` (default: `backups/` next to the DB) | |
| `BACKUP_EVERY_MS` | `21600000` (6 h, default) | `0` disables. First backup 30 s after boot, plus one on every graceful stop. |
| `BACKUP_KEEP` | `4` (default) | The newest N snapshots are kept, plus the last one of each day for 7 days and of each week for 4 weeks. All are gzipped, except the one written on a stop, which the next run compresses. |
| `RATED_MIN_TURNS_EACH` | `4` (default) | A rated game counts only after every player has had this many turns; earlier ends are unrated (losers still lose after one full round). |
| `ABANDON_GAME_MS` | `120000` (default) | How long a game with no active human (all out/offline) lingers, so a conceded player can "Keep watching", before it ends unrated. |
| `RESUME_WAIT_MS` | `600000` (default) | How long a game that came back after a restart waits for a player. |
| `SHUTDOWN_NOTICE_MS` | `1500` (default) | How long the "server restarting" notice is shown before sockets close. |
| `RESTORE_FROM` | a file in `/data/backups` | One-shot restore at boot, see "Restore". Unset it afterwards. |
| `MAX_CONNS_PER_IP`, `GUESTS_PER_IP_PER_HOUR`, `AUTH_PER_IP_PER_MIN`, `WS_BURST`, `WS_PER_SEC`, `LOGIN_MAX_FAILS` | defaults | Sane for a public launch (100 sockets, 60 new guests/h, 10 password hashes/min, 5 login failures per name+IP). Raise `GUESTS_PER_IP_PER_HOUR` / `MAX_CONNS_PER_IP` only if many players share one IP (a school or event). |
| `IMPORT_URL` | `off` to disable | Server-side Archidekt/Moxfield link import (outbound fetch). Untested against the live sites. |

HTTPS and tokens: Commandery sets **no cookies**. Session tokens travel inside the WebSocket protocol and are kept in the browser's `localStorage`; the web client picks `wss://` automatically when the page is served over `https://`. Always serve it over HTTPS (all three recipes below do); passwords and tokens would otherwise cross the network in clear text.

`GET /health` returns `{ok, engine, cardDbVersion, uptimeSec, online, games, restoring, tables, queued, version, commit, draining, lastBackupAt}` (`commit` is the version of the code that is running). It returns **503** while the server is draining after SIGTERM.

## What happens to running games on deploy or restart

**Running games come back.** Every move is saved in the database as it is played, and the next start rebuilds each game from its moves (about 2 seconds for a 25-turn game on a fast machine, longer on a shared CPU).

1. SIGTERM: `/health` -> 503, lobby chat shows "The server is restarting for an update...", about 1.5 s later sockets close with code 1001 and the web client says that the game is saved.
2. A final database backup is taken.
3. On the next boot the games are rebuilt one after the other while the server already answers (`restoring` in `/health` counts those still to come). Nothing happens in them until a player is back: no clock, no bots. A game waits 10 minutes for somebody (`RESUME_WAIT_MS`).
4. The queue, challenges, open tables that are not playing, and chat are in memory and are lost.

What can still go wrong:
- **The update plays the game differently** (for example, a card in it was fixed). The game then goes back to the last point where both versions agree, players are told the turn, and a rated game becomes unrated. If they differ from the first move, the game ends unrated.
- **The process died while working on a move.** That move is taken back. A game that does this twice is ended ("this game stopped the server twice"); its moves stay in the `games` table and in card reports. Three restarts in a row without a single move in between end a game too.

Deploying while nobody plays is still the smoothest: `curl -s https://<host>/health` shows `"games":0`.

---

## Option A: Fly.io (recommended, about $7/month)

A `shared-cpu-1x` machine with 1 GB RAM is $6.70/month in the cheapest regions plus $0.15/GB/month for the volume (3 GB = $0.45), so about **$7/month**. Fly has no free tier for new accounts (a short trial, then a card on file). Shared IPv4/IPv6 and the first 10 certificates are free; do not buy a dedicated IPv4. Prices checked December 2026 at https://fly.io/docs/about/pricing/.
Fly gives you HTTPS, WebSockets, a `*.fly.dev` domain and volume snapshots.

All commands run from the repo root. You need a Fly account and a payment method.

```bash
# 1. CLI + login
curl -L https://fly.io/install.sh | sh
fly auth login

# 2. Config: copy it to the root, then edit `app` (globally unique) and PUBLIC_ORIGIN in fly.toml
cp deploy/fly/fly.toml fly.toml
sed -i 's/commandery-CHANGE-ME/<your-app-name>/g' fly.toml

# 3. Create the app and its single volume (same region as primary_region in fly.toml)
fly apps create <your-app-name>
fly volumes create commandery_data --region sjc --size 3 --app <your-app-name>   # answer "yes" to the single-volume warning

# 4. Build remotely and deploy exactly one machine
fly deploy --ha=false

# 5. Check
fly status
curl -s https://<your-app-name>.fly.dev/health
fly logs
```

Notes
- `fly.toml` sets `kill_timeout = 30`, `auto_stop_machines = "off"` (an idle-stopped machine would drop all sockets and games), `TRUST_PROXY=1`, an HTTP check on `/health` and a connection concurrency limit of 200 soft / 250 hard (WebSockets count as connections).
- Keep it at **one machine**: `fly scale count 1`. `fly deploy` without `--ha=false` may create two machines; a second one would not share the volume and would split the player base.
- `[build] dockerfile` and the build context are resolved from the directory containing `fly.toml`, which is why it is copied to the repo root. [unverified]
- The first build downloads about 190 MB of Forge card scripts and runs the card compiler; expect several minutes. Later deploys reuse cached layers unless `FORGE_REF`, `package*.json` or sources change.
- If the machine is OOM-killed (`fly logs` shows `Out of memory`), raise `memory` in `[[vm]]` or run `fly scale memory 2048`.

### Deploy from GitHub Actions (no CLI needed)

`.github/workflows/deploy-fly.yml` deploys with one click from GitHub, and its first run also creates the Fly app and its volume, so you can skip steps 1-4 above entirely.

1. fly.io dashboard -> pick your organization -> **Tokens** -> create an org token and copy it (CLI alternative: `fly tokens create org`).
2. GitHub repo -> Settings -> Secrets and variables -> Actions:
   - **Secrets** tab: `FLY_API_TOKEN` = the token.
   - **Variables** tab: `FLY_APP` = `<your-app-name>` (globally unique; becomes `https://<app>.fly.dev`); optionally `FLY_ORG` (default `personal`) and `PUBLIC_ORIGIN` = `https://play.example.com` once a custom domain is live.
3. Actions -> **Deploy to Fly.io** -> Run workflow.

The workflow writes `fly.toml` from `deploy/fly/fly.toml` with your app name and origin, creates the app and a 3 GB volume in `primary_region` if they do not exist, builds on Fly's remote builder, deploys one machine and checks `/health`.
A deploy interrupts running games for a minute or two and an update can set one back, so it first reads `/health` and **skips the deploy if any game is running**; tick "force" to deploy anyway.
To deploy automatically on every push to `main`, add the variable `AUTO_DEPLOY` = `1` (same running-games check).

#### Check of the live site

After each deploy the job **Check the live site** (`.github/workflows/check-live.yml`, about a minute) opens the site in a browser and checks that:

- the version that answers is the one just deployed, with the real engine and the full card list, and saved games are back;
- every page opens without errors;
- a visitor can start a practice game, keep a hand and leave;
- the server has not restarted in the meantime.

If something fails the run turns red, its first lines say what, and GitHub emails whoever started the deploy. Missing card pictures are only a warning, because they come from Scryfall. Nothing is rolled back by itself.
The check leaves players alone: it is a guest called "SiteCheck" at a practice table of its own, and that game is not counted anywhere.
To run it at any time: Actions -> **Check the live site** -> Run workflow, or `LIVE_URL=https://<host> npm run check:live` on your computer.

### Custom domain + HTTPS on Fly

```bash
fly certs add play.example.com
fly certs show play.example.com        # shows the DNS records to create
```
Create the DNS records Fly lists (an `A` and `AAAA`, or a `CNAME` to `<app>.fly.dev`), wait for `fly certs show` to report the certificate as issued, then set
`PUBLIC_ORIGIN = "https://play.example.com"` in `fly.toml` and `fly deploy` again. Keep the `*.fly.dev` origin working too by adding it to `ALLOWED_ORIGINS`
(or just use the custom domain only).

### Backups on Fly

- The app writes `/data/backups/commandery-<UTC timestamp>.db.gz` every 6 h and on each stop.
- Fly also takes automatic daily volume snapshots (retention is configurable): `fly volumes list`, `fly volumes snapshots list <volume-id>`. [unverified defaults]
- Copy a snapshot file off the machine (do this regularly; a backup on the same volume does not protect against losing the volume):
  ```bash
  fly ssh console -C "ls -la /data/backups"
  fly ssh sftp get /data/backups/commandery-<timestamp>.db.gz ./commandery-backup.db.gz
  ```
- Restore, see below: `fly secrets set RESTORE_FROM=/data/backups/commandery-<timestamp>.db.gz`, wait for the restart, then `fly secrets unset RESTORE_FROM`.
  To restore from a file on your laptop, first `fly ssh sftp shell` and `put` it into `/data/backups/`.

## Option B: Render (about $7/month and up)

Render needs a paid instance type for a persistent disk. 512 MB (Starter) is likely too small for the card database, so start with **Standard (2 GB)** if you see restarts. [unverified]

1. Push the repo to GitHub.
2. Render dashboard -> **New -> Blueprint**, pick the repo. Render only auto-detects `render.yaml` at the repo root: `cp deploy/render/render.yaml render.yaml`, commit, or select the path when asked.
3. When prompted, set `PUBLIC_ORIGIN` to `https://<service>.onrender.com` (or your custom domain).
4. The blueprint creates one Docker web service, a 3 GB disk at `/data`, a health check on `/health`, `autoDeploy: false`, `numInstances: 1`.
5. Custom domain: service -> Settings -> Custom Domains, add the DNS record Render shows; HTTPS is automatic. Update `PUBLIC_ORIGIN` after.
6. Backups: Render disks have snapshots (Disks -> Snapshots, [unverified retention]). The app's own backups are in `/data/backups`; fetch them through the Render Shell or SSH, and restore with `RESTORE_FROM` as above (set it under Environment, remove it after the restart).

Unverified on Render: the number of proxy hops in front of the app. `TRUST_PROXY=1` is correct only if exactly one proxy appends to `X-Forwarded-For`. If Render
puts Cloudflare in front of its own load balancer you would need `2`. Symptom of a wrong value: every player appears to share one IP and hits `MAX_CONNS_PER_IP` /
`GUESTS_PER_IP_PER_HOUR` ("too many sessions from your address"). Mitigation until confirmed: temporarily raise those two limits via environment variables, or
try `TRUST_PROXY=2`. Never set it higher than the real number of hops.

## Option C: any VPS with Docker (Hetzner, DigitalOcean, ...)

Roughly $4-6/month for 2 vCPU / 2-4 GB. Needs a domain with an `A` (and `AAAA`) record pointing at the server, ports 80 and 443 open.

```bash
# on the server (Ubuntu/Debian): install Docker, then
git clone <your fork or this repo> commandery && cd commandery/deploy/compose
cp .env.example .env && $EDITOR .env       # DOMAIN=play.example.com, ACME_EMAIL=you@example.com
docker compose up -d --build
docker compose logs -f
curl -s https://play.example.com/health
```

`docker-compose.yml` runs the app (not published on the host, `init: true`, 30 s stop grace, 1 GB limit) and Caddy 2, which obtains and renews the Let's Encrypt certificate and proxies WebSocket upgrades automatically. The `caddy-data` volume holds the certificates: keep it.
`TRUST_PROXY=1` is correct here (Caddy is the single hop and overwrites client-supplied `X-Forwarded-For`). Firewall everything except 22, 80, 443.

Backups: `docker compose exec commandery ls /data/backups`; copy out with `docker compose cp commandery:/data/backups ./backups` (cron it, or `rsync`/`rclone` it off the host).
Upgrade: `git pull && docker compose up -d --build`.

---

## Restore

Backups are complete, gzipped SQLite files (`gunzip` one to open it), safe to copy while the server runs (they are produced with SQLite's online backup API).

```bash
# 1. pick a snapshot (newest last)
ls /data/backups
# 2. set RESTORE_FROM and restart: the entrypoint moves the current DB aside (commandery.db.pre-restore-<time>), removes stale -wal/-shm files,
#    unpacks the snapshot into place and drops a marker so it only happens once
fly secrets set RESTORE_FROM=/data/backups/commandery-20261206T070046Z.db.gz      # Fly (compose/Render: set the env var and restart)
# 3. verify, then unset
curl -s https://<host>/health
fly secrets unset RESTORE_FROM
```

Without the entrypoint (manual): stop the app, `gunzip` the snapshot over `/data/commandery.db`, delete `/data/commandery.db-wal` and `-shm`, start the app. Check a copy first with
`node -e "const {DatabaseSync}=require('node:sqlite');console.log(new DatabaseSync(process.argv[1]).prepare('PRAGMA integrity_check').get())" file.db`.

## Upgrading

```bash
git pull
fly deploy --ha=false          # Render: Manual Deploy; VPS: docker compose up -d --build
```
- A final backup is written on every graceful stop, so each deploy leaves a pre-upgrade snapshot.
- Database migrations run in code at boot (`apps/server/src/db.ts`, versioned in `schema_migrations`, forward-only, each in a transaction). Rolling back to an older image after a migration ran means restoring the pre-upgrade snapshot.
- **Card data** is generated at image build time from Forge at `FORGE_REF` (pinned SHA in `scripts/fetch-forge.sh`, the Dockerfile, `fly.toml` and compose). To update card data: change the SHA in those places (or build with `--build-arg FORGE_REF=<sha>`), run `npm run fetch:forge`, `npm run build:cards` and `npm run pictures -w @commandery/carddb` (where the new cards' pictures are; commit `packages/carddb/pictures.tsv`), run the test suite and the soak locally, deploy. `cardDbVersion` in `/health` changes and browsers refetch card data.
- Running games end on every deploy (see above).

## Monitoring

- Logs: `fly logs` / Render Logs / `docker compose logs -f commandery`. Notable lines: `listening on`, `config: publicOrigin=...`, `database backup written`, `SIGTERM received: draining`, `marked N unfinished game(s) ... as aborted`, `rejected ws upgrade from origin ...` (a misconfigured `PUBLIC_ORIGIN`/`ALLOWED_ORIGINS` looks like this).
- Health: point an external monitor (UptimeRobot, Better Stack, a free tier is enough) at `https://<host>/health`. Alert on non-200. `lastBackupAt` should be recent (null for the first 30 s after boot).
- Capacity: `online`, `games`, `tables` in `/health`. Watch memory in the host dashboard (not measured under load).

## Cost notes (approximate, check current pricing)

| | Compute | Storage | Total |
|---|---|---|---|
| Fly.io | shared-cpu-1x 1 GB $6.70 | 3 GB volume $0.45 | about $7 |
| Render | Starter $7 (probably too small) / Standard about $25 | disk $0.25/GB | $8 - $26 |
| VPS | $5-20 (small plans rose sharply in 2026; several are sold out) | included | varies, plus a domain (about $10-15/year) |

Card images are loaded by players' browsers directly from Scryfall (never hosted or proxied here), so there is no image bandwidth cost.

## Pre-launch checklist

- [ ] `PUBLIC_ORIGIN` set to the final https origin; `ALLOWED_ORIGINS` only if you serve a second origin. Boot log shows the right `config:` line and no ALLOWED_ORIGINS warning.
- [ ] `TRUST_PROXY` equals the real number of proxy hops (1 on Fly and Caddy; verify on Render) and is **unset** if the app is directly exposed.
- [ ] Rate limits left at defaults, or consciously changed (see table); test two browsers on different networks can both connect.
- [ ] Open the site over `https://`, play a vs-bots game, reload mid-game (reconnect works), check the browser console for WebSocket errors.
- [ ] Fan Content disclaimer visible: it is in the site footer (`apps/web/src/components/Footer.tsx`) and README. Confirm it renders on your deployed pages.
- [ ] **Takedown / contact email** set in README ("Credits & license") and ideally linked in the footer. Replace the placeholder before going public.
- [ ] `/health` returns 200, `lastBackupAt` becomes non-null after 30 s; copy one backup off the host and test-restore it somewhere.
- [ ] External uptime monitor on `/health`.
- [ ] Decide how you will announce restarts (running games pause for a minute or two and come back).
- [ ] No ads, paywalls or payments anywhere (Fan Content Policy: non-commercial). Donation links are a legal grey area; ask before adding one.
- [ ] Card-link import (`/api/import`) has never run against live Archidekt/Moxfield. Leave it on (it fails gracefully) or set `IMPORT_URL=off`.
- [ ] Optional: a CI run on GitHub (`.github/workflows/ci.yml`) is green on the commit you deploy.
