# Round 3 QA: release-readiness pass (v0.3.0)

Reviewer: fresh QA agent. Real Chrome via Playwright against the production build on :8080, text-frame mode (Scryfall unreachable). Viewports 1440x900, 390x844 touch and 844x390. Screenshots are in `docs/reviews/r3/` (cited by file name).

Coverage:
- About 8 bot games, up to turn 41. One log sweep of 3 games (~3,000 log lines) found zero jargon leaks.
- 2 human contexts plus a spectator, in a casual 4-seat game and a rated 2-seat game.
- Deckbuilder: partner commanders, search syntax, import paste with problems, share link, export, test hand.
- Reconnect, second tab, Settings toggles.

Limits:
- I never played a game to a natural game over. I reached game-over by conceding.
- I did not retest the Final Fantasy equipment, Explore or Sage's Nouliths engine items.
- Link import was not testable.

## A. Round-2 verification

### Decks and journey (round-2-decks.md)

| Item | Verdict | Evidence |
|---|---|---|
| B-1 Cold start to playing | **Fixed** | Hero card, precon picker, "Play vs 3 bots" goes from `/` to a dealt hand in one click on desktop and phone (`d-00-lobby-cold`, `p-00-lobby-cold`). |
| B-2 Phone nav | **Fixed** | "Pages" sheet with Settings and Formats (`m-01-pages-sheet`); scrollWidth is 390. |
| B-3 Play this deck | **Fixed** | Primary button in the deck header (`k-10-partnered`); also on the phone bar. |
| B-4 Queue dead end | **Fixed** | "Searching for a 4-player pod (1 waiting) - 0:02" plus widening explanation (`x-queue`). |
| B-5 Table start reason / bots | **Fixed** | "Start is disabled: Waiting for X to be ready" and "Fill with bots" (`d-14`, `mp-05`). |
| B-6 Keyboard search | **Fixed** | `/` focuses, Enter adds Sol Ring, Shift+Enter sets commander, ArrowDown moves. |
| B-7 Commander discovery and hidden hint | **Fixed** | "Step 1: choose a commander" banner; "18 more cards outside your commander's colors. Show them" (`v-hover`). |
| B-8 Phone card reading | **Fixed** | Tap opens a sheet with oracle text, Add / Close (`y-phone-cardsheet`). |
| B-9 Image toggle and notice | **Fixed** | Navbar "Art: On/Off" syncs with Settings; toast "Card art could not be loaded..." (`mp-17`). |
| B-10 Hover preview | **Fixed** | The preview opens over the left library column, not the toolbar (`v-hover`). |
| B-11 Share link | **Fixed** | Round trip in a fresh context opens the review; a damaged link shows "This share link is damaged" (`k-15`, `k-16`). |
| B-12 Grid names | **Fixed** | Count and controls sit under the card (`v-gridview`). |
| B-13 "1 issue" badge | **Fixed** | Reads "1 rule problem to fix (and 12/100 cards)". |
| B-15 F/P/M legend | **Fixed** | Legend under the count. |
| B-16 Accessibility | **Mostly fixed** | h1 and skip link on all 7 pages. I did not re-audit contrast. |
| B-18 Ladder / Tiers empty states | **Fixed** | Explanatory copy and a guest note (`v-ladder`, `v-tiers`). |
| B-19 After concede vs bots | **Regressed** | Worse than R2: see P0-1. |
| Import into / replace; test hand; export styles | **Fixed** | "Import into: A new deck / Replace" tabs; Test hand has commander, Keep / Mulligan and hints (`k-17`); Plain / Moxfield / Archidekt tabs (`k-14`). |

### Table (round-2-table.md)

| Item | Verdict | Evidence |
|---|---|---|
| P0-1 Phone board | **Fixed** | Peek sheet and a visible board in portrait; landscape docks the sheet on the right (`p-g200`, `m-04`, `x-landscape`). Landscape is tight but usable. |
| P1-1 Conceded human stuck | **Partly / Regressed** | A server-side leave works, but vs bots the client shows no "You're out" banner (see P0-1). Post-game flow leaves a ghost table (P1-1, P1-2). |
| P1-2 Silent auto-pass | **Fixed** | "Since your last move (34, 6 turns)" and "Happening now" ticker (`d-10-before-concede`). |
| P1-3 Log omits defender | **Fixed** | "Bot 1 attacks Guest6026 with Albino Troll" (`mp-17`). |
| P1-4 Jargon and invisible resolution | **Fixed** | 0 hits for `Effect`, `{c:`, `NICKNAME`, `CARDNAME` and "Token token" in 3 games. "(not automated; skipped for Bot 3)" reads cleanly. |
| P1-5 Rated tools | **Fixed** | "Rated" badge; Draw, Mill, Shuffle, Untap all, Token and Note are disabled up front (`rt-02-A-tools`). |
| P1-6 Default stops | **Fixed** | Only Main 1 and Main 2 are underlined. |
| P1-7 Second tab | **Fixed** | Old tab: "This game is open in another tab or window... Use here". Use here works. A reload keeps the full hand (`mp-17`). |
| P2 Menu Escape; X default | **Fixed** (Escape verified) | |
| P2 Rating farming by instant concede | **Not fixed** | Turn 6 concede: winner 1000 to 1016 (+16), loser 984 (-16) (`rt-03`). |
| P2 Open-table list shows full 4/4 tables | **Not fixed, worse** | See P1-1. |
| Engine: Equipment attach, Sage's Nouliths, Explore, filter lands | **Not retested** | Needs a Final Fantasy / Job select deck. |

