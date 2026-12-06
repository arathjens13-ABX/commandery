# Round 1 review: in-game table UX

Reviewer: UX agent. Method: real Chromium (Playwright/CDP) against the production build on :8080, text-frame mode (Scryfall blocked).
Games: three 4-player games vs 3 bots (Draconic Rage x2, Aura of Courage x1; two scripted to 44 turns, one hand-driven ~28 turns).
Viewports: 1440x900 (main), 1920x1080, 390x844. Screenshots: `docs/reviews/r1-table/` (cited by file name below).
Covered: mulligan x2 (free + paid, bottoming), lands, creatures, targeted removal, equipment, auto-pay, optional triggers, attacks at two defenders, blocking, commander cast and command-zone choice, manual tools (context menu, tokens, counters, tutor), manual-resolve, concede, reload, lobby round-trip, spectating.
Not covered: auras with targets (the Aura of Courage game never got mana), multi-blocker damage assignment (never arose), recast with tax via real death, long-press on a real touch device.
Environment note: the guest limit is 20 new guests per IP per hour. I hit it after ~12 contexts and waited for the window to slide. This is not a table issue, but the failure shows as a stack of identical red toasts and a dead "offline - reconnecting" lobby (P2-9).

## What works well
- **Auto-pay and implicit choices.** Playing a land is 2 clicks, a creature is 3 (select, Cast, Auto pay), and Space/Enter hotkeys exist (Space = pass, Enter = confirm / auto-pay).
- **Playable-card highlighting.** Gold glow on castable cards; unaffordable cards get a faint hint; and "All available actions" is a good escape hatch.
- **Target UI.** Legal targets glow green and are also listed as chips in the panel, so targets that are clipped off-screen can still be picked (`gc-25-target-picked.png`). The hover preview is large and legible.
- **Attack UI.** Opponent seats light up as defenders, and the attack list ("Regent -> Bot 2") is the one reliable summary (`gc-58`).
- **Mulligan.** The London mulligan with the free first mulligan, and the bottom-card pile UI (`gc-3-bottom.png`), are clear.
- **Prompts and recovery.** "Spit Flame: you may pay R?" and the commander-zone prompt ("...in your graveyard. Put it into the command zone?") are plain-language. Reload reconnects in about 0.4s with the full state (`gc-32`). The game-over dialog is good: Rematch / Back to lobby / View table. A conceded seat greys out and the game continues.
- **Manual tools.** Right-click menus, a token search, counters and a library search all work, and manual actions are logged in orange.
- **Spectating** from a second session works and shows no hidden info (`spectate-direct.png`).

## P0 (blocks or badly impairs play)

### P0-1. During every decision your own board is crushed to ~0px
- **Evidence:** `gc-5-main1.png`, `gc-20-after-cast-click.png`, `gc-43-blockers.png`, `ga-kind-attackers.png`, `ga-kind-blockers.png`, `ga-kind-pay.png`.
  - At 1440x900 with the decision panel open, measured `.bf` clientHeight was **0px** for my seat and 0px for the top opponent (72px for the side seats).
  - My seat is ~203px tall: header, stats, zone chips and commander tile consume it all.
  - I played Mountain, Forest and Gruul Turf and could not see them. Creatures and the Sword are visible only after scrolling inside the seat.
- **Why it matters:** The panel text tells you to "click your mana sources on the board" or "click a creature, then a defender", but the board is not visible. Players play from the text list. Declaring attackers or blockers with the board hidden is the opposite of Arena or Cockatrice.
- **Fix:**
  - Give the seat grid a floor of ~55% of the table height and make the decision panel an overlay or bottom sheet that never shrinks the seats. Alternatively, dock the panel to the right column above the log.
  - Put a "board first" minimum on `.seat-you .bf` (e.g. `min-height: 2 rows`) and let `.seats` scroll instead of each seat.
  - Collapse the seat header into one row: name, life, then zone chips and commander on the same line.
- **Files:** `apps/web/src/styles/table.css` (`.table-root`, `.seats-4`, `.decision max-height: 38vh`, `.seat overflow:auto`), `GameTable.tsx`, `PlayerBoard.tsx`.

