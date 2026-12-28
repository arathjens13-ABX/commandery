# Commandery: design

How the site is built and why. What is planned is in [ROADMAP.md](ROADMAP.md), what changed is in [CHANGELOG.md](CHANGELOG.md), and how to run it is in [README.md](README.md).

Formats: **Commander** (2–4 player free-for-all), **Duel Commander** and **Brawl** (one on one), and **Oathbreaker** (2–4 players).

## 0. Rules every part follows

### 0.1 Contracts

In `shared/game.ts`, `protocol.ts`, `cards.ts` and `engine/api.ts`:
- Every `Decision` has an `id`, and responses echo `decisionId`. `LegalAction`s have ids, and the client answers `{kind:'action', actionId}`.
- Client game messages carry the `version` they acted on. Stale input → `error{code:'stale'}`.
- Reveals: a `revealed` window list, `LogEntry.visibleTo` and `refs`, private log entries. Hidden candidates of a `chooseCards` are added only to the chooser's view while pending.
- Seed: a 128-bit+ hex string, never sent to clients.
- Also: `ChoicePurpose`; X, modes and kicker on stack items; machine-readable mana source options; `CommanderState` and `CommanderKey` (`owner:cardId`); `StopSettings`; tie-aware `placements`; `inputLog()` and `replayGame()`; reconnect info in `welcome`; ping/pong; a clock envelope; a separate spectator chat room; `cancelChallenge` and `rematch`; `addBot` with a precon.

### 0.2 Manual-tool permissions

They are documented above `ManualOp` in `game.ts`. In **rated** games, plain-priority tools are limited to note/reveal/tap/attach/transform/turnFaceUp, and everything else is available only during a manualResolve.

- Self-scope is always allowed when the player holds priority or a manualResolve.
- During a manualResolve, the player may also touch objects and players the ability affects.
- Otherwise, other players' things are refused in rated games and need consent in unrated games.

### 0.3 Free mulligan

`'always'` for casual Commander, 1v1 included (documented choice). Mulligans proceed in turn order from the starting player. After all keep, each player who took mulligans gets an `arrange` decision (piles `bottom`) for the cards to put on the bottom, in turn order.

### 0.5 Registry

`packages/engine/src/registry.ts` exports `registerEffect(api, handler)`, `registerTrigger(mode, matcher)`, `registerStatic(mode, applier)`, `registerReplacement(event, handler)`, `registerKeyword(name, impl)`, `registerFilterProp(prop, predicate)` and `registerValue(name, fn)`. There is one file per API under `effects/`, `triggers/`, `statics/`, `replacements/`, `keywords/`, auto-imported by an index.
- An unregistered API, param, prop or value is reported by `cardSupport` and resolved via manualResolve at runtime.
- Handlers must declare the params they understand (`handledParams`). Unknown params make the card `partial` (coverage), never silently ignored.

### 0.7 Security

- WebSocket: check `Origin`, cap frames at 64 KB, rate-limit per connection.
- Decks: at most 200 lines and 120 characters per name, resolved server-side.
- Sessions: hash session tokens at rest and expire them; reserve registered names.
- Table passwords: scrypt.
- Engine errors: wrap every call in try/catch, so an engine error aborts that game (unrated) and never takes the process down.
- Bots: cap think time.
- Chat: render as text only.

---

## 1. Principles

1. **The server decides.** Browsers send choices, never results, and see only what their player may see.
2. **Never a dead end.** When the engine can't automate an ability, it says so and hands the player the table tools. Every manual action is logged publicly.
3. **Measured, not claimed.** Coverage, bot strength and soak results come from tools anyone can run.
4. **One set of card data.** The deck validator, the reference pages and the engine read the same generated files.

---

## 2. Our own engine, on Forge's card scripts

Forge's repository has the best open machine-readable card data available:

- `cardsfolder/`: about 34,500 card scripts. Each has mana cost, types, P/T, Oracle text **and** abilities in Forge's ability DSL (`A:SP$ DealDamage | ValidTgts$ Any | NumDmg$ 3`).
- `editions/`: every set, with collector numbers and Scryfall codes, used for images and release dates.
- `formats/Casual/Commander.txt`: the banlist. The Duel Commander and Oathbreaker ones are kept in `packages/carddb/src/` (`duelCommander.ts`, `oathbreaker.ts`), because Forge's lag behind; Brawl uses `Brawl.txt` with the corrections in `brawl.ts`.
- `lists/`: Game Changers, combos, mass land denial and extra turns, for the bracket estimate.
- The official Commander precon decklists, and `tokenscripts/` for tokens.

