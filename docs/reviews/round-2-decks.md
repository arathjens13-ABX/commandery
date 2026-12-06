# Round 2 review: decks and the new-user journey

Reviewer: fresh UX/product agent. Method: Playwright + Chrome against the production build at :8080 (desktop 1440x900, phone 390x844 touch), code reading in `apps/web/src/**`. Screenshots are in `docs/reviews/r2-decks/` (cited by number). Scryfall is unreachable here, so card art is text frames; that is fine, but see B-9. Round-1 reference: `docs/reviews/round-1-decks.md`.

Overall: round 1 landed well. The importer, review step, search syntax, deck analysis and mobile editor are now credible next to Moxfield and Archidekt. The weakest area is no longer the deckbuilder; it is the path from "I just landed" to "I am playing", which has dead ends.

---

## A. Round-1 verification

| R1 item | Verdict | Evidence |
|---|---|---|
| P0-1 Category header after `Commander` made every card a commander | **Fixed** | `Commander (1)` / `Ramp (3)` / `Lands (1)` paste: review shows "5 matched", one commander (Atraxa). `// Ramp` and `[Ramp]` tags also fine (11-imp-cat, 11-imp-arch). |
| P0-2 Import hid dropped/unknown cards, allowed empty deck | **Fixed** | Review step with matched / not found / ignored badges, "Did you mean" chips, "Import 4 cards" count (11-imp-typos). Garbage text: "0 matched... nothing to import", Import button absent. Toast "Imported 10/13 cards, 3 not found" and a "Needs attention" list with `Add Sol Ring` / `Dismiss` (95). Canonical names stored: `command tower` exports as `Command Tower`. |
| P1-1 Commander detection / picker | **Fixed** | `// Commander` + `[Commander{top}]` detected; bare first block "Guessed from the first block" (11-imp-blank); picker select in review. Maybeboard tag shows "Ignored (1)". |
| P1-2 Æ and single-slash names | **Fixed** | `Æther Vial`, `Fire / Ice`, `Delver of Secrets / Insectile Aberration`, `Ætherflux Reservoir` all match (6 matched). Search `Æther Vial` returns Aether Vial. |
| P1-3 Scryfall syntax returned 0 | **Fixed** | `c:g t:creature` 4,366; `cmc<=2` 11,222; `id:wub`; `is:commander` 3,764; `r:mythic`; `set:cmm` 250; `pow>=5`; `o:/draw a card/`; `(t:elf or t:druid)` 925. Misspelling `sol rng` shows a clickable "Did you mean Sol Ring?" (31). |
| P1-4 Commander replace gives no feedback / no partner guidance | **Fixed** | Panel row "Add partner: Partner (show matching cards)"; button reads "Add as partner" / "Set commander"; replacing shows toast "Replaced Atraxa with Thrasios [Undo]" (40, 42, 50). |
| P1-5 Mobile editor unusable | **Partly** | Fixed: no page overflow (scrollWidth 390), Decks / Search / Deck (100) / Stats tabs, sticky bar "100/100 Valid Bracket 2 + Test hand", always-visible +/- (63-66). Still open: nav links beyond "Ladder" (Tiers, Formats, **Settings**) sit off-screen at x>=389 with no scroll cue (B-2); tapping a deck row shows no card text on phone (67); +/- targets are 32x32 and Import/Export/Test hand are 25px tall (<44). |
| P1-6 Deck library scale | **Partly** | Fixed: commander-based default names, "(2)" suffix on duplicates, colour pips, N/100, validity dot, last-edited, filter box, sort (recent/name/colours), Folder, rename duplicate check, "Download all decks (.json)" (94, 21). Open: Import from inside an open deck still always creates a new deck, there is no "replace this deck" (93). |
| P1-7 Analysis | **Fixed** | Strip Lands/Ramp/Draw/Removal/Wipes/Avg MV/GC, curve, pips vs sources per colour with "low" warning, group by type/MV/category, list/compact/grid (70, 21). Missing vs EDHREC: prices, per-card recommendations. |
| P1-8 Validation swamps panel | **Fixed** | One collapsed "Not valid, 7 issues: 1 deck size, 2 banned..." row; grouped by kind with Remove buttons; bracket shows "-" until valid input (30, 95). Minor: expanded list is an inner scroll box that clips the last row mid-line (95). |
| P1-9 URL/file import, export | **Fixed** | From link tab, Upload file, `.csv` header row no longer a card, Download .txt, backup/restore. Link failure is graceful: "Could not reach the deck site... Paste the text instead"; bad URL gets format hint (91, 92). |
| P2 Hover preview covers UI | **Not fixed** | Hovering a deck row still pins a large preview over the search toolbar and deck list at top-left (71). |
| P2 "in deck" badge in search | **Fixed** | `x1` badge on the row (40). |
| P2 Deck identity default | **Fixed** | Checked by default once a commander exists; count drops 25,081 vs all (21, 95). |
| P2 Companion / `About:` | **Partly** | Companion reported "Ignored (1)" and `About:` no longer becomes a card; but companions are dropped rather than kept (11-imp-cmp). |
| P2 Test hand | **Not fixed** | Still "New hand / Draw a card / Reset", "7 cards, 2 lands", no Keep, no commander shown, no turn stepping (22). |
| P2 Header buttons wrapping | **Fixed** | Test hand / Import / Export on one row (21). |
| P2 Export lacks set codes/categories | **Not fixed** | Export is `Commander`/`Deck` headers, alphabetical, names only. |
| P2 Persistence note | **Fixed** | "Decks are stored in this browser only. Download all decks (.json) - Restore backup". |

