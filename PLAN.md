# Commandery — build plan (v1: Commander)

A Pokémon-Showdown-style site for Magic: The Gathering Commander. You open it in a browser, build a deck from the full card pool, queue or open a table, and play people anywhere with rules enforced by the server. It also has a ladder and a meta/tiers page driven by real game data.

Status: v1 = **Commander (2–4 player free-for-all)**, **Duel Commander** and **Brawl** (one on one), and **Oathbreaker** (2–4 players).

## 0. Revision 2 — binding changes after the independent review

These override anything below that conflicts.
1. **Contracts revised** (`shared/game.ts`, `protocol.ts`, `cards.ts`, `engine/api.ts`):
   - Every `Decision` has an `id`, and responses echo `decisionId`. `LegalAction`s have ids, and the client answers `{kind:'action', actionId}`.
   - Client game messages carry the `version` they acted on. Stale input → `error{code:'stale'}`.
   - Reveals: a `revealed` window list, `LogEntry.visibleTo` and `refs`, private log entries. Hidden candidates of a `chooseCards` are added only to the chooser's view while pending.
   - Seed: a 128-bit+ hex string, never sent to clients.
   - Other additions: `ChoicePurpose`; X, modes and kicker on stack items; machine-readable mana source options; `CommanderState` and `CommanderKey` (`owner:cardId`); `StopSettings`; tie-aware `placements`; `inputLog()` and `replayGame()`; reconnect info in `welcome`; ping/pong; a clock envelope; a separate spectator chat room; `cancelChallenge` and `rematch`; `addBot` with a precon.
2. **Manual-tool permissions** are as documented above `ManualOp` in game.ts (plus, after review: in **rated** games, plain-priority tools are limited to note/reveal/tap/attach/transform/turnFaceUp, and everything else is available only during a manualResolve):
   - Self-scope is always allowed when the player holds priority or a manualResolve.
   - During a manualResolve, the player may also touch objects and players the ability affects.
   - Otherwise, other players' things are refused in rated games and need consent in unrated games.
3. **Free mulligan:** `'always'` for casual Commander, 1v1 included (documented choice). Mulligans proceed in turn order from the starting player. After all keep, each player who took mulligans gets an `arrange` decision (piles `bottom`) for the cards to put on the bottom, in turn order.
4. **Interpreter priorities** (tiers, in order; measured coverage reported, *not* a release gate):
   - Tier 1: ChangeZone, ChangeZoneAll, Pump, PumpAll, Draw, Token, PutCounter, PutCounterAll, DealDamage, DamageAll, Mana, GainLife, LoseLife, Destroy, DestroyAll, Tap, Untap, Discard, Sacrifice, Mill, Counter, Scry, Surveil, Dig, Charm, Effect (basic), Cleanup, TargetOnly. Triggers ChangesZone, Phase, Attacks, SpellCast, DamageDone, Drawn. Statics Continuous (P/T, keywords), ReduceCost, CantAttack, CantBlock, CantBlockBy. Evergreen keywords.
   - Tier 2: the rest of §4.6's list.
   - **Always manual in v1:** Mutate, Station, Initiative/Dungeons, Phasing, Cumulative upkeep, Sticker/Attraction, layer-dependency cards (Humility, Opalescence) → `partial`.
5. **Registry contract** (WS-B delivers, so C1 and C2 can run in parallel): `packages/engine/src/registry.ts` exports `registerEffect(api, handler)`, `registerTrigger(mode, matcher)`, `registerStatic(mode, applier)`, `registerReplacement(event, handler)`, `registerKeyword(name, impl)`, `registerFilterProp(prop, predicate)` and `registerValue(name, fn)`. There is one file per API under `effects/`, `triggers/`, `statics/`, `replacements/`, `keywords/`, auto-imported by an index.
   - An unregistered API, param, prop or value is reported by `cardSupport` and resolved via manualResolve at runtime.
   - Handlers must declare the params they understand (`handledParams`). Unknown params make the card `partial` (coverage), never silently ignored.
6. **Mock for parallel work (WS-0, orchestrator):** `packages/engine/src/mock.ts` implements `Game` with a scripted sequence covering every Decision kind, so the server and web workstreams can run end to end before the real engine lands. Fixtures go in `packages/shared/fixtures/*.json`.
7. **Security (WS-D DoD):**
   - WebSocket: check `Origin`, cap frames at 64 KB, rate-limit per connection.
   - Decks: at most 200 lines and 120 characters per name, resolved server-side.
   - Sessions: hash session tokens at rest and expire them; reserve registered names.
   - Table passwords: scrypt.
   - Engine errors: wrap every call in try/catch, so an engine error aborts that game (unrated) and never takes the process down.
   - Bots: cap think time.
   - Chat: render as text only.