The TypeScript engine interprets that DSL. Anything it doesn't cover falls back to manual resolution instead of breaking.

Licensing: Forge data is GPL-3.0, so Commandery is too. Card names and Oracle text belong to Wizards of the Coast. The site is non-commercial fan content with no ads and no paywalls, and it shows WotC's Fan Content disclaimer. Card images are **not hosted**: browsers load them from Scryfall's `cards.scryfall.io` at addresses the card data already holds (`packages/carddb/pictures.tsv`). Only the few it does not hold are looked up through Scryfall's API. A "text-only cards" setting turns images off entirely.

---

## 3. Architecture

```
commandery/                      npm workspaces, TypeScript everywhere
├─ packages/shared               contracts: card types, GameView/Decision/Response, WS protocol, deck validator + bracket estimator
├─ packages/carddb               build script: Forge data → data/generated/*.json
├─ packages/engine               rules engine + card-script interpreter + bot + coverage tool (pure TS, no I/O except loader)
├─ apps/server                   Node 22: HTTP (static client + card JSON) + WebSocket; lobby, tables, queue, games, ladder, meta; SQLite (node:sqlite)
├─ apps/web                      React 19 + Vite SPA: lobby, deckbuilder, table, ladder, tiers, formats, card search
└─ data/generated                cards.full.json, cards.client.json, tokens.json, precons.json, brackets.json, support.json
```

The server is authoritative. Clients send `GameInput`, and the server calls `game.respond / manual / concede`, then pushes a redacted `GameView` to each seat and spectator whenever `game.version()` changes. The engine is deterministic for a given seed and input sequence, so replays and bug reports are a seed plus an input log.

The contracts between the parts:
- `packages/shared/src/cards.ts`: CardDef, ClientCard, ScriptAbility, TokenDef, PreconDeck, BracketData
- `packages/shared/src/game.ts`: GameView, Decision, DecisionResponse, ManualOp, DeckList, FORMATS
- `packages/shared/src/protocol.ts`: ClientMsg / ServerMsg
- `packages/shared/src/deck.ts`: deck validator and bracket estimate
- `packages/engine/src/api.ts`: Game, createGame, botRespond, cardSupport, loadCardDatabase

---

## 4. Rules engine (packages/engine)

### 4.1 State model
- `GameState`: players (life, poison, counters, mana pool, commander tax, commander damage taken keyed `owner:cardId`, lands played, status), objects (`GameObject`: def, faceIndex, owner, controller, zone, tapped, summoning-sick flag set on ETB, damage, counters, attachments, token flag, isCommander, face-down, phased, timestamps), zone order arrays per player plus a shared stack, turn/step/active/priority, combat state, continuous effects list (with timestamp/duration/layer), delayed triggers, pending trigger queue, an RNG (seeded mulberry32), log, version.
- **New object id on every zone change** (rule 400.7). `lastKnownInfo` is kept for "dies" triggers and LTB references.
- Characteristics are **computed** via `characteristics(obj)`. It applies continuous effects in layer order: 1 copy, 2 control, 3 text, 4 type, 5 color, 6 abilities add/remove, 7a CDA, 7b set P/T, 7c modify P/T and counters, 7d switch. Timestamps order effects within a layer. Dependencies between effects are not modeled, a documented simplification.