### P0-2. Nested scroll panes hide permanents (opponents too)
- **Evidence:** `gc-13-t7.png`, `spectate-direct.png` (my "Barbarian Class" and "Arcane Signet" clipped), `gc-63-equipped.png` (3 goblins, Regent and Sword half-cut), `ga-kind-blockers.png`.
  - Every `.seat` is `overflow:auto` with thin scrollbars.
  - Opponent boards show only the first row. Creatures are on top and lands are last, so lands vanish, and you cannot see the board you are attacking.
  - Attacker badges (`ATK->Guest`) overlap the names of cropped tiles.
  - The seat auto-scrolls on its own: my seat header was scrolled out of view after a permanent entered.
- **Why it matters:** You cannot judge blocks, attack targets or lethal. This is the single biggest "feels bad" item.
- **Fix:**
  - Compact tile mode by row density: a single-line "chip" (name, P/T, tapped state) for lands and tokens.
  - Stack identical permanents (lands, 3 Goblin Tokens) into one tile with a x3 badge and a tap count.
  - Auto-fit tile size to the seat (CSS container queries or a computed `--sw`).
  - Never let the seat auto-scroll.
  - Make a click on an opponent seat open an expanded zoom of its board.
- **Files:** `table.css` (`.seat`, `.bf`), `PlayerBoard.tsx` (`groupBattlefield` in `helpers.ts`), `BFCard.tsx`.

### P0-3. Phone layout is unplayable
- **Evidence:** `phone-1-viewport.png`, `phone-2-full.png`.
  - At 390x844 the page is **7289px tall**. The three opponents are stacked full width (459-555px each), and the hand bar and decision panel start at y ~ 2757.
  - A "Pass priority" costs a ~2700px scroll. Tapped (rotated) lands show sideways text.
  - There is no hover preview on touch, and I found no tap-to-inspect.
- **Fix:**
  - A phone mode with one "focus" seat at a time (tabs or swipe between Bot 1/2/3), a sticky bottom action bar for the decision panel and hand, and a tap-to-inspect sheet.
  - Compact opponent summaries (life, creature count) that expand on tap.
  - The roadmap already lists this as "Planned"; promote it.
- **Files:** `table.css` (the `@media (max-width: 900px)` block just flattens the grid), `GameTable.tsx`, `Preview.tsx`.

## P1 (major friction or confusion)

### P1-1. Too many forced "pass" clicks
- **Evidence:** the 44-turn scripted games needed **152 passes in 11 rounds** (gb) and 94 passes in ~27 turns (ga). Per round:
  - ~14 clicks, none with a real choice.
  - 45% were because an opponent's spell, trigger or land-trigger was on the stack (the engine always gives you priority then).
  - 29% were the default **opponent End step stop**.
  - Passing from the end of my turn to my next turn cost 18 clicks (`gc-55` run).
- **Why it matters:** At 3 opponents this is the main tempo killer. MTG Arena auto-passes when you hold no legal response.
- **Fix:**
  - Skip priority automatically when the player has no castable instant or relevant ability (no untapped mana, or nothing in hand or on the battlefield with a playable action). This is the "smarter auto-pass" roadmap item.
  - Add a "Resolve all" (hold-to-skip) mode, plus a visible F-key toggle for the stop at End.
  - Make the single "Pass until my next turn" button always visible, not only on opponents' turns.
  - Surface the stop settings in the table (a gear next to Concede), because today they live only in /settings.
- **Files:** `apps/server/src/engine/adapter.ts` / `gameRoom.ts` (stops), `DecisionPanel.tsx` (`PriorityPanel`), `packages/shared/src/game.ts` (`DEFAULT_STOPS`).

### P1-2. Click counts for common actions

| Action | Clicks | Steps |
|---|---|---|
| Play land | 2 | tile, Play |
| Cast creature, no target | 3-4 | tile, Cast, Auto pay, Pass to resolve |
| Cast 1-target removal | **5, +1 to resolve = 6** | tile, Cast, target, Confirm, Auto pay, Pass |
| Cast commander | 3 | commander tile, Cast, Auto pay |
| Equip | 7 | Sword, Equip, target, Confirm, pay, Pass |
| Attack with 4 creatures at 2 defenders | **9** | 8 assign + Confirm |
| Block 1 attacker | 3 | blocker, attacker, Confirm |
| Reassign a creature after "Attack all" | 3 | un-attack, re-attack, defender |