---

## B. New findings (ranked)

### P0

**B-1. A brand-new user cannot start any game, and nothing says why or how to fix it.**
Steps: open `/` with no decks (01-landing, 96). Observed: "Queue up" and "Create table"'s Create button are disabled; the only hint is the disabled select text "No decks - build one in Decks" (not a link). Nothing offers "Play with a precon". The real route is Decks -> Import -> Official precons (188) -> find one -> Import -> back to Lobby -> Create table -> Add bot x3 -> Ready -> Start game: about 12 clicks and 4 pages. The lobby also never says what Commandery is.
Why: the product's promise ("play people anywhere", "practice vs bots") is invisible on first visit; Showdown's first screen is a one-click "Play". This is where most drop-off will happen.
Fix: (1) when `decks.length === 0`, replace the Find-a-game card body with a "Start here" card: "Play a practice game now": a precon dropdown plus "Play vs 3 bots" which imports the precon, creates a casual 4-seat table, adds bots, readies and starts. (2) Add a one-line pitch and "New to Commander? Read the rules" link (Formats page) above the fold. (3) Make the disabled select a real link/button to Decks. Files: `pages/Lobby.tsx`, `net` lobby actions, `decks/deckStore.ts` (precon import helper from `ImportExport.tsx`).

**B-2. On a phone, Tiers, Formats and Settings are unreachable by discovery.**
Steps: 390x844, any page (60-m-lobby, 63). Observed: nav shows Lobby/Decks/Cards/Ladder; Tiers/Formats/Settings are positioned at x=389, 444, 520 inside `.navbar nav{overflow-x:auto}` with no fade, arrow or hamburger. Settings holds card images, automation and auto-pass stops, so a phone player cannot find them; Formats is the only rules explainer.
Fix: below 760px move secondary links into a "More" menu (or bottom tab bar) or add an edge fade plus a visible chevron. `styles/global.css` L56-59, L271; `App.tsx`.

### P1

**B-3. A deck has no "Play" action.** The deck header has Test hand / Import / Export only (21); the import toast gives no next step. Add a primary "Play this deck" (vs bots / queue / table) and default the lobby deck to the last-edited one. `pages/Decks.tsx`, `DeckPanel.tsx`.

**B-4. The queue gives a solo player no way out.** (81) "Searching for a 4-player pod (1 waiting) - 1s" with only Leave queue; the 60s widening is not explained. Show the widening schedule and, after ~30s, "Nobody yet? Play vs bots now". `pages/Lobby.tsx`.

**B-5. Table room: "Start game" is disabled with no reason, and bots take three steps.** (83) Ready, Add bot x3, then Start. Add "Fill with bots", a tooltip or inline reason on disabled Start, and auto-ready the host after Use deck. `pages/Lobby.tsx`.