### 4.2 Turn and priority loop
- Steps: untap → upkeep → draw (skipped for the first player's first turn only in 2-player games, per rule 103.8) → main1 → beginCombat → declareAttackers → declareBlockers → firstStrikeDamage (only if any first/double strike) → combatDamage → endCombat → main2 → end → cleanup (discard to 7, damage wears off, "until end of turn" effects end).
- Priority rounds: active player first. The stack resolves the top item when all non-eliminated players pass in succession with no action between. A step ends when all pass with an empty stack. Mana pools empty between steps.
- Before anyone gets priority: run state-based actions (SBA) to a fixed point, then put waiting triggers on the stack in APNAP order. When one player controls several simultaneous triggers they get an `arrange` decision to order them, auto-skipped when the order can't matter (identical sources) or there is only one.
- The decision pump is a single loop that advances the game until it needs input, then exposes exactly one `pending()` decision.
- **Auto-pass (stops):** `Game.setStops(player, StopSettings)` / `GameInput{type:'setStops'}`. With an empty stack, a player only receives priority in steps listed in their stops (DEFAULT_STOPS). They always receive it when the stack is non-empty, when something targets them or their permanents, and as a defending player in declareBlockers. A `pass` action with `until` yields until that point.
  - **Smart auto-pass (default on, `StopSettings.autoPassNoActions`):** a priority decision is skipped for a player whose only legal actions are passes and mana abilities (no castable spell, no non-mana activation, no special action), with an empty or non-empty stack and whether or not the step is one of their stops. It is computed from state at the moment priority would be given (never recorded as an input), so replays reproduce it exactly. Exception: on their own main phases (steps in `myTurn`, empty stack) a player who controls a permanent the engine only partly automates keeps the stop, because manual table tools need priority.
  - **Auto-pick / auto-pay:** `autoPick` (default on) answers forced choices (targets/cards/options with exactly `min` legal answers; a private "Auto: ..." log line records hidden-zone picks). `autoPay` (`'whenUnambiguous'` default, `'always'`, `'never'`) skips the pay panel when every possible payment taps the same interchangeable sources.

### 4.3 State-based actions (rule 704)
Life ≤ 0; drew from an empty library; 10+ poison; **21+ combat damage from a single commander**; toughness ≤ 0; lethal damage or deathtouch damage (unless indestructible); planeswalker with 0 loyalty; legend rule; unattached or illegal Auras → graveyard; illegal Equipment/Fortification attachment → unattach; +1/+1 and −1/−1 counter annihilation; token in a non-battlefield zone ceases to exist; copy of a spell off the stack ceases to exist; a Saga whose lore count ≥ its final chapter, with nothing on the stack from it, is sacrificed; battle with 0 defense.
**Commander zone (rule 903.9):** (a) If a commander is in a graveyard or exile and was put there since the last SBA check, its owner may put it into the command zone. This is a state-based action, so "dies"/LTB triggers still happen first (a `chooseOption` with purpose `commanderZone` is asked during the SBA check). (b) If a commander would be put into a hand or library from anywhere, its owner may put it into the command zone instead. This is a replacement effect, asked at the time of the move.
A player losing (or conceding) in multiplayer leaves the game (rule 800.4a). All objects they own leave the game. Their spells and abilities on the stack, and delayed or waiting triggers they control, cease to exist. Objects they control but don't own are exiled, and control effects they created end. Commander damage their commander already dealt stays. Monarch passes to the active player (or the next in turn order if the leaver was active). If the leaver was the active player, the turn continues with no active player until it ends, then the next player takes a turn (rule 800.4i simplification: the engine ends the turn immediately).

### 4.4 Casting and activating
- Legal action generation at priority covers: play land (one per turn plus "additional land" statics; timing = own main phase, empty stack); cast a spell from hand (timing: sorcery speed unless instant/flash/"CastWithFlash" static); cast commander from command zone with tax `{2}×times cast`; alternative zones (flashback, escape, foretell and others); MDFC back faces; adventure halves; split halves; activate abilities (respecting `ActivationLimit$`, `SorcerySpeed$`, `ActivationZone$`, `PlayerTurn$`); mana abilities.
- **Casting procedure (601.2):** announce → choose modes (Charm) → choose X → choose targets (`chooseTargets`; every TargetSpec lists the legal refs) → total cost (reductions/increases from statics: `ReduceCost`, `RaiseCost`, commander tax, kicker/additional costs as `chooseOption`) → `payMana` (auto-pay solver or explicit taps; pool mana first) → non-mana costs (tap, untap, sacrifice, discard, pay life, exile from graveyard, remove counters, tapXType) via `chooseCards` → spell becomes cast → SpellCast triggers.
- **Auto-pay solver:** a backtracking match of cost symbols (generic, colored, hybrid, two-brid, Phyrexian with optional life payment, colorless `{C}`, snow `{S}`, X) to available pool + untapped mana sources' produced options. It prefers sources that produce fewer colors and lands over creatures. Commander-identity mana rules: mana of colors outside the identity is fine to produce. (Rule 903.9's old "produce colorless instead" rule is gone, so it is not implemented.)
- Cancel during casting rolls back to the pre-announce snapshot (the state is cloned before announcing). This is legal because nothing is revealed until the spell is cast.