8. **Definitions of done (measurable):**
   - WS-A: spot checks pass (Atraxa WUBG, Sacred Foundry RW, Fire // Ice, Delver, Bonecrusher Giant, Mana Crypt banned, Black Lotus banned, Vanguard not_legal, A-cards not_legal); unresolved precon cards are listed in meta.json.
   - WS-B: the scenario suite includes a 4-player game with commander tax, commander damage lethal and a player leaving; the bot handles every decision kind; 200-game soak with 0 exceptions.
   - WS-D: 4-client network game test, reconnect test, stale-input test.
   - WS-E: renders every decision kind against the mock; `vite build` passes.

---

## 1. Goals and non-goals

### v1 must do
1. **Every card in the database.** All ~34.5k unique cards, searchable, with Commander legality, color identity, Game Changer flags, and images that load in the browser.
2. **Deckbuilder (the "teambuilder").** Fast search and filters, commander + partner/background slots, live validation (100 cards, singleton, color identity, banlist, commander eligibility), bracket estimate, text import/export, 188 official precons importable in one click. Decks are stored in the browser, like Showdown.
3. **Play anyone, anywhere.** Lobby with chat, open tables (2–4 seats, bracket tag, rated/unrated, optional password), a matchmaking queue (pod size + bracket), direct challenges, spectating, reconnecting.
4. **Server-authoritative rules engine.** It handles turn structure, priority, the stack, mana and costs, combat, state-based actions, and all Commander rules (40 life, command zone, commander tax, the 21-damage rule, commander zone replacement, free first mulligan). The card script interpreter automates as many cards as possible.
5. **Honest fallback, never a dead end.** When the engine can't automate an ability, it says so. The controller gets a *Resolve manually* prompt and Cockatrice-style table tools (move, tap, counters, life, tokens, draw, and so on). Every manual action is logged publicly. Each card shows a support badge (Full / Partial / Manual) in the deckbuilder.
6. **Ladder and meta.** Multiplayer Elo, usage and win rates for commanders and cards, tiers (S–D), and breakdowns by color identity and bracket.
7. **Game modes and brackets explained.** In-site reference pages for Commander rules, the five Commander Brackets, the Game Changers list, and the banlist, generated from the same data the validator uses.
8. **A practice bot**, so a single person can test decks and the site works with no one else online.

### Not in v1
Other formats (Standard, Modern and so on), drafting, real-money anything, mobile apps, user-uploaded card images, a strong AI.

---

## 2. Key decision: why not XMage (yet)

The earlier recommendation was to reuse XMage's Java engine. In this build environment, **Maven Central is unreachable**, so XMage (and Forge's Java engine) can't be compiled here. GitHub *is* reachable, and Forge's repository has the best open machine-readable card data available. It covers:

- `cardsfolder/` — 34,482 card scripts. Each has mana cost, types, P/T, Oracle text **and** abilities written in Forge's ability DSL (`A:SP$ DealDamage | ValidTgts$ Any | NumDmg$ 3`).
- `editions/` — every set, with collector numbers and Scryfall codes, used for images and release dates.
- `formats/Casual/Commander.txt` — banlist. The Duel Commander and Oathbreaker ones are kept in `packages/carddb/src/` (`duelCommander.ts`, `oathbreaker.ts`), because Forge's lag behind; Brawl uses `Brawl.txt` with the corrections in `brawl.ts`.
- `lists/gamechangers.txt` (53 cards), `commander-bracket-combos.txt` (2,172 combos), `mass-land-denial.txt`, `extra-turns.txt`, `chained-extra-turns.txt`.
- 188 official Commander precon decklists.
- `tokenscripts/` — 864 token definitions.

**So v1 has its own TypeScript engine that interprets Forge's card DSL.** The DSL is regular, and a small set of effect types covers most cards (measured across all cards: ChangeZone 6.8k, Pump 4.4k, Draw 3.9k, Token 3.7k, PutCounter 3.4k, DealDamage 2.9k, Mana 2.6k ... the top 40 effect APIs cover the large majority). Anything outside the interpreter's coverage falls back to manual resolution instead of breaking.

The engine sits behind a narrow interface (`packages/engine/src/api.ts`). If more automation is needed later, an XMage-backed implementation of the same `Game` interface can be swapped in on a machine with Maven access (Phase 3).

