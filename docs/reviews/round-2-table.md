# Round 2 review: in-game table UX (v0.2.0)

Reviewer: fresh UX agent. Real Chromium (Playwright over CDP) against the production build on :8080, text-frame mode (Scryfall blocked).
Games: G1 (Draconic Rage, 4p vs bots, reached turn 25, then conceded); G2 (Quandrix Unlimited, 4p vs bots, to turn 25, died at 5 life); G3 (Scions & Spellcraft, 4p vs bots, set up with table tools for aura/equipment); a rated 2-human game on two origins (127.0.0.4/.5); a spectator on a third origin. Viewports: 1440x900, 1920x1080, 1280x720, 390x844 and 844x390 (mobile emulation).
Screenshots: `docs/reviews/r2-table/` (cited by file name). The tutor/token tools were used to speed up setup, so ramp-heavy scenarios are not natural-play evidence.
Not elicited: a bot gang-block (multi-blocker damage assignment). I only saw the `distribute` fixture (`fx-distribute.png`), which renders "Divide N damage" with +/- steppers. Pull from Tomorrow (X plus discard) and the >12-entry option list were also not exercised.

## A. Round-1 verification

| R1 finding | Verdict | Evidence |
|---|---|---|
| P0-1 own board crushed during decisions | **Fixed** | Decision panel is docked in the right column. My battlefield is fully visible during target, pay, attack and block prompts at 1440x900 and 1280x720 (`39-beast-targets`, `56-attackers-4`, `77-blockers`, `v-1280`). |
| P0-2 nested scrolls hide permanents | **Fixed** | Identical permanents stack ("x5 Forest", "Goblin Token x2"). Lands sit in a compact row. Seats size by content. Text-mode chips are legible and tapped is a hatch plus a glyph. A 6-row Bot 1 board is still visible. |
| P0-3 phone unplayable | **Partly** | Tabs and chips exist, but see P0-1 below: the sheet leaves ~230px for the board in portrait and ~0px in landscape (`v-phone`, `v-land`). |
| P1-1 too many pass clicks | **Fixed** | A whole 3-bot round is 0-1 clicks. Auto-pass off cost 17 clicks over about two rounds (`66-menu-autopass-off`). Remaining friction is in P1-2/P1-6 below. |
| P1-2 click counts | **Fixed** | See the counts table below. |
| P1-3 chips not clickable, duplicates | **Fixed** | Attacker/blocker chips are buttons ("Cloud, Ex-SOLDIER <- Goblin Token"), duplicates are numbered (#1/#2), and the COMBAT panel lists "X -> me (unblocked)" (`77-blockers`, `79-block-set`). |
| P1-4 pickers don't scale | **Fixed** (card windows); option list not re-tested | The library window has a filter, sort, type chips and grouping, and is sorted by name (`29-search-library`). |
| P1-5 no way back to game | **Partly** | The "Return to game" pill and lobby banner work (`20-lobby-after-concede`). They persist after a concede or death and block new tables (P1-1 below). |
| P1-6 silent combat | **Fixed** (log); no on-board feedback | "Combat damage: X deals 3 to Bot 2. Life: Bot 2 40 -> 37." and "Goblin Token dies." appear. Life totals still change with no delta or flash. |
| P1-7 impossible prompts | **Not re-exercised** | Did not hit an unaffordable "you may pay" or a commander dying. |
| P2-1 text frames unreadable | **Fixed** | One-line chips on the battlefield; hand cards are readable. |
| P2-2 commander tile feedback | **Not fixed** | Clicking the commander with insufficient mana does nothing, silently (`12-cmdr-click1`). It is a name chip, and the "Cast {cost}" hint only appears when castable. |
| P2-3 pay panel copy | **Fixed** | "Need {1}{G}; selected 0 of 3", "Island x3". |
| P2-4 duplicate hand UI | **Fixed** | Discards are chosen on the hand bar. |
| P2-5 header oddities | **Partly** | "conceded" badge and button are fixed. "priority: Bot 3" is still shown while I am the one deciding (`42-natures-lore-search`, `43-scry`, `15-manual-resolve`). |
| P2-6 jargon in log | **Partly** | Better, but "(Effect static param MayPlay)", `{c:Targeted}` and `NICKNAME` still leak (P1-4 below). |
| P2-7 manual tools | **Partly** | "Command zone" destination added and "Move to hand" is disabled for hand cards. Escape does not close the Menu popover (`67-after`). |
| P2-8 token picker | **Partly** | Search, count and tapped options; still no ability text (`50-token-dialog`). |
| P2-9 guest rate limit | Not tested | |
| P2-10 stack truncation | **Partly** | The stack lives in the right column and shows full text, but long text still ends in an ellipsis. |
| P2-11 step bar | **Fixed** | Stop steps are underlined (`02-after-keep`). |
| Engine 1: tutor reveals order | **Fixed** | The window is sorted by name. |
| Engine 2: silent cast failure | Not reproduced | |
| Engine 3: commander manual move | Not retested | |

### Click counts (R1 -> R2)

| Action | R1 | R2 | Notes |
|---|---|---|---|
| Play land | 2 | **1** | |
| Cast 1-target removal (Beast Within) | 6 | **4** | card, target (auto-confirm), Auto pay, Pass to resolve. 3 when the pay panel is skipped. |
| Cast aura on a creature | ~6 | **2** | card, target chip. Paid and resolved by itself (`99-aura-resolved`). |
| Cast X creature (Hangarback) | n/a | **3** | card, max, Confirm; auto-paid. |
| Modal charm | n/a | **2** | card, mode; the lone target and the payment were auto. |
| Attack with 3-4 creatures at 2 players | 9 | **3** | "Attack all -> Bot 2", per-attacker dropdown, Confirm (`57-attack-split`). |
| Block | 3 | 3 | blocker, attacker, Confirm. |
| Pass the turn | 18 | **1** | F2, or one pass if nothing is castable. |
| Cast commander | 3 | 3 | tile, Auto pay (shown because of a dual land), Pass. |

## B. New findings

### P0

**P0-1. Phone (portrait and landscape): the decision sheet and chrome leave no board.**
- Evidence: `v-land.png` (844x390). The site nav, the Menu button and the three tabs consume ~150px, a ~10px sliver of the board remains, then the sheet and the hand. `v-phone.png` / `v-phone-collapsed.png` (390x844): the board gets ~230px. The "collapse" arrow only hides the prose; the buttons and 2-row action boxes stay. The global nav also scrolls horizontally.
- Why: you cannot see your permanents while deciding on a phone, which is the R1 P0-1 failure again.
- Fix:
  - Hide the global nav inside `/game/*` on phones.
  - Collapse the sheet to a one-line "peek" with the primary button; expand on tap.
  - In landscape, dock the sheet as a right-hand column (like desktop).
  - Put the seat tabs on one row with the turn chip.
- Files: `apps/web/src/styles/table.css` (phone/landscape media blocks), `GameTable.tsx`, `DecisionPanel.tsx` (fold), `App.tsx` (nav).

### P1

**P1-1. A conceded or eliminated human is stuck in the game.**
- Evidence: after Concede, the lobby banner says "You have a game in progress ... Your clock keeps ticking" and "Create table" fails with the toast "Leave your current table first." (`24-leave-table`). "Leave" and "Leave table" only open "Leave the table view?", which goes to the lobby. The server refuses `leaveTable` while the game runs (`hub.ts` `onLeaveTable`: "concede first, then leave once it ends"). The bots-only game ran to turn 70+. Dying at 0 life (`81-state`) is the same.
- Fix:
  - Free the user (`tableId`) when a seat is eliminated, so they can queue or create.
  - Show "Spectate" in the banner instead of "clock keeps ticking".
- Files: `apps/server/src/hub.ts` (`busyReason`, `onLeaveTable`), `Lobby.tsx`, `net/stores.ts`.

**P1-2. Auto-pass is silent, and it skips turns you may want.**
- Evidence: after playing my only land (T4 in G2) the game ran through 3 bot turns in ~4s, and the same after I cast one spell (`28-after-island`: turn 4 -> 8). Nothing says "no plays available, passing", and there is no turn-change cue. In G1 I cast Explore (manual), pressed Done, and the turn ended with the extra land play unusable and Dragon's Hoard unplayed. `manualToolsRelevant` only protects permanents that are not fully automated.
- Why: new players will think the game is broken or that it "lost" their turn. Three bot turns pass in 2-10s, so the log is the only record.
- Fix:
  - A transient one-line status ("You have no plays; passing to Bot 1") and a turn toast ("Turn 8 - Bot 3").
  - A "hold priority" key, plus never auto-pass when a manual-resolve action just ran this turn.
  - Show the game's own turn number and bot-turn count in the nav pill ("Bot 2's turn, 3 left").
  - Briefly highlight the active seat.
- Files: `packages/engine/src/priority.ts` (`autoPassEnabled`), `GameTable.tsx`, `Panels.tsx`.

**P1-3. The log never says who is attacked.**
- Evidence: "Guest9267 attacks with Hangarback Walker, Goblin Token, Goblin Token, Stonecoil Serpent." Bot 1 attacked Bot 2 with "Beast Token, Cid" and only the damage line shows "to Bot 2". The tile badges ("ATK -> Guest9267") and the COMBAT panel exist, but only when I am the defender (`77-blockers`).
- Fix: log one line per defender: "Bot 1 attacks Bot 2 with Beast Token, Cid." Also show a flash or "ATK -> X" chips on opponent boards for a second during combat.
- Files: `packages/engine/src/combat.ts:68`, `log.ts` / `logview.ts`.

**P1-4. Resolution is partly invisible, and jargon remains.**
- Evidence:
  - Quandrix Charm: no resolution line (board changed to 8/8 only) (`38-after-charm`).
  - "Bot 1 creates 1 Beast Token token."
  - "Explore needs manual resolution (Effect static param AdjustLandPlays)"; "(Effect static param MayPlay)"; "Rogue's Passage: {c:Targeted} can't be blocked"; "Whenever NICKNAME enters".
  - Bot manual effects (Furious Rise, Yasmin Khan, Rogue's Passage) are silently dropped. Is any human told that "Bot X's effect was not applied"?
- Fix:
  - Log "resolves: <effect text>" for every spell.
  - Strip `Effect static ...` and `{c:...}` and substitute CARDNAME/NICKNAME.
  - "Token" plus "token" dedupe.
  - For bots, say "(not automated, skipped)".
- Files: engine log helpers, `log.ts`.

**P1-5. Rated tables show tools as enabled, then refuse.**
- Evidence: in the rated game the tools are all enabled, "Manual tools enabled" is the tooltip, and the context menu offers "Battlefield". Clicking Untap all / Move shows a red toast: "in rated games, table tools other than tap/attach/transform/reveal/note are only available while resolving an effect manually" (`89-rated-untap-click`, `90-rated-move-click`). The engine enforces correctly. The table header never says "Rated".
- Fix: grey out the disallowed tools with that tooltip, and add a "Rated" chip near the turn label. Silent mutation: adding a bot flips "RATED" to "CASUAL" with no message (`83-rated-bot`).
- Files: `ManualTools.tsx` (`manualAllowed`/`why`), `GameTable.tsx`, `packages/engine/src/priority.ts:131` (`manualAllowed: true` always), `Lobby.tsx`.

**P1-6. Default stops cost a click per step when you hold an instant.**
- Evidence: from upkeep to the attack declaration took 3 passes (Upkeep, Main 1, Begin combat) every turn (`m19`, `56-attackers-4`). Passing to my next turn through opponents' turns is automatic, but my own turn is a 5-stop gauntlet (Upkeep, Main 1, Begin combat, Main 2, End).
- Fix: default my stops to Main 1, Main 2 and End; keep Attackers implicit.
- File: `packages/shared/src/game.ts` (`DEFAULT_STOPS`).

**P1-7. A second browser tab kills the game tab with a misleading banner.**
- Evidence: opening Settings in a second tab of the same session gave the game tab "Offline - retrying in 1s Your game keeps running" and the new tab "You logged in from another location" (`65-settings`). The game tab did not recover until the other tab closed, and my clock kept running.
- Fix: say "This game is open in another tab", with a "Use this tab" button; do not show "Offline - retrying".
- Files: `net/stores.ts`, the offline banner component.

### P2
1. Charm mode buttons are clipped, with a horizontal scrollbar in the panel (`36-charm-click1`). Wrap the text.
2. The X prompt defaults to 0 ("Confirm 0"). Default to the largest affordable X, or at least show the cost per X.
3. Target chips ("Forest #1", "Path of Ancestry #1") do not say whose permanent it is (`39-beast-targets`). Prefix the controller. The log "targeting Goblin Token" omits #1/#2.
4. The page is ~65px taller than the viewport at 1440x900 and 1280x720 (footer), so the whole page scrolls and Playwright clicks scroll the header away (`v-1280`, `28-after-island`). Hide the footer in-game.
5. The Menu popover covers seats and Escape does not close it.
6. The "Lobby" open-table list shows running 4/4 "casual" games with a Join button (`r2` output).
7. Instant concede in a rated 2p game awards +16 to the opponent and -16 to the conceder at turn 1 (`91-over-A`): a rating-farming path.
8. The hand bar at 20+ cards scrolls horizontally with no sort or filter (`31-hand-28`; a tutor is only an extreme case).
9. At 1920x1080 the layout is the same size but with large empty areas (`v-1920`). Scale tiles with the viewport.
10. The Discard-N prompt on hand-size cleanup repeats all the card names in the panel ("Selected 10").
11. Spectating from a second session shows no hidden info and hides "found ..." tutor lines (good), but the "discards 10 cards" line has no card names, so the graveyard count is the only trace.

### Engine suspects
1. **Equipment attach log and state (Final Fantasy bots).** Bot 1 (Cloud, Barret, Colossus Hammer) logged "Cloud, Ex-SOLDIER is attached to Colossus Hammer" and "Barret, Avalanche Leader is attached to Barret, Avalanche Leader" (reversed or wrong object). The Hammer shows as an unattached tile and Cloud is 4/4, yet Cloud's "if NICKNAME has power 7 or greater, create two Treasure" fired (Bot 1 got 2 Treasure). Repro: G2 turn 25 (`77-blockers`). Check `AttachTo` log subject/object and the NICKNAME substitution in the power condition.
2. **Sage's Nouliths (Job select).** Entered the battlefield with no Hero token, no equip action in "All available actions" (`97-all-actions`), and no manual-resolve prompt: a silent no-op. Repro: G3, cast Sage's Nouliths.
3. **Explore.** The whole card goes to manual (AdjustLandPlays), including the draw. After Done, auto-pass ends the turn, so the extra land cannot be played unless the player used the context menu during the prompt. Repro: G1 turn 16.
4. **Filter lands in affordability.** With Mountain, Forest and Mossfire Valley untapped, Maddening Hex ({1}{R}{R}) was not offered as castable; Gruul Signet was. Likely the known roadmap item, but it silently hides playable spells.
5. **Bot manual effects dropped.** Rogue's Passage, Furious Rise and Yasmin Khan each log "needs manual resolution" for a bot and nothing resolves (not a human-facing prompt). Confirm that bots are not meant to get the effect.

## C. What works well
- **The new layout.** With the panel docked on the right, the decision never hides my board. Attack, target, pay and block prompts all keep my battlefield and the opponents' boards in view, even at 1280x720.
- **Auto-pass / auto-pick / auto-pay.** A land play is 1 click, an aura or charm is 2, removal is 4. Opponent turns are skipped when nothing can be answered. The Menu toggles (auto-pass, auto-pick, auto-pay mode, per-step stops) work and are reflected in the step bar.
- **Declare attackers.** "Attack all -> Bot N", a dropdown per attacker, "A" for attack-all, and a clear "Attack with N" primary button. Sick creatures are not listed.
- **Blocking.** The COMBAT panel lists "X -> me (unblocked)", attacker chips are buttons, and the opponent seat shows "4 attacking" with "ATK -> Guest" on each tile (`77-blockers`).
- **Log.** Grouped by turn with filters; combat lines include life changes in red ("Life: Bot 1 40 -> 30"). Tutor results are hidden from spectators.
- **Reconnect.** A reload brings the full game back in ~0.4s (`rl.py` run).
- **Mulligan, scry, library search.** The bottom-card and scry pile UIs are clear, and the library window (filter, sort, type chips) is a big improvement (`26-bottom`, `43-scry`, `29-search-library`).
- **Rated enforcement and elimination.** The engine refuses disallowed tools in rated games with a clear sentence. A dead player's seat greys and shows "lost: life total 0 or less".
- **Spectating.** A third session sees the board and the public log, no hands, and a "Spectating" chip.