### 4.5 Combat
`declareAttackers`: each untapped creature without summoning sickness (or with haste) and without defender can attack any opponent or a planeswalker/battle that opponent controls (battles: the defending player is the protector). Handles vigilance, "can't attack", must-attack, menace (enforced at blocks), and attack taxes (Propaganda / Ghostly Prison via static `CantAttackUnless`). `declareBlockers`: each defending player in turn order declares blocks against attackers attacking them or their permanents. Covers flying/reach, menace (≥2 blockers), "can't be blocked", landwalk, protection, shadow, horsemanship, and multiple blocks for "can block additional creatures". Damage handles first strike, double strike, trample, deathtouch, lifelink and infect/wither (counters). **There is no damage assignment order** (removed with Foundations, Nov 2024). An attacker blocked by multiple creatures assigns its damage freely among them via a `distribute` decision (auto-skipped when there is a single blocker). With trample, lethal damage (1 if deathtouch) must be assigned to every blocker before any goes to the player or planeswalker. Blockers blocking multiple attackers distribute the same way. **Commander damage** is tracked when the source is a commander object dealing combat damage to a player.

### 4.6 Card script interpreter
Each ability line is compiled once per CardDef and memoized. The pieces:
- **Value expressions:** integers, `X` (announced), SVar references, `Count$...`, `Targeted$...`, `Remembered$...`, `Sacrificed$...`, `TriggeredCard$...`, with math suffixes such as `/Plus.N` and `/HalfDown`.
- **Filters** (`ValidTgts$`, `ValidCards$`, `ChangeType$`): Forge's `Type.Prop+Prop,Type2` grammar, with a table of props.
- **Effects** (`SP$/AB$/DB$`), chained with `SubAbility$` and guarded by `Condition...$` params. `Defined$` names who or what they act on.
- **Triggers** (`T:Mode$`), **statics** (`S:Mode$`), **replacements** (`R:Event$`) and **keywords** (`K:`).

An unknown expression, prop or param marks the card as not fully supported and falls back to manual. A few families of setting names are exempt from that check (`isCommonParam` and the list beside it in `support.ts`), so a card can still count as full while one of those is ignored. How to add one is in [REGISTRY.md](packages/engine/REGISTRY.md).

**Coverage tool** (`npm run coverage -w @commandery/engine`): runs `cardSupport()` over every Commander-legal card and writes `data/generated/support.json`, plus a report of what is missing, sorted by how many cards each gap would unlock. It shows that a card's script is handled, not that the result is right. Tests, reports from real games and the overnight bot games (`packages/engine/src/tools/nightly`) cover that.

### 4.7 Manual mode
- `manualResolve` decision: issued when an unsupported effect resolves (with the oracle text), and when a card is marked manual and its ability is activated or triggers (triggers from `manual` cards are not auto-detected, so their controller can add a "trigger reminder" via `note` and resolve with tools).
- Manual tools (`ManualOp`): allowed for the player with priority or a manualResolve. Every op is logged as `kind:'manual'` with the actor's name. Opponents can always see what changed. This matches how Commander is played on Cockatrice and untap.in today.

### 4.8 Practice bot
`botRespond(game, player, level)` plays easy, normal or hard from what that seat can see, never from hidden cards, and must never send an illegal response. `npm run arena -w @commandery/engine` measures the levels against each other.

---

## 5. Card data and server