Licensing: Forge data is GPL-3.0. Commandery will be GPL-3.0 to match, and README credits Forge. Card names and Oracle text belong to Wizards of the Coast. The site is non-commercial fan content with no ads and no paywalls, and it shows WotC's Fan Content disclaimer. Card images are **not hosted**. Browsers load them from Scryfall's `cards.scryfall.io` at addresses the card data already holds (`packages/carddb/pictures.tsv`). Only the few it does not hold are resolved through Scryfall's `POST /cards/collection` API (75 cards per request, throttled to well under 10 req/s). They cache the returned `cards.scryfall.io` image URLs in IndexedDB and load images from that CDN. A "text-only cards" setting turns images off entirely.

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

Contracts already written (agents must not change them without orchestrator approval):
- `packages/shared/src/cards.ts` — CardDef, ClientCard, ScriptAbility, TokenDef, PreconDeck, BracketData
- `packages/shared/src/game.ts` — GameView, Decision, DecisionResponse, ManualOp, DeckList, FORMATS
- `packages/shared/src/protocol.ts` — ClientMsg / ServerMsg
- `packages/shared/src/deck.ts` — validator and bracket function signatures
- `packages/engine/src/api.ts` — Game, createGame, botRespond, cardSupport, loadCardDatabase

---

## 4. Rules engine design (packages/engine)

### 4.1 State model
- `GameState`: players (life, poison, counters, mana pool, commander tax, commander damage taken keyed `owner:cardId`, lands played, status), objects (`GameObject`: def, faceIndex, owner, controller, zone, tapped, summoning-sick flag set on ETB, damage, counters, attachments, token flag, isCommander, face-down, phased, timestamps), zone order arrays per player plus a shared stack, turn/step/active/priority, combat state, continuous effects list (with timestamp/duration/layer), delayed triggers, pending trigger queue, an RNG (seeded mulberry32), log, version.
- **New object id on every zone change** (rule 400.7). `lastKnownInfo` is kept for "dies" triggers and LTB references.
- Characteristics are **computed** via `characteristics(obj)`. It applies continuous effects in layer order: 1 copy, 2 control, 3 text (skipped), 4 type, 5 color, 6 abilities add/remove, 7a CDA, 7b set P/T, 7c modify P/T and counters, 7d switch. Timestamps order effects within a layer. Dependencies are not modeled in v1, a documented simplification.

