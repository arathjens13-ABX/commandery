# @commandery/server

Node 22 HTTP + WebSocket server for Commandery: static web app, card data, lobby/chat/tables/queue, game rooms (clocks, bots,
reconnect), ladder, meta, replays. SQLite via `node:sqlite`. Scope: `apps/server/**` only; engine/shared contracts are consumed, never changed.

## Run

```
npm run dev   -w @commandery/server      # NODE_ENV=development tsx watch src/main.ts
npm run build -w @commandery/server      # tsc -> apps/server/dist
npm start     -w @commandery/server      # node dist/main.js  (needs packages/shared built: npm run build -w @commandery/shared)
npm test      -w @commandery/server      # vitest, mock engine, in-memory DB, random port
npm run seed:sim -w @commandery/server -- 300   # play 300 bot-vs-bot precon games into the DB as simulated=1 (tiers page data)
```

## Environment

| var | default | meaning |
|---|---|---|
| `PORT` / `HOST` | 8080 / 0.0.0.0 | listen address |
| `DB_PATH` | `<repo>/data/commandery.db` | SQLite file (`:memory:` ok) |
| `DATA_DIR` | `<repo>/data/generated` | card data; if empty/missing a tiny built-in fixture is used (dev/tests) |
| `WEB_DIST` | `<repo>/apps/web/dist` | built SPA (SPA fallback to index.html) |
| `ENGINE` | auto | `mock` forces the mock engine; otherwise real engine, falling back to the mock if it cannot load |
| `ALLOWED_ORIGINS` | - | comma list of extra allowed WS origins (full origin or host). Same-host is always allowed; localhost only in dev mode (`NODE_ENV=development` or `test`). Requests without an Origin header (non-browsers) are accepted. |
| `PUBLIC_ORIGIN` | - | canonical public origin (`https://play.example.com`), automatically added to the allowed WebSocket origins |
| `BACKUP_DIR` / `BACKUP_EVERY_MS` / `BACKUP_KEEP` | `<dir of DB_PATH>/backups` / 6 h (0 = off) / 4 | gzipped online SQLite snapshots: the newest 4, plus one a day for a week and one a week for four weeks (first after 30 s, plus one on graceful stop); see `docs/DEPLOY.md` |
| `SHUTDOWN_NOTICE_MS` | 1500 | on SIGTERM, players see "server restarting" this long before sockets close |
| `NODE_ENV` | - | dev mode is explicit: only `development` (set by `npm run dev`) or `test` allow any-localhost origins. Unset/`production`/anything else is strict, so `npm start` is safe without it |
| `CLOCK_BANK_MS` / `CLOCK_DECISION_MS` | 600000 / 30000 | per-player bank and per-decision allowance |
| `MAX_CONSECUTIVE_TIMEOUTS` | 3 | auto-concede threshold |
| `DISCONNECT_CONCEDE_MS` | 120000 | disconnected with an empty bank this long -> concede |
| `BOT_MIN_MS` / `BOT_MAX_MS` | 300 / 900 | bot think delay |
| `RESUME_WAIT_MS` / `RESUME_SLACK_MS` / `RESUME_MAX_AGE_MS` | 600000 / 60000 / 24 h | after a restart: how long a game waits for a player to come back, extra clock time for the first minute they are back, and how old a saved game may be |
| `QUEUE_WIDEN_MS` | 60000 | after this wait, queue brackets match +-1 |
| `CHALLENGE_TTL_MS` | 60000 | challenge expiry |
| `WS_BURST` / `WS_PER_SEC` | 60 / 30 | per-connection token bucket |
| `LOBBY_THROTTLE_MS` | 500 | lobby broadcast throttle (<= 2/s) |
| `META_CACHE_MS` | 300000 | meta cache TTL |
| `MAX_CONNS_PER_IP` | 100 | concurrent sockets per IP |
| `TRUST_PROXY` | off | behind a reverse proxy: `true`/`1` = one trusted hop, `N` = N hops, or a comma list of trusted proxy IPs. The client IP is then the right-most untrusted `X-Forwarded-For` entry (the socket address is the last hop); it is used for `MAX_CONNS_PER_IP` and every per-IP limit below. When off, `X-Forwarded-For` is ignored. Only enable it when the proxy overwrites/appends the header and the server is not directly reachable |
| `LOGIN_MAX_FAILS` | 5 | failed logins per (name, client IP) before a 5 min lockout of that pair only (success resets it) |
| `AUTH_PER_IP_PER_MIN` | 10 | scrypt-costing operations per IP per minute: login, register, recover, password and account changes, create/join of password tables |
| `GUESTS_PER_IP_PER_HOUR` | 60 | new guest sessions (tokenless `hello`, `logout`) per IP per hour; resuming with a token is free |
| `CLEANUP_EVERY_MS` / `GUEST_RETENTION_MS` | 3600000 / 30 days | periodic (and at boot) removal of expired sessions and guest users with no games unseen for that long |
| `SET_STOPS_MIN_MS` | 1000 | min gap between two `setStops` changes of one player (`rate_limited`); unchanged stops are ignored |
| `REPLAY_COOLDOWN_MS` / `REPLAY_MAX_CONCURRENT` | 10000 / 2 | per-connection gap between `getReplay` requests / simultaneous re-simulations server-wide (`rate_limited`) |