## B. Core-flow regression sweep

| Flow | Result |
|---|---|
| Cold start to Play vs 3 bots, desktop | **Pass.** Reached turn 20 and turn 41 with stable play. Decisions: keep, auto-pay, targets (including a player target), discard, attack. |
| Same on phone 390x844 | **Pass.** Reached turn 18. Board visible; the "Pages" button and Menu work. |
| Concede then Leave then lobby clean | **FAIL**, see P0-1, P1-1, P1-2. |
| Deckbuilder: partner commanders | **Pass.** The partner row's "show matching cards" lifts the identity filter; Thrasios + Tymna show as 2 commanders (`k-10`). |
| Deckbuilder: search syntax | **Pass.** Counts: `c:g t:creature cmc<=2` 877, `o:/draw a card/ id:ub` 1,097, `set:cmm r:mythic` 11, `is:commander pow>=5` 145, `t:elf or t:druid` 651. `sol rng` offers "Did you mean". |
| Import with problems | **Pass.** 12 matched, 3 not found with "Command Tower" suggested, 1 ignored (SB), commander detected (`k-12`). |
| Export, share, test hand | **Pass** (see table above). |
| 2 humans plus 2 bots, casual | **Pass.** Each human sees only their own 7 cards (zero overlap, `mp-06`/`mp-07`); the spectator sees 0 hand tiles. Chat is seen by both players. Turn handoff correct: the active seat gets "You have priority", the other sees "X has priority". |
| Rated 2-human | **Pass** (badge, tools gated). |
| Reload mid-game | **Pass.** The same hand returns with the same identity. |
| Offline simulation | Playwright `set_offline` did not drop the WebSocket; not conclusive. |
| Second tab takeover | **Pass.** |
| Settings | **Pass.** Auto-pass off raised priority prompts from 8 to 35 in 45 s. Text-only syncs with the navbar button and removes images. Menu Escape closes. |
| Console | No page errors in any run. Server log: no errors, only "no human players left, ending unrated". |

## C. New issues

### P0

**P0-1. Conceding (or being eliminated) in a bot game shows nothing: the table stays alive and playable-looking.**
- Steps: Play vs 3 bots, play a few turns, Concede, Confirm (desktop: `c-02-after-10s`, `c2-01-2s`; phone: `m-04-after-concede`).
- Observed: no Game over dialog, no "You're out" banner. The panel still says "You have priority" with Pass buttons, "Concede" is still shown, and the chat tab becomes "Spectator chat". A reload gives "No such running game". The socket does receive `gameOver`, but the UI ignores it.
- Why: the server ends a game with no humans at once, sending `gameOver` but no final `gameView`. `GameTable.tsx` decides `finished` only from `view.status` or `view.result`, never from the `result` prop. This is the most common way a solo player leaves a game.
- Fix:
  - Make `finished` also true when `props.result` is set (`finished = view.status === 'finished' || !!view.result || !!props.result`, `game/GameTable.tsx` ~L227).
  - Better, have the server push a final `gameView` with `status: 'finished'` before `gameOver` (`apps/server/src/hub.ts`, the abandon path).
  - The "unrated, abandoned" result should say "Game ended", not "The game is a draw" (`game/GameOver.tsx`).

### P1

**P1-1. Ghost tables pile up in the public Open Tables list forever.**
- Steps: Play vs 3 bots, concede, click Leave, close the tab (or just close the tab after a finished game).
- Observed: the lobby of any new visitor shows "Practice game, host Guest..., 4/4, casual" with a disabled Join. The count went 4 to 5 and stayed 5 after 20 s (`t-00-lobby-A`). Each friend who plays a bot game adds one. They also expose other people's private practice games and decks.
- Why: `removeFromTable` only runs on an explicit leave. A disconnected human keeps their seat in a waiting table.
- Fix:
  - Never list bot practice tables (`private` or `practice` flag), and dissolve them when the game ends or when the last human leaves.
  - On disconnect, give a grace period and then call `removeFromTable`.
  - Also hide 4/4 tables from the list.