- **Fix, in order of savings:**
  - Auto-select a single legal target. Spit Flame had 5 legal targets, but "Sword of Hours -> Regent" and aura/trigger targets often have one.
  - Auto-confirm when min = max = selected, with an Esc/undo toast.
  - Skip the pay panel when payment is deterministic. It appears even for {1}{R} with exactly Mountain + Forest, and for Skyline Despot.
  - Let drag and drop assign attackers.
  - Add "Attack all, then click creature to cycle defender".
  - Add a per-creature defender dropdown on the attack list.
- **Files:** `DecisionPanel.tsx` (`TargetsPanel`, `PayManaPanel`, `AttackersPanel`), `interaction.ts`.

### P1-3. Attacker/blocker choices live in chips and lists that are only half clickable
- **Evidence:** `gc-43-blockers.png`, `gc-44-block-set.png`.
  - The "Attackers: Esika... Mila..." chips in the Blockers panel are plain badges. Clicking "Mila" did nothing.
  - You must click the (often clipped) tile on an opponent's board.
  - The attackers list shows "Goblin Token (not attacking)" three times with no way to tell them apart.
- **Fix:** Make the chips buttons. Number duplicates ("Goblin Token #2") and flash the matching tile on hover.
- **Files:** `DecisionPanel.tsx` (`BlockersPanel`, `AttackersPanel`).