### 4.2 Turn and priority loop
- Steps: untap → upkeep → draw (skipped for the first player's first turn only in 2-player games, per rule 103.8) → main1 → beginCombat → declareAttackers → declareBlockers → firstStrikeDamage (only if any first/double strike) → combatDamage → endCombat → main2 → end → cleanup (discard to 7, damage wears off, "until end of turn" effects end).
- Priority rounds: active player first. The stack resolves the top item when all non-eliminated players pass in succession with no action between. A step ends when all pass with an empty stack. Mana pools empty between steps.
- Before anyone gets priority: run state-based actions (SBA) to a fixed point, then put waiting triggers on the stack in APNAP order. When one player controls several simultaneous triggers they get an `arrange` decision to order them, auto-skipped when the order can't matter (identical sources) or there is only one.
- The decision pump is a single loop that advances the game until it needs input, then exposes exactly one `pending()` decision.
- **Auto-pass (stops):** `Game.setStops(player, StopSettings)` / `GameInput{type:'setStops'}`. With an empty stack, a player only receives priority in steps listed in their stops (DEFAULT_STOPS). They always receive it when the stack is non-empty, when something targets them or their permanents, and as a defending player in declareBlockers. A `pass` action with `until` yields until that point.
  - **Smart auto-pass (round 1, default on, `StopSettings.autoPassNoActions`):** a priority decision is skipped for a player whose only legal actions are passes and mana abilities (no castable spell, no non-mana activation, no special action), with an empty or non-empty stack and whether or not the step is one of their stops. It is computed from state at the moment priority would be given (never recorded as an input), so replays reproduce it exactly. Exception: on their own main phases (steps in `myTurn`, empty stack) a player who controls a permanent the engine only partly automates keeps the stop, because manual table tools need priority.
  - **Auto-pick / auto-pay (round 1):** `autoPick` (default on) answers forced choices (targets/cards/options with exactly `min` legal answers; a private "Auto: ..." log line records hidden-zone picks). `autoPay` (`'whenUnambiguous'` default, `'always'`, `'never'`) skips the pay panel when every possible payment taps the same interchangeable sources.

### 4.3 State-based actions (rule 704), all in v1
Life ≤ 0; drew from an empty library; 10+ poison; **21+ combat damage from a single commander**; toughness ≤ 0; lethal damage or deathtouch damage (unless indestructible); planeswalker with 0 loyalty; legend rule; unattached or illegal Auras → graveyard; illegal Equipment/Fortification attachment → unattach; +1/+1 and −1/−1 counter annihilation; token in a non-battlefield zone ceases to exist; copy of a spell off the stack ceases to exist; a Saga whose lore count ≥ its final chapter, with nothing on the stack from it, is sacrificed; battle with 0 defense.
**Commander zone (rule 903.9):** (a) If a commander is in a graveyard or exile and was put there since the last SBA check, its owner may put it into the command zone. This is a state-based action, so "dies"/LTB triggers still happen first (a `chooseOption` with purpose `commanderZone` is asked during the SBA check). (b) If a commander would be put into a hand or library from anywhere, its owner may put it into the command zone instead. This is a replacement effect, asked at the time of the move.
A player losing (or conceding) in multiplayer leaves the game (rule 800.4a). All objects they own leave the game. Their spells and abilities on the stack, and delayed or waiting triggers they control, cease to exist. Objects they control but don't own are exiled, and control effects they created end. Commander damage their commander already dealt stays. Monarch passes to the active player (or the next in turn order if the leaver was active). If the leaver was the active player, the turn continues with no active player until it ends, then the next player takes a turn (rule 800.4i simplification: the engine ends the turn immediately).

### 4.4 Casting and activating
- Legal action generation at priority covers: play land (one per turn plus "additional land" statics; timing = own main phase, empty stack); cast a spell from hand (timing: sorcery speed unless instant/flash/"CastWithFlash" static); cast commander from command zone with tax `{2}×times cast`; alternative zones (flashback, escape, foretell — the latter two partial); MDFC back faces; adventure halves; split halves; activate abilities (respecting `ActivationLimit$`, `SorcerySpeed$`, `ActivationZone$`, `PlayerTurn$`); mana abilities.
- **Casting procedure (601.2):** announce → choose modes (Charm) → choose X → choose targets (`chooseTargets`; every TargetSpec lists the legal refs) → total cost (reductions/increases from statics: `ReduceCost`, `RaiseCost`, commander tax, kicker/additional costs as `chooseOption`) → `payMana` (auto-pay solver or explicit taps; pool mana first) → non-mana costs (tap, untap, sacrifice, discard, pay life, exile from graveyard, remove counters, tapXType) via `chooseCards` → spell becomes cast → SpellCast triggers.
- **Auto-pay solver:** a backtracking match of cost symbols (generic, colored, hybrid, two-brid, Phyrexian with optional life payment, colorless `{C}`, snow `{S}`, X) to available pool + untapped mana sources' produced options. It prefers sources that produce fewer colors and lands over creatures. Commander-identity mana rules: mana of colors outside the identity is fine to produce. (Rule 903.9's old "produce colorless instead" rule is gone, so it is not implemented.)
- Cancel during casting rolls back to the pre-announce snapshot (the state is cloned before announcing). This is legal because nothing is revealed until the spell is cast.

### 4.5 Combat
`declareAttackers`: each untapped creature without summoning sickness (or with haste) and without defender can attack any opponent or a planeswalker/battle that opponent controls (battles: the defending player is the protector). Handles vigilance, "can't attack", must-attack, menace (enforced at blocks), and attack taxes (Propaganda / Ghostly Prison via static `CantAttackUnless`, partial). `declareBlockers`: each defending player in turn order declares blocks against attackers attacking them or their permanents. Covers flying/reach, menace (≥2 blockers), "can't be blocked", landwalk, protection, shadow, horsemanship (rare; partial), and multiple blocks for "can block additional creatures". Damage handles first strike, double strike, trample, deathtouch, lifelink and infect/wither (counters). **There is no damage assignment order** (removed with Foundations, Nov 2024). An attacker blocked by multiple creatures assigns its damage freely among them via a `distribute` decision (auto-skipped when there is a single blocker). With trample, lethal damage (1 if deathtouch) must be assigned to every blocker before any goes to the player or planeswalker. Blockers blocking multiple attackers distribute the same way. **Commander damage** is tracked when the source is a commander object dealing combat damage to a player.