## HTTP endpoints

* `GET /health` - `{ ok, engine, engineVersion, cardDbVersion, cardFixture, uptimeSec, online, games, restoring, tables, queued }`
* `GET /data/{cards.client,tokens.client,precons,brackets,formats,support,meta}.json` (also at `/<name>.json`). Pre-gzipped at startup and kept in memory;
  strong `ETag` (304 on `If-None-Match`); `Cache-Control: public, max-age=3600, must-revalidate`, or `immutable` for a year when the URL has `?v=<cardDbVersion>`.
  `support.json` 404s until the engine coverage tool has produced it.
* `GET /api/import?url=<archidekt|moxfield deck link or id>` - deck link import for the web client's "From link" tab. Returns `{ ok, site, id, name, text, cards }` (plain decklist text in
  Commander / Deck / Sideboard / Maybeboard sections with `[Category]` tags) or `{ ok: false, code, error }`
  (`bad_url` 400, `rate_limited` 429, `not_found` 404, `private` 403, `blocked` / `upstream` 502, `timeout` 504, `disabled` 503). The client never supplies a URL we fetch:
  we extract `(site, id)` with strict regexes and call `https://archidekt.com/api/decks/<id>/` or `https://api2.moxfield.com/v3/decks/all/<id>` ourselves
  (host allow-list, manual redirects only to allow-listed hosts, 8 s timeout, 2 MB cap, 12 requests/min/IP, 5 min cache by deck id). `IMPORT_URL=off` disables it.
  **Unverified against the live sites** (no outbound network where it was written): the JSON shapes in `src/import/sites.ts` come from memory and are tested only
  against hand-written fixtures; Moxfield may also refuse unauthenticated server requests (Cloudflare). Failures return a message pointing the user at "Export -> Copy as text".
* everything else: files from `WEB_DIST` (hashed assets immutable, gzip), SPA fallback to `index.html` for extension-less paths.
* `GET /ws` (upgrade) - the protocol in `packages/shared/src/protocol.ts`. 64 KB max frame, origin check, heartbeat (ws ping every 25 s, app-level `ping`/`pong` too).

## Architecture (`src/`)