- Files: `apps/server/src/hub.ts` (disconnect, `removeFromTable`, `startTable`), `apps/web/src/lobby/playActions.ts`.

**P1-2. After a game ends, "Leave" / "Back to lobby" drops you into a pre-game room, not a clean lobby.**
- Steps: finish or concede a bot game, press Leave. You land on `/` inside "PRACTICE GAME - COMMANDER (CASUAL)" with 3 bots, "not ready" and a disabled Start (`d-14-lobby-after`). The same happens for the rated 2-human table after "Back to lobby" (A and B both stay seated).
- Why: the Find-a-game and Create-table cards are blocked while you are seated, and the hero's "Play vs 3 bots" now has to deal with a room you never asked for.
- Fix: for practice tables, dissolve on game end. For human tables offer "Rematch" and "Leave table" explicitly rather than seating people by default. Files: `hub.ts` (table reverts to `waiting`), `Lobby.tsx`.

### P2

1. **Guest identity resets after an abandoned game.** After concede and a reload the nav name changed (Guest8198 to Guest4345, `c2-02-reload`). A plain reload keeps the guest. Probably `maybePrune` deletes session-less guests. It is harmless but confusing when someone says "I'm Guest...". `hub.ts` `maybePrune`.
2. **Rating farming by instant concede** is still open (+16/-16 at turn 6). Require a minimum turn count, or rate only after each player has taken a turn. `apps/server` rating code.
3. **Phone deck search rows truncate commander names** to about 6 characters ("Aang a...", `x-phone-deck-new`) because the "+" and "Set commander" buttons are huge. Shrink the "Set commander" button or stack it under the name. `CardSearch.tsx` and the phone CSS.
4. **Small touch targets remain:** colour-filter pips 24x24 and the "Show them" link 17px tall on a phone. R2 asked for 44px.
5. **"Within identity" select sits misaligned** with the pips and checkboxes row (`k-04-partner-search`, `k-10`).
6. **A new deck stays named "New deck"** after the commander is chosen (`k-10`). Imports get a commander-based name; the editor does not rename a default-named deck. `deckStore.ts`.
7. **"Find a game" shows "No saved decks yet" with a disabled Queue up** right under a hero that says "Play now" (`t-00-lobby-A`). Use the precon from the hero there as well.
8. **Hand-card hover preview** can cover the opponents' boards during a prompt (`mp-10`, Brainstorm). It disappears on mouse-out; cap its height or anchor it near the hand.
9. **Prompt wording "Choose up to 2 cards (card)"** has a stray "(card)" (`mp-10`).

### Engine suspects

1. **Dread Tiller**: "Whenever a creature with a -1/-1 counter on it dies, you may put a land card..." logs "resolves, but nothing happens" on three occasions with no land in hand or graveyard visible. It is possibly correct. Check that the "may" prompt and the zone search work when a land is available (`/tmp/r3w/logs.txt`, lines ~1026, 1044).
2. **Unautomated effects for bots** such as Act of Authority (GainControl) and Vizier of Many Faces' copy replacement are skipped with a clear log line, which is honest. The effect never happens for the bot, so those cards are weaker for AI than for a human who resolves them by hand.
3. Combat arithmetic was spot-checked on first strike plus double strike (Bonescythe Sliver): damage and life math were correct (22 to 7 to -8), haste from Blur Sliver legitimate, and a bot was eliminated at -8 and removed correctly.
4. Not retested: Final Fantasy equipment attach, Sage's Nouliths, Explore extra land, Maddening Hex with filter lands.

## D. Release-readiness verdict

**Conditionally ready: fix P0-1 and P1-1/P1-2 first (a day of work), then it is a fine private beta for 20 friends.**

What the first 20 friends will see in the first 5 minutes:
- **Strong:** the one-click Play vs 3 bots flow, the polished game table with a readable log, the phone layout, deckbuilder search, import review and share links, multi-human privacy, chat, and reload and tab takeover. This is a big step up from round 1.
- **Embarrassing:**
  1. They concede or die in a bot game and nothing happens, and the game looks live (P0-1).
  2. The lobby fills with dead "Practice game 4/4" tables owned by strangers (P1-1). By the second evening the Open Tables list will be 100% ghosts.
  3. After a game they land in a half-configured room (P1-2).
  4. If Scryfall is down for them, every card is a text frame; the notice is there, and that is fine.

Not verified here, and not part of this pass:
- Live link import (Moxfield / Archidekt).
- Real card art.
- Public hosting (still on the roadmap).