### 4.6 Card script interpreter
Each ability line is compiled once per CardDef into an executable `AbilityPlan` (memoized). Pieces:
- **Value expressions:** integers, `X` (announced), SVar references, `Count$...` (CardTypes/Valid counters, YourLifeTotal, CardsInYourHand, Valid <filter>, Domain, Devotion...), `Targeted$CardPower/CardToughness/CardManaCost`, `Remembered$...`, `Sacrificed$...`, `TriggeredCard$...`, with `/Plus.N`, `/Minus.N`, `/Times.N`, `/HalfDown` and similar math suffixes. Unknown expression → the ability is classified unsupported (coverage) and falls back to manual.
- **Filters** (`ValidTgts$`, `ValidCards$`, `ChangeType$`): Forge's `Type.Prop+Prop,Type2` grammar. Props cover YouCtrl/OppCtrl/YouOwn, nonLand, nonToken, Other, Self, tapped/untapped, attacking/blocking, powerLEX/GEN/EQN, cmcLEX..., named, sharesColorWith, withFlying etc., Creature.Legendary, card colors, counters (counters_GE1_P1P1). This is a big grammar module with a table of props. Unknown prop → unsupported.
- **Effect APIs** — tier 1 (must ship): ChangeZone (incl. Hidden origin = search library / hand / graveyard with `chooseCards`), ChangeZoneAll, Pump, PumpAll, Draw, Token (via tokenscripts, TokenAmount, TokenOwner), PutCounter, PutCounterAll, RemoveCounter, DealDamage, DamageAll, Mana (Produced$ incl. Any/Combo/Chosen, Amount), Effect (one-shot continuous effects with StaticAbilities/Triggers/Duration), GainLife, LoseLife, Destroy, DestroyAll, Tap, TapAll, Untap, UntapAll, Discard, Sacrifice, SacrificeAll, Mill, Counter, Scry, Surveil, Dig, DigUntil, Charm, Animate, AnimateAll, Attach, GainControl, Fight, Regenerate, Proliferate, Investigate, Clone, CopyPermanent, CopySpellAbility, SetState (transform), Cleanup, TargetOnly, ChooseCard, ChooseColor, ChooseType, ChoosePlayer, GenericChoice, Reveal, RevealHand, PeekAndReveal, RepeatEach, DelayedTrigger, ImmediateTrigger, StoreSVar, Play (cast without paying), Bounce via ChangeZone, Amass, Explore, Connive, Goad, Monarch, Initiative (partial: take initiative only), FlipCoin, RollDice, Shuffle, ExtraTurn, AddTurn, SkipPhase (partial), PreventDamage, ReplaceEffect (simple), Bookkeeping.
  - SubAbility chains (`SubAbility$ DBxxx`) and Conditions (`ConditionDefined$/ConditionPresent$/ConditionCompare$`, `ConditionCheckSVar$`) are supported generally.
  - `Defined$` references: You, Targeted, TargetedController, TargetedOwner, Self, Enchanted, Equipped, Remembered, Imprinted, TriggeredCard, TriggeredPlayer, Player, Opponent, ChosenCard, etc.
- **Triggers** (`T:Mode$`): ChangesZone (ETB / dies / LTB / to graveyard from anywhere), ChangesZoneAll, Phase (upkeep / draw / end of turn / combat / main), Attacks, AttackersDeclared, Blocks, AttackerBlocked, AttackerUnblocked, SpellCast (ValidCard / ValidActivatingPlayer), DamageDone, DamageDoneOnce, Drawn, Sacrificed, Discarded, LifeGained, LifeLost, CounterAdded, Taps, TapsForMana (mana triggers resolve immediately), Cycled, BecomesTarget, TurnFaceUp, Always (state triggers), NewMonarch, Explored. Intervening-if (`CheckSVar$`, `IsPresent$`) is respected. `OptionalDecider$ You` gives the controller a yes/no.
- **Statics** (`S:Mode$`): Continuous (Affected/AddPower/AddToughness/AddKeyword/RemoveAllAbilities/AddType/SetPower/SetColor/CharacteristicDefining/MayPlay/AddHiddenKeyword...), ReduceCost, RaiseCost, CantAttack, CantBlock, CantBlockBy, CantBeCast, CantBeActivated, CastWithFlash, MustAttack, CanAttackDefender, MinMaxBlocker, CantTarget (hexproof-like), CantGainLife, CantDraw (partial), Panharmonicon (extra ETB triggers).
- **Replacements** (`R:Event$`): Moved (ETB tapped, "if it would die exile instead", Rest in Peace), DamageDone (prevention / doubling), CreateToken (doublers), AddCounter (doublers), Draw (partial), GainLife (partial). Unsupported replacements → the card is marked partial, and the table tools cover them.
- **Keywords** (`K:`): Flying, Reach, Trample, Vigilance, Haste, First Strike, Double Strike, Deathtouch, Lifelink, Menace, Defender, Indestructible, Hexproof, Shroud, Ward:N (counter unless pay), Protection from X, Flash, Enchant (aura targeting), Equip:N, Cycling/TypeCycling, Kicker, Multikicker (partial), Flashback, Convoke, Delve, Affinity, Changeling, Devoid, Prowess, Landwalk, Partner variants (deck-building only), etbCounter, ETBReplacement (tapped / choose), Crew, Toxic, Infect, Wither, Undying, Persist, Unearth, Madness (partial), Cascade, Storm, Ninjutsu, Mutate (manual), Morph/Megamorph/Disguise (face-down 2/2 + turn face up), Saga chapters (`Chapter`), Class levels, Station (manual), Suspend (partial), Cumulative upkeep (partial), Annihilator, Exalted, Myriad (partial), Evolve, Training, Mentor, Backup, Bushido, Flanking, Rampage, Battle cry, Afflict, Melee, Dethrone, Extort, Riot, Unleash, Fabricate, Bloodthirst, Exploit, Living weapon, Totem armor/Umbra armor, Split second, Phasing (partial), Shadow, Horsemanship, Fear, Intimidate, Skulk.
- **Coverage tool** (`npm run coverage -w @commandery/engine`): runs `cardSupport()` over every Commander-legal card and writes `data/generated/support.json`, plus a markdown report of the top missing APIs, params and props, sorted by how many Commander-legal cards each would unlock. **Target for v1: ≥ 70% of Commander-legal cards `full`, ≥ 90% `full`+`partial`.** These are measured numbers, not claimed.