### 5.1 Card data (`packages/carddb`, `packages/shared/src/deck.ts`)
- Parse every `cardsfolder/**/*.txt` (multi-face via `ALTERNATE`, `AlternateMode:` → layout), `editions/*.txt` (pick the newest paper printing with a Scryfall code for the image; release date; rarity), `formats/Casual/Commander.txt` (banned list; legality = legal unless banned, or the card is not tournament-legal: Un-set silver border/acorn, Alchemy (A-) cards, "Conspiracy" types, attractions, stickers, test cards — derive from edition `Type=` (Funny, Online-only, Digital) — a card is legal if it has at least one printing in a non-funny, non-digital set), `lists/*` (Game Changers, MLD, extra turns, combos), precons (`*.dck`), tokenscripts.
- Color identity: mana symbols in the cost of all faces, color indicator (`Colors:`), and mana symbols in rules text (Oracle) excluding reminder text in parentheses. Hybrid counts both colors. Phyrexian counts its color.
- Commander eligibility: Legendary Creature (front face); "can be your commander" in Oracle; Legendary Vehicle/Spacecraft only if it has the text; Backgrounds via Choose a Background. Partner kinds from K: lines.
- maxCopies: Basic lands and "A deck can have any number of cards named" = 999 (a plain number keeps the JSON clean); "up to seven/nine" = 7/9.
- Outputs (written to `data/generated/`): `cards.full.json` (CardDef[]), `cards.client.json` (ClientCard[], no scripts, minified), `tokens.json`, `precons.json`, `brackets.json`, `meta.json` (counts, build date, Forge commit).
- `deck.ts`: `parseDeckText` (accepts "1 Sol Ring", "1x Sol Ring (CMM) 400", Moxfield/Archidekt exports, `Commander:` sections / `*CMDR*` markers, "Sideboard" ignored), `exportDeckText`, `validateDeck` (exact Commander rules: 100 total incl. commanders; singleton except maxCopies; every card in the commander(s)' combined color identity; banlist; commander eligibility; partner pairing legality; Background pairing; unknown card names are errors), `estimateBracket` (Forge's algorithm: MLD → 4, chained extra turns → 4, extra turns 2/3/4+ → 2/3/4, Game Changers 1–3 → 3, 4+ → 4, late combos → 3, early combos → 4; return reasons). Bracket 5 is never auto-assigned; it is only declared by the player.

### 5.2 Server (`apps/server`)
HTTP server (node:http): serves the built web app, `/cards.client.json` (gzip + ETag + long cache), `/precons.json`, `/brackets.json`, `/support.json`, `/health`. WebSocket (`ws`) implementing `protocol.ts`:
- **Sessions:** guest by default (random name collisions resolved with a suffix); register/login with scrypt-hashed passwords in SQLite; tokens for resume; one connection per user (a new connection takes over).
- **Lobby:** online users, open tables, live games, chat (rate limited, 300 chars, basic profanity off by default, `/commands` limited to `/me`), PMs.
- **Tables:** create/join/leave/kick/ready/start, deck validated server-side on join and setDeck, host migration on leave, bots allowed (unrated), password tables.
- **Queue:** per (format, podSize, bracket), first-come; bracket matching exact first, then ±1 after 60s; pods form when full.
- **Challenges:** one on one.
- **Games:** create via `createGame` with crypto seed; route inputs; push views on version change (debounced 16ms); per-player chess clock (default 10-min bank + 30s per decision increment, configurable). When the bank runs out, `timeoutDefault()` is applied. Three consecutive timeouts, or 2 min disconnected with the bank empty, = auto-concede. Reconnect restores the view. Spectators get `view(null)`. Bots act after a small delay.
- **Persistence (node:sqlite):** users, their decks and settings, ratings (per format), games (id, format, seed, players, decks JSON, input log JSON, result, timestamps), so every game is replayable by re-running inputs.
- **Ladder:** multiplayer Elo, pairwise by placement, K = 32/(N−1), start 1000, only rated games, only registered human players, one rating for duels and one for pods, repeated opponents count less (see README, "What is rated"). Three-month seasons with a soft reset and ranks from the 10th game (`packages/shared/src/ranks.ts`).
- **Meta:** aggregate from stored games: commander (pair) usage %, wins, win delta vs 1/podSize, card inclusion %, color identity table, filter by period and bracket; games between people by default, games with bots separately, no Planechase or Archenemy. **Tiers:** among commanders with ≥10 games in the window, score = Bayesian win rate (prior = expected win rate, weight 20 games) × log(1+games); S = top 5%, A = next 15%, B = next 30%, C = next 30%, D = rest. Cached 5 min. `npm run seed:sim -w @commandery/server` plays N bot-vs-bot precon games to populate a dev database, flagged `simulated: true` and shown with a banner.
