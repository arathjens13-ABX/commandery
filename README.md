# Commandery

A Pokémon-Showdown-style site for **Magic: The Gathering Commander**. Build a deck from the full card pool in your browser, then queue up or open a table and play people anywhere. The server enforces the rules. There's also an Elo ladder and a tiers/meta page driven by real game results.

> Commandery is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.

## What's in v1

| Area | What you get |
|---|---|
| **Cards** | All 34,482 cards, 32,517 of them Commander-legal. Legality, color identity, Game Changer flags, commander and partner eligibility. Images load in your browser from Scryfall (never hosted by us); a text-only mode is available. |
| **Deckbuilder** | Fast search with filters and syntax (`t:`, `o:`, `n:`, `-`), commander + partner/background slots, live validation (100 cards, singleton, color identity, banlist), bracket estimate with reasons, mana curve, text import/export (Moxfield/Archidekt style), **188 official precons** importable in one click, a goldfish test hand. Decks are stored in your browser. |
| **Play** | Lobby with chat. Open tables (2–4 seats, bracket tag, rated/unrated, password). A matchmaking queue (pod size + bracket, widening after 60s), 1v1 challenges, spectating, reconnect, rematch, and a chess clock (10-minute bank + 30s per decision). |
| **Rules engine** | Server-authoritative: turn structure, priority and the stack, mana with an auto-pay solver, combat (first/double strike, trample, deathtouch, lifelink, menace…), state-based actions and layers. Commander rules: 40 life, command zone, commander tax, 21 commander damage, the command-zone choice (CR 903.9a/b), free first mulligan, multiplayer elimination (CR 800.4a). |
| **Card automation** | Cards run on Forge's open card scripts through a TypeScript interpreter. Anything it can't automate becomes a **"Resolve manually"** step with Cockatrice-style table tools, never a dead end. Every card shows a support badge: Full / Partial / Manual. |
| **Ladder & meta** | Multiplayer Elo (pairwise by placement), with separate ladders for duels and pods, ranks, three-month seasons and a page per player. Commander and card usage and win rates, S–D tiers, and color-identity breakdowns, filterable by month, bracket, and games between people or with bots. |
| **Reference** | Commander rules, the five Commander Brackets, the live Game Changers list, and the banlist, all generated from the same data the validator uses. |
| **Practice bot** | Fill empty seats with bots running precons, so one person can play and test. |

### Automation coverage (measured, not claimed)

From `npm run coverage` (written to `data/generated/coverage-report.md`):

| | Full | Partial | Manual |
|---|---:|---:|---:|
| All Commander-legal cards (32,536) | **70.4%** | 18.8% | 10.9% |
| Card slots in the 188 official precons | **80.0%** | 13.4% | 6.6% |

"Partial" means some of the card's abilities are automated and the rest fall back to manual resolution. The report lists the remaining gaps, ranked by how many cards each one would unlock.

## Quick start

Requires Node ≥ 22.13 and git.

```bash
npm install
npm run setup        # fetch Forge card data -> build card DB -> build all packages -> measure coverage
npm start            # http://localhost:8080 (rebuilds first if the source changed since the last build, e.g. after git pull)
```

Development (hot reload):

```bash
npm run dev:server   # :8080 (API + WebSocket)
npm run dev:web      # Vite on :5173, proxies /ws and /data to :8080
```

Optional: `DB_PATH=./data/dev.db npm run seed:sim -w @commandery/server -- 300` plays 300 bot-vs-bot precon games. That fills the tiers page in development, and those games are flagged as **simulated** in the UI.

Docker:

```bash
docker build -t commandery .
docker run -p 8080:8080 -v commandery-data:/data commandery
```

Behind a reverse proxy, set `TRUST_PROXY=1` and `PUBLIC_ORIGIN=https://your.domain`. See `apps/server/README.md` for all environment variables.

## Deploy

Commandery is deploy-ready as a single container with SQLite on a persistent volume (friends scale; Postgres is a later step for multi-instance scale). Ready-made recipes live in `deploy/`:
Fly.io (`deploy/fly/fly.toml`, recommended), Render (`deploy/render/render.yaml`) and a VPS with Docker + Caddy automatic HTTPS (`deploy/compose/`).
**[docs/DEPLOY.md](docs/DEPLOY.md)** has the exact commands, environment variables, backups and restore, upgrading, monitoring, cost notes and a pre-launch checklist, and says what was and was not verifiable without a hosting account.
Running games survive a deploy or restart: they are saved move by move and rebuilt at start-up (see docs/DEPLOY.md).