### 4.7 Manual mode
- `manualResolve` decision: issued when an unsupported effect resolves (with the oracle text), and when a card is marked manual and its ability is activated or triggers (triggers from `manual` cards are not auto-detected, so their controller can add a "trigger reminder" via `note` and resolve with tools).
- Manual tools (`ManualOp`): allowed for the player with priority or a manualResolve. Every op is logged as `kind:'manual'` with the actor's name. Opponents can always see what changed. This matches how Commander is played on Cockatrice and untap.in today.

### 4.8 Practice bot
Heuristic `botRespond`: keep hands with 2–5 lands; play a land each turn; cast the most expensive affordable permanent, then ramp, then removal targeting the biggest threat of the opponent with the highest board power; attack with creatures that survive or trade favorably, the opponent with the lowest life first; block to prevent lethal or to trade up; choose minimum or neutral options otherwise; `manualResolve` → `done`. The bot must never send an illegal response (property-tested by running 200 seeded bot-vs-bot games with precon decks to completion or a 40-turn cap, with zero exceptions).

---

## 5. Workstreams (agents)

Orchestrator: Opus (this session) owns contracts, integration, reviews and final QA. Builders: Sonnet agents (Haiku for mechanical subtasks). Each builder gets: this plan, the contract files, its folder, a definition of done, and "don't edit outside your folder; request contract changes".

### 5.1 WS-A Card DB (`packages/carddb`, plus `packages/shared/src/deck.ts`) — Sonnet
- Parse every `cardsfolder/**/*.txt` (multi-face via `ALTERNATE`, `AlternateMode:` → layout), `editions/*.txt` (pick the newest paper printing with a Scryfall code for the image; release date; rarity), `formats/Casual/Commander.txt` and `DuelCommander.txt` (banned list; legality = legal unless banned, or the card is not tournament-legal: Un-set silver border/acorn, Alchemy (A-) cards, "Conspiracy" types, attractions, stickers, test cards — derive from edition `Type=` (Funny, Online-only, Digital) — a card is legal if it has at least one printing in a non-funny, non-digital set), `lists/*` (Game Changers, MLD, extra turns, combos), precons (`*.dck`), tokenscripts.
- Color identity: mana symbols in the cost of all faces, color indicator (`Colors:`), and mana symbols in rules text (Oracle) excluding reminder text in parentheses. Hybrid counts both colors. Phyrexian counts its color.
- Commander eligibility: Legendary Creature (front face); "can be your commander" in Oracle; Legendary Vehicle/Spacecraft only if it has the text; Backgrounds via Choose a Background. Partner kinds from K: lines.
- maxCopies: Basic lands and "A deck can have any number of cards named" = Infinity (serialize as `-1`? — **use a large number 999** to keep JSON clean); "up to seven/nine" = 7/9.
- Outputs (written to `data/generated/`): `cards.full.json` (CardDef[]), `cards.client.json` (ClientCard[], no scripts, minified), `tokens.json`, `precons.json`, `brackets.json`, `meta.json` (counts, build date, Forge commit).
- `deck.ts`: `parseDeckText` (accepts "1 Sol Ring", "1x Sol Ring (CMM) 400", Moxfield/Archidekt exports, `Commander:` sections / `*CMDR*` markers, "Sideboard" ignored), `exportDeckText`, `validateDeck` (exact Commander rules: 100 total incl. commanders; singleton except maxCopies; every card in the commander(s)' combined color identity; banlist; commander eligibility; partner pairing legality; Background pairing; unknown card names are errors), `estimateBracket` (Forge's algorithm: MLD → 4, chained extra turns → 4, extra turns 2/3/4+ → 2/3/4, Game Changers 1–3 → 3, 4+ → 4, late combos → 3, early combos → 4; return reasons). Bracket 5 is never auto-assigned; it is only declared by the player.
- Tests: vitest. Atraxa identity WUBG; Delver DFC parse; split card Fire // Ice; Sol Ring legal; Mana Crypt banned; an Un-card not legal; precons all validate except documented exceptions; bracket of a precon is ≤ 3.