* `server.ts` / `main.ts` - wiring, upgrade/origin check, graceful shutdown (SIGINT/SIGTERM: games' inputs saved, sockets closed, DB closed; unfinished games are marked aborted on next boot).
* `hub.ts` - connections, sessions, dispatch of every `ClientMsg`, lobby broadcast (throttled), chat rooms, tables, queue, challenges, rematch, replays, meta/ladder/user queries. Each client's messages run strictly in order.
* `gameRoom.ts` - one running game: seats, spectators, view push (coalesced 16 ms, per-viewer redacted), stale-version rejection, chess clocks, bots, auto-concede, persistence, finish + Elo. Every engine call is wrapped; an engine error aborts that game (unrated, `error{internal}` + `gameOver` with `ratingChanges: {}`; clients only get a generic "Game aborted due to an internal error", details go to the server log) and the process keeps running.
* `engine/adapter.ts` - the ONLY file that touches the engine (see below). `engine/types.ts` is a structural copy of `packages/engine/src/api.ts` (keep in sync).
* `cards/store.ts` - loads `data/generated/*` (or the fixture), card lookup, deck validation (shared `validateDeck`; minimal fallback if it is still the declare-stub), bot precon pool.
* `db.ts` - SQLite schema + migrations in code (users, sessions, ratings, games, game_players). `auth.ts` - scrypt (N=16384) passwords, sha256-hashed 32-byte tokens, name rules. `ladder.ts` - pairwise Elo. `meta.ts` - PLAN section 5.4 aggregation + tiers. `http.ts` - static/data serving.
* `tools/seedSim.ts` - socket-less bot-vs-bot simulation using `GameRoom.runSync`.

### Engine switch

`loadEngine()` (engine/adapter.ts): unless `ENGINE=mock`, it tries `packages/engine/src/index.ts` (when running under tsx), then the `@commandery/engine` package
(its `dist`), and requires `createGame`, `botRespond` and `loadCardDatabase` functions; it then awaits `loadCardDatabase(DATA_DIR)`. Any failure logs the reason and
falls back to the mock (`packages/engine/dist/mock.js` or `src/mock.ts`, loaded by file URL; Node 22.18+ strips the types natively). `/health` and the startup log say which one is active.
`replayGame` is optional.

## Protocol notes / conventions chosen by the server

* Registering on a guest connection upgrades that guest in place (same id, token, ratings). `login` switches the connection to the registered user and issues a new token. Both reply with `welcome` (+ rid).
* `register` and `recover` (forgotten password) return a new recovery code in `welcome`; only its sha256 is stored. `changePassword` drops every other session. `deleteAccount` removes the user, sessions, ratings, decks and settings, and renames their seat in finished games to "Deleted player"; backups forget them within about five weeks.
* `sync` keeps decks and settings (`saves` table, `src/saves.ts`): the client sends edited items with their edit time and gets everything newer than the `rev` it has. The newest edit wins per item. Limits per account: 1000 items, 4 MB, 48 KB per item.
* `welcome` is followed by the current `table`, `queueStatus`, `gameView` (+clock) for every active game, a `lobby` snapshot and the last 30 lobby chat lines.
* Replies carrying state: `createTable/joinTable/setDeck/ready/addBot` reply with the `table` message (with `rid`); `queue/unqueue` with `queueStatus`; `challenge` with `challengeOut{pending}`; others with `ok`.
* Chat: `/me <action>` is delivered as `text: "/me <action>"` from the sender (clients render the emote); other `/commands` are rejected. Text is capped at 300 chars (truncated), control chars stripped, 5 msgs / 5 s per user. System notices use `system: true`.
  Rooms: `lobby`; `table:<id>` (seated humans); `game:<id>` (seated players still in the game); `spectate:<id>` (spectators, eliminated players, and everyone once the game ended).
* `ClockState.deadlineTs` = decision start + per-decision allowance + that player's bank at decision start. `bankMs[running]` is the bank at decision start; the client counts down to `deadlineTs`. Time beyond the allowance is charged to the bank when the decision is answered.
* A stale `game` respond/manual (version != engine version) returns `error{code:'stale'}` and re-sends the current `gameView` to that client. `concede` and `setStops` are not version-checked.
* Challenge end: the challenger gets `challengeOut{declined|accepted|expired}`; on cancel/expiry the target also receives a `challengeOut` with the same id and `status:'expired'` so it can drop the prompt. Challenge games are unrated.
* Rated = table/queue flag AND no bots. Queue games are rated; a rated table with a bot is forced unrated when the bot is added. Ladder lists registered users only; guests still get ratings rows.
* Rematch: table games re-open the same table (same seats, bots ready, humans unready); `rematch` == `ready`. When everyone is ready on a rematch table the game starts. Games from queue/challenge get a fresh unrated "Rematch" table with only the requester (plus the same bots); the other players receive a system chat line (room `spectate:<gameId>`) with the table id and join themselves - nobody is seated without consent.
* Replay: `getReplay` rebuilds the game with `createGame` and re-applies the stored inputs, sending the views of the requester's own seat, or spectator views if they did not play or ask for `hideHands` (initial + after each input, subsampled to <= 3000 frames) packed as changes from frame to frame (`packages/shared/src/replayPack.ts`, `unpackSteps`) in chunks of 200 (`chunk` is 0-based; `result` on the last chunk). `notes.updated`: the game was played on another build (`games.build`), so details may differ; `notes.cut`: the stored inputs stopped fitting and the frames end there. `myGames` lists your last 20 replayable games of the past 30 days.
* Restarts (`src/journal.ts`): every input of a running game is saved right after it is played, with a fingerprint of the state after it (`Game.digest()`), and what the engine is working on is noted before it starts. At start-up `Hub.restoreGames` plays the inputs again. Until a game is back, `welcome.activeGames` lists it with `restoring: true` and `spectate` answers `gameRestoring`; then every player gets `gameResumed` and a `gameView` whose version is higher than any before. New engine work for a running game must go through `GameRoom.act`, or a crash in it cannot be blamed on the right game.
* Password-protected tables' games are private (not listed, not spectatable, replayable only by players who were seated; stored as `games.private`). Spectator membership survives a 60 s disconnect.

## Security checklist (PLAN 0.7)

Origin check; 64 KB frames; per-connection token bucket (+ close on sustained abuse); decks <= 200 lines / 120-char names / counts 1-999, resolved and validated server-side; session tokens hashed (sha256) with 30-day expiry; registered names reserved; table passwords and account passwords scrypt-hashed (constant-time compare); every engine call wrapped; bot think time capped (>2 s logged, failures fall back to `timeoutDefault`); chat is plain text only; game seeds are never sent to clients.

## What the real engine must provide

`createGame`, `botRespond`, `loadCardDatabase` (and optionally `replayGame`, `ENGINE_VERSION`) exported from `@commandery/engine`; `Game.version()` must bump on every state change (the server pushes views off it); `respond` errors containing "stale" / "not your" map to `stale` / `not_your_turn`; `Game.inputLog()` must contain every applied input (including bot moves and timeouts) so that `createGame(config)` + replaying them through `respond/manual/setStops/concede/timeoutDefault` reproduces the game, with the same `Game.digest()` after each (`view(null).players[].status` is used to detect eliminated players).