### P1-4. Option and tutor pickers do not scale
- **Evidence:**
  - `ga-kind-options.png`: "Choose a creature type" shows ~300 buttons and no search. The panel replaces everything, including my seat.
  - `gc-10-search-lib.png`: "Search library" shows a 92-card wall with no name filter, no sort and no type filter. It appears in library order (Klauth's Will, the card I had bottomed, was first), which looks unshuffled (see Engine suspects).
- **Fix:** Add a search box (type-ahead) to option lists with more than ~12 entries, with "types you control" first. Add a name search, sort and a type filter to the zone viewer.
- **Files:** `DecisionPanel.tsx` (`OptionPanel`), `ManualTools.tsx` (`ZoneViewer`), `CardsPanel`.

### P1-5. No way back into a running game from the lobby
- **Evidence:** `gc-33-lobby-while-ingame.png`.
  - Clicking "Lobby" in the nav while a game runs shows the *pre-game table* (all seats "ready", a live "Start game" button, stale chat) and no "Return to game" banner or link.
  - The decision clock keeps running; ga and gb were auto-conceded on disconnect in server.log.
  - The only way back is the browser Back button.
- **Fix:** Add a persistent "Game in progress - Return" banner in the nav and lobby. Hide Start game once the game has started, and clear the table panel.
- **Files:** `apps/web/src/pages/Lobby.tsx`, `net/stores.ts`.

### P1-6. Combat and damage are mostly silent
- **Evidence:** `gc-47`/log: "attacks with ...", "is blocked by ..." and "dies" appear, but there are no "deals N damage to X" or "X loses N life" lines for combat damage. A chump-blocked token's death is not logged. Life totals simply change.
- **Why it matters:** Seeing "Bot 2 36 -> 34" requires remembering the previous total. Cockatrice and Arena both show damage.
- **Fix:** Log combat damage and life changes (green/red deltas on the life total, a short floating "-6"). Add a combat summary after damage.
- **Files:** `GameTable.tsx`/`Panels.tsx` (`CombatSummary`, `log.ts`), the server's log events.

### P1-7. Optional/impossible prompts
- **Evidence:** `gc-41-options.png`, `gc-42`.
  - "Spit Flame: you may pay R?" is offered even with no untapped land. Pay then leads to a pay panel that says "No mana sources available" with only Cancel.
  - "Put it into the command zone?" appeared one priority pass late, only after I clicked Pass.
- **Fix:** Do not offer Pay when it is unaffordable. Resolve the commander replacement immediately.
- **Files:** engine optional-cost handling, `DecisionPanel.tsx` (`OptionPanel`, `PayManaPanel`).

## P2 (polish)

1. **Text frames at battlefield size are unreadable.** `.card-sm` is 9px, `.card-xs` (the command-zone tile) is 7px, and tapped permanents rotate the text 90 degrees (`gc-63`, `ga-end`). In text-only mode, render battlefield tiles as horizontal "chips" (name, P/T, counters). Do not rotate the text; add a tapped glyph or a rotated frame only.
2. **Commander tile is tiny and gives no feedback.** The 56px tile in the header does nothing when you click it with insufficient mana (`gc-36`); there is no "needs {5}, you have 4". The tax badge is a bare "+2". Keep a larger, always-visible command-zone slot beside the library chip, and show "Cast 3RR (+2 tax)".
3. **Pay panel copy.** It says "(1 symbols)" and "(2 symbols)", counts a generic {3} as 1 symbol, and shows "Selected: nothing". Replace with "Need {2}{R}; selected 0 of 3".
4. **Duplicate UIs.** The mulligan hand and the discard modal repeat the hand bar (`01-start-1440.png`, `ga-kind-cards.png`). The Discard modal also adds a second Confirm/Hide bar in the decision panel.
5. **Header oddities.** "Turn 0" with "Bot 3's turn" during the mulligan. "priority: Bot 3" is shown while I am declaring attackers or blockers. After conceding, the badge reads "conceded: conceded", and the Concede button stays.
6. **Engine jargon in the log.** `(Unsupported effect DigUntil)`, `ExiledMoveToGrave<2/Card.OppOwn/...>`, `(unsupported value expression: -X)`, `Effect with replacement effects / abilities`, `ABILITY`, `P1P1 counter`. Translate to "this effect needs manual resolution".
7. **Manual tools.**
   - The context menu shows irrelevant rows for hand cards ("+1/+1 counter", "Transform") and a doubled header ("FOREST / FOREST").
   - There is no "Command zone" destination.
   - There is no Play or Cast entry in the menu.
   - Manual "Move to graveyard" on the commander worked but gave no CR 903.9 prompt until the next priority pass.
   - Tools are disabled whenever you do not have priority (tooltip only).
8. **Token picker.** Six identical "Goblin Token 1/1 Creature - Goblin" rows with no colour or ability text, and no recents.
9. **Guest rate-limit failure mode.** The lobby shows "offline - reconnecting" and a stack of five identical red toasts ("Too many new guest sessions..."), with no retry-in message.
10. **Stack panel truncation.** `.stack-text` max 52px; long text is cut. It also sits between the opponents at 250px and gets pushed out by the table.
11. **Step bar.** Every step is shown at 10px; my stop settings are invisible on it. Mark the stops, and show what step the opponent is in during their turn.

## Engine suspects
1. **Tutor shows library order / unshuffled.** After mulligan-bottoming Klauth's Will, then "Search library" (manual op), it was the first of 92 cards listed, and the list looked non-random. Either the UI lists the true order (leaks top-of-library, which matters for scry/mill decisions), or the library is not shuffled after a manual search. Repro: mulligan to bottom a card, then Table tools -> Search library; the bottomed card is first. Check `searchLibrary` in the manual-op handler.
2. **Spell cast silently failed once, then the Mountain was tapped.** Game gfbd55f4efb, turn 7: I played Mountain, moved Forest to the battlefield manually, then clicked Dragonlord's Servant -> Cast (1R). No pay panel appeared and the spell was not cast (the log has no cast line), but the next screenshot (`gc-17-resolved.png`) shows the Mountain *tapped* and the Servant still in hand. I could not reproduce it on turn 11. Suspect a partially-applied payment on a cancelled cast (mana tapped without rollback), possibly related to the manually-moved Forest (entered tapped or sick?).
3. **Manual "move to graveyard" for a commander** bypassed the replacement choice until the following priority pass (see P1-7).
4. **Bot cast "Disintegrate targeting Guest" with no result** (T4, no damage logged) and "Rock Hydra enters ... is put into a graveyard (state-based action)" immediately. Possibly X = 0, which is legal, but worth a check; likewise the Spit Flame trigger offering payment with no mana.

## Suggested priority for the builders
1. P0-1 and P0-2 together (layout: decision panel overlay, seat sizing, stacking identical permanents, no inner scroll).
2. P1-1 (auto-pass when no responses) and P1-2 (auto-target / auto-confirm / skip deterministic pay).
3. P1-3 and P1-5, which are small, high-value fixes.
4. P0-3 (phone) as its own milestone.