### 5.2 WS-B Engine core (`packages/engine`) — Sonnet
State, zones, turn and priority loop, SBA, casting/cost payment/auto-pay, combat, commander rules, multiplayer elimination, continuous effects and layers framework, decision pump, views and redaction, manual ops, `createGame`, `loadCardDatabase`, effect/trigger/static/keyword **registries** with a handful of built-ins (Mana, Draw, DealDamage, GainLife, ChangeZone basic, Destroy, Pump, Token, ETB/dies triggers, Flying/Haste/etc.) so the loop is testable end-to-end. Tests: rules scenarios written as scripts (`given board … when … then …`).

### 5.3 WS-C Interpreter breadth (`packages/engine/src/effects|triggers|statics|keywords|filters|values`) — 2 Sonnet agents in sequence after WS-B, split by directory: C1 effects + values + filters; C2 triggers + statics + replacements + keywords. Coverage tool and report. Driven by the coverage report until the targets are hit.

### 5.4 WS-D Server (`apps/server`) — Sonnet
HTTP server (node:http): serves the built web app, `/cards.client.json` (gzip + ETag + long cache), `/precons.json`, `/brackets.json`, `/support.json`, `/health`. WebSocket (`ws`) implementing `protocol.ts`:
- **Sessions:** guest by default (random name collisions resolved with a suffix); register/login with scrypt-hashed passwords in SQLite; tokens for resume; one connection per user (a new connection takes over).
- **Lobby:** online users, open tables, live games, chat (rate limited, 300 chars, basic profanity off by default, `/commands` limited to `/me`), PMs.
- **Tables:** create/join/leave/kick/ready/start, deck validated server-side on join and setDeck, host migration on leave, bots allowed (unrated), password tables.
- **Queue:** per (format, podSize, bracket), first-come; bracket matching exact first, then ±1 after 60s; pods form when full.
- **Challenges:** 1v1 Commander.
- **Games:** create via `createGame` with crypto seed; route inputs; push views on version change (debounced 16ms); per-player chess clock (default 10-min bank + 30s per decision increment, configurable). When the bank runs out, `timeoutDefault()` is applied. Three consecutive timeouts, or 2 min disconnected with the bank empty, = auto-concede. Reconnect restores the view. Spectators get `view(null)`. Bots act after a small delay.
- **Persistence (node:sqlite):** users, ratings (per format), games (id, format, seed, players, decks JSON, input log JSON, result, timestamps), so every game is replayable by re-running inputs.
- **Ladder:** multiplayer Elo, pairwise by placement, K = 32/(N−1), start 1000, only rated games, only registered human players, one rating for duels and one for pods, repeated opponents count less (see README, "What is rated"). Three-month seasons with a soft reset and ranks from the 10th game (`packages/shared/src/ranks.ts`).
- **Meta:** aggregate from stored games: commander (pair) usage %, wins, win delta vs 1/podSize, card inclusion %, color identity table, filter by period and bracket; games between people by default, games with bots separately, no Planechase or Archenemy. **Tiers:** among commanders with ≥10 games in the window, score = Bayesian win rate (prior = expected win rate, weight 20 games) × log(1+games); S = top 5%, A = next 15%, B = next 30%, C = next 30%, D = rest. Cached 5 min. `npm run seed:sim -w @commandery/server` plays N bot-vs-bot precon games to populate a dev database, flagged `simulated: true` and shown with a banner.
- Tests: protocol integration test that opens 4 ws clients, makes a table, plays a full bot-driven game to the end through the network layer, and checks ladder/meta output.