**B-6. Keyboard search flow is slow: 15 tab stops from the search box to the first result's Add button, and arrow keys do nothing.**
Steps: focus search, type `sol ring`, press Tab repeatedly (script `t8b`): Sort, A-Z, Grid, Filters, W U B R G, Color mode, 4 checkboxes, Search syntax, then `Add Sol Ring`. ArrowDown+Enter does not add. Enter in the box does nothing, so "type name, Enter" quick-add (Moxfield's core loop) is missing.
Fix: Enter adds the top result (Shift+Enter = set as commander); ArrowUp/Down move a roving highlight over rows with `aria-activedescendant`; put filters after results in DOM order or give the toolbar a single roving tab stop; add a skip link. `components/CardSearch.tsx`, `pages/Decks.tsx`.

**B-7. Empty-state commander discovery is weak.**
Steps: New deck (30). The panel says "Search for a legendary creature and press Set as commander" but the results list starts with `+2 Mace` and 34k non-commanders; "Can be commander" is unchecked. Fix: when a deck has no commander, default the filter to "Can be commander" (or show a "Pick a commander" step with popular/random commanders). Also, with a commander set, results hidden by identity give no hint: searching `atraxa` under Thrasios shows 2 cards and no "N hidden by colour identity" link (44). Fix: show "3 more outside your colours (show)". `CardSearch.tsx`.

**B-8. Phone: tapping a card in the deck or results shows nothing, so you cannot read a card.**
Steps: 390x844, Deck tab, tap a row (67): only a hover-like highlight. In text-frame mode (or when art fails) the oracle text is the only way to evaluate a card. Fix: tap name opens a bottom sheet with card face and Set commander/Add/Remove; long-press is not discoverable. `DeckPanel.tsx`, `CardSearch.tsx`.

**B-9. Image state is silent, and the toggle is only on the Settings page.**
Observed: default is images on (Settings: "Text-only cards" unchecked, 02-settings). When Scryfall is blocked or slow, every card is a dense text frame with no banner such as "Card art unavailable - showing text". The only control is Settings -> Card images; none in the deckbuilder grid, game menu or Cards page. Console shows `ERR_TUNNEL_CONNECTION_FAILED` repeatedly. Fix: an inline "Images: On/Off" toggle next to Grid/List and in the game Menu; on repeated image failures show a one-time toast with a link to Settings. `cards/images.ts`, `CardSearch.tsx`.

**B-10. Hover preview still obscures the workspace (R1 P2, now P1 because it fires on every deck row).**
See 71: 400x400 preview at top-left covers the search box and filters. Anchor it beside the cursor or in a fixed spot over the (empty) left library column, add a short delay (~250 ms). the preview component under `apps/web/src/components/`, `styles/global.css` ~L170-175.

**B-11. No deck sharing.** Only copy/download text and `.json` backups; decks live in one browser. Add "Copy share link" (`/d/<id>`) with a read-only deck view offering "Copy to my decks" and "Play with this deck". It also feeds B-1 (a link lands a new user on a playable deck). `apps/server/src/http.ts`, new `pages/DeckView.tsx`.

### P2

- **B-12 Deck Grid view clips names.** The count badge overlays the title, so "Dragonmaster Outcast" reads "gonmaster Outcast" and "Neverwinter Hydra" reads "ven Hydra"; the +/- strip covers the card's text (72). Give the count its own corner and shrink the controls. `DeckPanel.tsx`, CSS `.dg-*`.
- **B-13 Review step's "1 issue" badge is unexplained.** In 11-imp-cat the badge shows "1 issue" (it is the 100-card check) with no text; users will think the import found a problem. Say "Deck has 5/100 cards (you can add more later)" or hide the count issue on import. `ImportExport.tsx` L362.
- **B-15 Search rows use F / P / M circles with no legend.** Full/Partial/Manual automation is shown as a single letter in a coloured ring; only a title tooltip (invisible on touch). Add a one-line legend under the result count and expand the badge text in the grid (`CardSearch.tsx`).
- **B-16 Accessibility.** No `h1` on any page, no skip link; modals have `role=dialog aria-modal` but no `aria-labelledby`. Buttons show a 2px blue focus ring, but selects/inputs use `outline:none` plus a border colour change (`global.css` L92); use `:focus-visible`. Contrast: muted text 5.3:1 is fine, but the `B` pip (#5b4b62) is 2.0:1 and white on the primary button is 4.1:1. Phone touch targets: +/- 32px, Test hand/Import/Export 25px tall. The validity dot in the deck list is colour-only (tooltip only). Replace toast with Undo auto-dismisses, so keyboard users cannot reach it. Icon buttons are otherwise well named (`Add Sol Ring`, `Remove one X`, `Color W`).
- **B-18 Ladder / Tiers empty states are dead ends.** "No rated games yet." / "No data for these filters yet." (02-ladder, 02-tiers). Add: "Rated games are human-only; bot tables are unrated. Create a rated table or queue to appear here", and a note that guests are not ranked (the lobby says "register to keep a rating", but Ladder does not). Tiers: show the 10-game threshold progress.
- **B-19 After conceding versus bots the game keeps running** and the page stays on the table with a greyed "conceded" seat and only Leave (e2e `r2-gameover.png`); the new player may think they are stuck. Offer "Leave" as primary plus "Keep watching the bots".

---

## C. What works well (keep)

- Import review: counted badges, did-you-mean chips, commander picker, duplicate-safe naming, graceful link failure.
- Search syntax with cheat sheet, regex, `or`/parentheses, misspelling suggestions, Æ/accent folding.
- Overview strip, pips vs sources with "low" warning, curve, plain-English bracket reasons, group/view options.
- Validation grouped by kind with Remove, "Needs attention" fixes, Undo on commander replacement, partner row.
- Phone editor: tabs, sticky status bar, no overflow.
- Formats page is the right onboarding content; it only needs a link from the lobby.
- Table: auto-pass settings, clear mulligan prompt, readable log, Return-to-game pill; legal footer on every page.