## Architecture

```
packages/shared   Contracts: card types, GameView / Decision / Response, WebSocket protocol, deck validator, bracket estimator
packages/carddb   Forge data -> data/generated/*.json (cards, tokens, precons, brackets, banlists)
packages/engine   Rules engine + Forge-script interpreter + practice bot + coverage & soak tools (pure, deterministic TS)
apps/server       Node: static app + card data (gzip/ETag) + WebSocket hub, tables, queue, clocks, SQLite (node:sqlite), ladder, meta
apps/web          React 19 + Vite SPA: lobby, deckbuilder, game table, ladder, tiers, formats, cards, settings, replays
```

- **Authoritative, deterministic engine.** A game is its config (with a 128-bit secret seed) plus its input log. That gives exact replays and crash recovery, and every soak game is re-simulated and compared.
- **One pending decision at a time**, with ids, so double-clicks and late answers are rejected as stale.
- **Hidden information** is redacted per viewer. Opponents' hands, library order, face-down identities, the seed, other players' choices and private log lines never leave the server. This is covered by leak tests, including over the wire.
- **Engine behind an interface** (`packages/engine/src/api.ts`), so an XMage-backed implementation could be plugged in later.

The full design and the review-driven revisions are in [PLAN.md](PLAN.md).

## Testing

```bash
npm test                                   # all workspaces
npm run soak -w @commandery/engine -- 200  # bot-vs-bot games with invariant + replay checks
(cd packages/engine && npx tsx src/tools/probe.ts "Sol Ring")  # cast and activate named cards (none = precon cards); PROBE_ALL=1, PROBE_DEEP=1, PROBE_SHARD=0/3, PROBE_LIMIT, PROBE_JSON=<file>
```

Current results:
- Engine: 96 tests.
- Server: 41 tests, including a 4-client network game, reconnect, stale input, origin, rate limits, chat isolation, auth throttling, replay privacy, and leak checks over the wire.
- Web: 37 tests.
- Card DB: 19 tests. Deck validation: 17 tests.
- Soak: 0 exceptions, 0 invariant failures, 0 replay mismatches; about 0.6 spells cast per player-turn.

## Deck import, search syntax and analysis

- **Import** (Decks -> Import): paste text, upload `.txt` / `.dek` (MTGO XML) / `.csv` (Moxfield or Archidekt), or paste a public Archidekt/Moxfield link (server-side fetch, see `apps/server/README.md`; link import is untested against the live sites and falls back to "Copy as text" on failure). Every import goes through a review step: matched / not-found (with "did you mean" one-click fixes) / ignored lines, detected commander(s) with a picker, an editable deck name, then Import and a toast with counts. Only `Commander` and `Companion` sections are special; every other header ("Ramp (3)", `// Lands`, `Creatures`) is a category; Sideboard, Maybeboard, Considering, Tokens, `SB:` lines and `[... ,Maybeboard]` tags are reported as ignored and never added. A bare first block of 1-2 legendary cards is taken as the commander (MTGA convention), as is a lone commander in an MTGO sideboard. Names fold case, accents, Æ/ae, curly quotes, single `/` vs `//`, front-face-only DFC names, foil/etched markers, set codes and collector numbers.
- **Search syntax** (card search): words, `"phrases"`, `c:`/`color:`, `id:`/`identity:` (`:` means "within" for identity, "contains" for colour), `t:`, `o:` (also `/regex/`), `n:`, `mv`/`cmc` with `= < > <= >= !=`, `pow`/`tou`, `r:`, `is:commander|gamechanger|partner|background|legendary|...`, `set:` (primary printing only), `!"exact name"`, `-negation`, `or`, parentheses. Unknown filters show a hint and are ignored; an empty plain-name search offers "Did you mean ...".
- **Analysis heuristics** (deck editor, `apps/web/src/decks/analysis.ts`): there is no tag database, so *ramp / draw / removal / board wipe* counts are regexes over oracle text (mana rocks/dorks with `{T}: Add`, land-search onto the battlefield and Treasure makers; "draw a card / N cards"; "destroy/exile target", "damage to any target", `-N/-N`, edicts; "destroy/exile all/each", damage to each creature) and *sources by colour* are lands with basic land types or "Add {X}"/any-colour text plus rocks and dorks. Treat them as a sanity check, not a verdict.