### 5.5 WS-E Web client (`apps/web`) — Sonnet
React 19 + Vite + react-router, Zustand for state, no UI kit (hand-written CSS, dark theme, Showdown-like density). It loads `cards.client.json` once (cached in IndexedDB keyed by `cardDbVersion`) and indexes it in a Web Worker for fast search.
Pages:
- `/` **Home/Lobby**: login box, queue panel (deck picker, pod size, bracket), open tables list + create table, live games (spectate), online users, lobby chat, PMs.
- `/decks` **Deckbuilder**: deck list sidebar (localStorage, folders), editor with commander slots, search (name / oracle text / type / subtype / colors with identity mode / CMC range / rarity / Game Changer / support level / legal-only toggle, sort by name/cmc/newest), results grid (image or text card mode), add/remove, grouped deck view by type with counts and a mana curve, validation panel (errors, warnings, color identity pips, bracket estimate with reasons), import (paste text / precon picker) and export (copy text), "Test hand" goldfish (draw 7 / mulligan).
- `/game/:id` **Table**: 2–4 seat layout (you at the bottom); for each player: life, poison, commander damage matrix, counters, hand count, library count, command zone, graveyard/exile viewers, battlefield grouped (lands / creatures / other) with tapped rotation, counters, P/T, damage, attack and block arrows; stack panel; your hand. The decision panel renders every `Decision` kind: priority buttons from LegalAction (and clicking a card in hand or on the battlefield shows its actions), attackers (click creature → choose defender), blockers (click blocker → attacker), targets (highlight legal), chooseCards (modal grid), arrange (drag between piles), options, number, payMana (Auto pay / click sources), manualResolve (oracle text + Done), distribute. Manual tools in a right-click / long-press menu on any card and player (move to zone, tap, counters, token search from tokens.json, life ±, commander damage). Log with linkified objects (hover = card preview), game chat, timer display, concede, spectator mode, card hover zoom.
- `/ladder`, `/tiers` (commanders and cards tables with tier badges, period and bracket filters, simulated banner), `/formats` (Commander rules summary, brackets 1–5 explained, live Game Changers list, banlist, links to official pages), `/cards` (card search plus a card detail page with legality, support level and which commanders use it from meta), `/settings` (text-only cards, image size, auto-pass stops, sounds off), `/replay/:id`.
- Mobile-usable layout (stacked) but desktop-first.
- Tests: vitest for stores and utilities. The orchestrator runs Playwright E2E in QA.

### 5.6 WS-F QA and review — Opus orchestrator + independent Sonnet reviewer
- Engine: rules scenario suite + 200 seeded bot games (no exceptions; every game terminates or hits the cap; SBA invariants hold after every input: no creature with toughness ≤ 0 on the battlefield outside the stack window, etc.).
- Server: 4-client network game test.
- Web: Playwright E2E on built app (guest login → import precon → create table → add 3 bots → play until the game ends with bot-assist for the human seat → check ladder/tiers pages render), screenshots reviewed.
- Independent code review agent: reads the diff with no build context, reports rules bugs and security issues (input validation, hidden-info leaks in views — e.g. library order or opponents' hands must never be in a view), and fixes are applied.

---

## 6. Order of work
1. Contracts and plan (done) → independent plan review → revise.
2. In parallel: WS-A card DB · WS-B engine core · WS-D server (against the engine contract, real engine wired when WS-B lands) · WS-E web (against protocol, with a mock socket until the server lands).
3. WS-C1 → WS-C2 interpreter breadth (after WS-B), iterating on the coverage report.
4. Integration: wire everything, build, run all tests.
5. QA (WS-F), review, fix, package. Deliver as a zip; push to GitHub on request; `docker build` + `npm start` instructions.

## 7. Acceptance criteria for "functional v1"
- `npm install && npm run build:cards && npm run build && npm start` → site on :8080.
- All Commander-legal cards searchable. The 188 precons import, and the ones legal under the current banlist validate.
- 4 browsers can play a full Commander game to a winner, with commander tax, commander damage, combat, the stack and SBA working, plus manual tools for unsupported cards.
- Bot-vs-bot soak: 200 games, 0 crashes.
- Coverage report published with measured percentages.
- Ladder updates after rated games; tiers page shows real or simulated data with a banner.
- No hidden-information leaks in `GameView` (tested).

## 8. Risks
| Risk | Mitigation |
|---|---|
| Forge DSL is huge (hundreds of params) | Coverage-driven work. The fallback is manual, never a crash. Unknown param = unsupported, never silently ignored. |
| Layer/dependency edge cases | v1 timestamp-only within layers; documented. |
| Multiplayer slow play | Chess clock + auto-pass stops. |
| IP (Wizards) | Non-commercial, no hosted art, text-only option, Fan Content disclaimer, takedown contact in README. |
| One-session build scope | Ship v1 with a measured coverage number and a prioritized backlog rather than over-claiming. |

## 9. Later phases
- Phase 2: deck sharing links; friends list; tournament (Swiss pods); replays viewer polish; sounds.
- Phase 3: optional XMage-backed `Game` implementation for full automation; mobile layout polish; hosting (Fly.io/Render + Postgres).