## Known limitations (v1)

- **Automation gaps.** About 30% of cards need some manual resolution (see the coverage report). The largest gaps are cast-without-paying (`Play`), spell copying, `DigUntil`, damage prevention, Clone, Suspend, Cumulative upkeep, Cascade and Storm.
- **Auto-pay** uses Signets and filter lands (it pays their cost from other sources first); variable-output sources such as Cabal Coffers stay manual. Restricted mana ("only for Dragon spells") is never used automatically.
- **Layer dependencies** aren't modelled (timestamp order within each layer). Cards like Humility and Opalescence are marked partial.
- **Rated games are automation-first.** Outside a manual-resolution step, table tools are limited to tap/attach/transform/reveal/note. In unrated games, changes to another player's things need that player's consent.
- **What is rated.** Only the queue and tables anyone can join, between at least two registered players; guests at the table are left out of the rating. From the third rated game between the same two players within 7 days, each counts half as much as the one before (`repeatWeight` in `apps/server/src/ladder.ts`). Two accounts of one person are not detected.
- **Seasons and ranks** are plain numbers in `packages/shared/src/ranks.ts`: when seasons turn over, the soft reset, and the rating each rank starts at. A new season needs no job on the server; ratings are brought forward when they are read.
- **Early-ending rated games.** A rated game counts only once every player has had `RATED_MIN_TURNS_EACH` turns (default 4; the global turn counter must reach players x that). An earlier end is recorded unrated; if at least one full round was played and somebody conceded, the losers still lose rating and the winner gains nothing (so an instant concede cannot be farmed, and quitting a lost game is not free).
- **Practice and post-game tables.** "Play vs 3 bots" tables are private (never listed, not joinable) and dissolve when the game ends or the last human leaves; a human who concedes may "Keep watching" the bots for up to `ABANDON_GAME_MS` (120 s) before the game is closed. Open Tables hides tables with nobody online. After a human game, "Back to lobby" gives up the rematch seat.
- **The practice bot is heuristic, in three levels.** Easy casts at most one spell a turn and misses attacks and blocks; normal plays lands, casts what it can and makes simple attacks and blocks; hard plans its mana, reads what a card does before aiming it, keeps the blockers it needs, sees lethal and gang-blocks. No level uses hidden cards. `npm run arena -w @commandery/engine -- hard,normal,normal,normal 60` measures them against each other.
- **Duel Commander** follows duelcommander.org (rules of 2025-09-29). Its banlist is kept by hand in `packages/carddb/src/duelCommander.ts`; update it and its date after each announcement. Companions and best-of-three matches are not supported.
- **Brawl** is the 100-card format Wizards calls Brawl (MTG Arena), not Standard Brawl: https://magic.wizards.com/en/formats/brawl. Its banlist and its cards (the ones on Arena) come from Forge's `Brawl.txt`, with the corrections in `packages/carddb/src/brawl.ts`. After an announcement or a new set, move Forge to a newer commit, compare with the official list and Scryfall's `legal:brawl`, and correct that file and its date.
- **Oathbreaker** follows oathbreakermtg.org. Its banlist is in `packages/carddb/src/oathbreaker.ts`, and the ready-made decks are in `oathbreakerDecks.ts` beside it. In a deck, the signature spells follow the planeswalkers in `commanders`. Companions and cards from outside the game are not supported.

## Credits & license

- **Card data and rules scripts:** derived from [Forge](https://github.com/Card-Forge/forge) (GPL-3.0). Commandery is therefore GPL-3.0 too (see [LICENSE](LICENSE)).
- **Images:** loaded by your browser directly from [Scryfall](https://scryfall.com).
- **Magic: The Gathering:** card names, Oracle text and symbols are property of Wizards of the Coast. This is a non-commercial fan project: no ads, no paywalls. Takedown requests and contact: eisberg123@gmail.com.
