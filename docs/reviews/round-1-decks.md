# Round 1 review: deck import and deck building

Reviewer: UX/product agent. Method: Playwright against the production build at :8080 (desktop 1440x900 and phone 390x844), plus reading `apps/web/src/decks/*`, `pages/Decks.tsx`, `components/CardSearch.tsx`, `cards/search.ts`, `packages/shared/src/deck.ts`. Screenshots are in `docs/reviews/r1-decks/` (named below). Test inputs are reproducible from the texts quoted. Card images are text frames in this sandbox and are not reported.

Terms: "dialog" = Import dialog preview line; "panel" = deck panel validation after import.

---

## P0: broken or blocks a core flow

### P0-1. A category header after `Commander` turns every following card into a commander
- Evidence: paste `Commander (1)` / `1 Atraxa...` / blank / `Ramp (3)` / `1 Sol Ring` / ... / `Lands (1)` / `1 Command Tower`. Dialog: "Found 5 cards, commander: Atraxa + Sol Ring + Arcane Signet + Cultivate + Command Tower". Import is enabled and succeeds; the deck gets 5 commanders and an empty 99, with errors like "Sol Ring cannot be a commander" (`imp-archidekt_catheaders_plain-dialog.png`, `...-result.png`). The same happens with any unknown header, e.g. `Creatures (30)`, `Ramp`.
- Cause: `parseDeckText` (`packages/shared/src/deck.ts` ~L124-150). `SECTION_ALIASES` only knows commander/deck/main/sideboard/etc. Unknown headers are not recognised, so `section` stays `commander`. Headers without a count (`Ramp`) fall through as card names.
- Why it matters: this is the standard shape of Archidekt/Deckstats/EDHREC-style exports. A silently destroyed import on the first real paste ends the user's trust in the importer.
- Recommend: treat any line that matches `^[A-Za-z][A-Za-z &/'-]*(\s*\(\d+\))?:?$` with no leading quantity as a category header. Headers that are not recognised sections reset `section` to `main` and are remembered as a category tag. Cap commanders at 2 in the parser and report the extra lines instead of accepting them. Move the heuristics into a tested pure function with fixtures for each real export format (`packages/shared/test/deck.test.ts`).

### P0-2. Import never tells the user what it dropped or could not resolve, and it will create an empty deck
- Evidence: the dialog only checks syntax. It never looks names up in the card DB, even though the deck panel does so after import. With typos (`Sol Rng`, `Totally Fake Card`, `Cultivate x`) the dialog says "Found 15 cards, commander: Atraxa" with no warning (`imp-typos_unknown-dialog.png`). Unknown cards then sit under an "OTHER" group in the deck and each becomes its own red validation box. Sideboard/Maybeboard/Companion/`SB:` lines are dropped silently: the dialog counts only what it kept. An MTGO `.dek` XML paste produces "Found 0 cards" plus a list of unreadable lines, and the Import button is still enabled. Clicking it creates an empty deck named "Imported deck" (`imp-mtgo_xml-dialog.png`). No toast follows any import.
- Why it matters: users cannot tell whether 99 of 100 cards arrived or 80 did. Moxfield and Archidekt both show an "unmatched cards" step before committing.
- Recommend (`apps/web/src/decks/ImportExport.tsx`, `lib/data` / card cache):
  1. After parsing, resolve every name with the same lookup the validator uses (`cacheLookup` / `ensureNames`). Show a review step: "97 matched, 2 not found, 3 ignored (Sideboard: 1, Maybeboard: 2)". List the not-found lines with a "did you mean" suggestion (top fuzzy match) and a Skip/Replace choice.
  2. Disable Import when 0 cards matched.
  3. After import, toast "Imported 97/100 cards, 2 not found" and keep the not-found list visible in the deck panel with a one-click fix.
  4. Store canonical card names on import. Currently `command tower`, `Swords To Plowshares` are saved and exported as typed.

---

## P1: significant friction or missing expected feature

### P1-1. Commander is not found in common layouts, and there is no way to choose one in the dialog
- Evidence: (a) Archidekt-style `// Commander` header with `[Commander{top}]` tags: "commander: none detected". `//` lines are discarded as comments and the tag is stripped, so Atraxa lands in the 99 (`imp-archidekt_headers-result.png`). (b) Commander on its own, then a blank line, then the deck, with no header (the format the code comment mentions): none detected. The parser has dead variables `blankAfterCards` and `sawMainHeader` (`void`ed) where this was meant to be handled. (c) MTGO text with the commander under `SB:`: lost. (d) `Cultivate [Ramp,Maybeboard]` is imported into the main deck.
- Recommend: parse `[Commander{...}]` and `// Commander` section comments. If no commander is detected after resolving names, infer it from a first block of 1-2 `canBeCommander` cards before the first blank line, or from a lone `canBeCommander` card whose identity covers the deck. Always show a commander picker in the dialog (select among the matched cards that can be commanders) and show the detected commander as an editable chip. Treat a `Maybeboard`/`Considering` category tag as an ignored card.

### P1-2. Æ cards and single-slash DFC/split names are not found; "Æ" is also unsearchable
- Evidence: `Æther Vial` and `Ætherflux Reservoir` -> "Unknown card". `Aether Vial` works, and the search box finds `aether vial` but returns 0 for `Æther Vial`. `Delver of Secrets / Insectile Aberration` and `Fire / Ice` -> unknown, while `Fire // Ice`, `Delver of Secrets` (front only), accents (`Lim-Dûl's`, `Jötun`) and ASCII-folded names all resolve (`imp-dfc_split-result.png`). Moxfield, Archidekt and Scryfall write Æ and many exports use a single slash.
- Cause: `normalizeName` (`shared/src/deck.ts` L15) handles accents and `//` only. The search `fold()` (`cards/search.ts` L61) likewise.
- Recommend: in both, map `Æ/æ` -> `ae`, and collapse a single ` / ` between words to ` // `. Also try matching on the front face alone when a name has `/`. Add fixtures: `Æther Vial`, `Fire / Ice`, `Wear/Tear`, `Bala Ged Recovery`.

### P1-3. Scryfall-style search syntax silently returns 0 results
- Evidence: `c:g t:creature`, `cmc<=2`, `mv=3`, `id:wub`, `is:commander`, `r:mythic`, `set:cmm`, `power>=5`, `o:/regex/`, `(t:elf or t:druid)` all return "0 cards" with no hint (`08-syntax-search.png`). Only `t:`, `o:`, `n:`, quotes and `-` are parsed (`parseTerms`, `cards/search.ts`); anything else is a literal substring. Typos (`sol rng`) also return nothing, with no suggestion. The placeholder advertises "syntax", so players will try Scryfall's.
- Recommend: add `c:`/`id:`/`ci:` (with `<=`, `>=`, `=`), `mv:`/`cmc` comparisons, `r:`, `pow/tou`, `is:` (commander, gamechanger, fetchland as tags only if data exists), `or` and parentheses. Where a token is unrecognised, show "Didn't understand `cmc<=2`: supported filters: ..." under the box with a link to a syntax popover, instead of silently ANDing it as text. Add a fuzzy fallback ("Did you mean Sol Ring?") when the result is empty. Move this out of the worker-only index so tests cover it (`cards/search.test.ts`).

### P1-4. Setting a commander silently replaces and gives no pairing guidance
- Evidence: with Atraxa chosen, pressing Cmdr on Thrasios replaces Atraxa with no toast or undo. With Thrasios + Tymna, pressing Cmdr on Atraxa wipes both (`05-replace-cmdr.png`). Partner and Background pairs do work (`04-partner-pair.png`, `07-background-pair.png`), but nothing suggests them. After picking Thrasios, the search does not offer "show compatible partners", and a Background pair needs the user to know to type `t:background`.
- Recommend: after the first commander is set, show a "Partner / Background / Friends forever" quick-filter chip in the search bar that applies the rule from `checkPartnerPair`. When Cmdr would replace an existing pair, toast "Replaced Thrasios + Tymna with Atraxa" with Undo, or ask first. Label buttons "Set as commander" / "Add as partner" rather than one ambiguous "Cmdr". Files: `pages/Decks.tsx`, `decks/deckOps.ts` `setCommander`, `components/CardSearch.tsx`.

### P1-5. Mobile: the deck editor is unusable
- Evidence (390x844): the page is 611px wide, so it overflows horizontally and the nav is cut off after "Ladder". The deck list, then 32k search results, then the deck panel are stacked in one column. The deck panel sits about 4000px down (`43-m-full.png`). Row actions `-`/`+`/`Cmdr` are `display:none` until `:hover` (`global.css` L243). After a tap, `actions visible: False`, so cards cannot be removed on touch. A tapped card pins a hover preview that covers the screen and blocks taps on the header buttons (`42-m-imported.png`; Test hand could not be tapped).
- Recommend: below ~800px, use two tabs ("Search" / "Deck (97/100)") with a sticky bottom bar showing count, validity and bracket. Make row actions always visible on `(hover: none)`. Make the hover preview tap-to-dismiss, or open a sheet on long-press.

### P1-6. Deck library does not scale
- Evidence: imports are all named "Imported deck" unless the user types a name; a sidebar of 8 of them is indistinguishable (`imp-dfc_split-result.png` left column). Duplicate and same-name decks are allowed with no warning (`32-dupe-names.png`), so two "Forces of the Imperium" look identical. The sidebar item shows only commander and card count, with no validity badge, bracket, colour identity, or last-edited time. There are no folders, tags, search, sort or multi-select, and "Delete" is one confirm away on the selected deck. Every import and duplicate creates a deck; "Import" in the header of an open deck still creates a new deck rather than offering "replace this deck".
- Recommend: default the import name to the commander (or precon name) plus a counter, and auto-suffix duplicates ("(2)"). Show colour pips, N/100 and a valid/invalid dot per item. Add a filter box and sort (recent, name, colour). Add folders/tags (store `folder?: string` in `SavedDeck`, `deckStore.ts`). Make the header Import offer "Replace contents of this deck". Also move deck actions to a per-row menu.

### P1-7. Deck panel lacks the analysis serious Commander players check
- Evidence: curve (nonland only) and a flat type-group list are all there is (`21-precon-imported.png`). Missing: colour source/pip counts per colour, average MV, ramp/draw/removal/board-wipe counts, land count by type, a tag/category system, per-card price, a visual/grid deck view, sort and group options, "Game Changers: N/3" counter, and recommendations of the kind EDHREC provides. Auto-category counts are what lets a user judge "is this deck sane" without play.
- Recommend (first slice, cheap and client-only): header strip with `Lands 37 | Ramp 10 | Draw 8 | Removal 9 | Wipes 3 | Avg MV 3.1` using oracle-text heuristics; a colour-pips / sources bar; a group-by toggle (type / MV / category) and a grid view. Files: `decks/deckOps.ts` (pure analyzers, unit-tested), `DeckPanel.tsx`.

### P1-8. Validation output swamps the panel
- Evidence: with 12 problems, each is its own large red box and the card list is pushed off screen (`imp-dfc_split-result.png`). The unknown-name error does not say which line to fix or offer a fix. A newly created empty deck is shown as "Bracket 2: Core". An unknown card also drops the bracket estimate silently.
- Recommend: collapse into one "Not valid: 12 issues" row that expands; group by kind (unknown, singleton, identity, size); make each issue clickable to scroll to and highlight the card, with an inline fix ("Remove", "Replace with..."). Show the bracket as "-" until a commander and 20+ cards exist.

### P1-9. No URL import (planned) and no file import/export
- Evidence: there is no URL field, no file picker or drag-and-drop for `.txt`/`.dek`/`.csv`, and Export is copy-only (no download). CSV (Moxfield "Count,Name,Edition") imports the header row as a card named "Count,Name,Edition" and drops the data rows (`imp-csv-*`). Tab-separated text yields `Sol Ring CMM`.
- Recommendation for URL import: see the dedicated section below. For files: add "Upload file / drop here" to the paste tab, accept `.txt .dek .csv .json`, and detect formats by sniffing (`<Deck`, header row, tabs). Add "Download .txt" and a "Copy as Moxfield-compatible text" option to Export, which should also include a `Commander` header and set codes only if known.

---

## URL import: where it lives and what it needs

UI: add a first tab "From link" in the Import dialog (`ImportExport.tsx`, before "Paste text"), with one input ("Paste a Moxfield or Archidekt deck link") that also accepts a bare deck ID. Smart-paste: pasting a recognised URL into the Paste-text box should switch to this flow. Show the same review step as P0-2 (matched/unmatched, commander chip). Also expose "Re-import from link" on decks created this way (store `source: {site,id}` in `SavedDeck`).

Server (new `apps/server/src/importers.ts`, routed from `http.ts` under `/api/import?url=`): the browser cannot call either site directly (CORS, and Moxfield sits behind Cloudflare), so a server proxy is needed. It must allow-list hosts to `moxfield.com` and `archidekt.com` (SSRF), cap response size and time, rate-limit per IP, and cache by deck id for a few minutes. It returns the same `DeckList` shape plus `unmatched[]`, and the client passes it through the review step.
- Archidekt: public JSON at `https://archidekt.com/api/decks/{id}/` (the id is the number in `/decks/{id}/...`). Each card entry has a quantity, a `categories` array (one of which is "Commander" for commanders) and an oracle card name. I am fairly (not fully) sure about field names, so the builder should fetch one real deck and write fixtures. Maybeboard is a category named "Maybeboard" or "Sideboard".
- Moxfield: public decks use `https://api2.moxfield.com/v2/decks/all/{publicId}` (id from `/decks/{publicId}`) with `mainboard`, `commanders`, `sideboard`, `maybeboard` maps keyed by card ids. Uncertain: Moxfield has restricted unauthenticated API access and may require a User-Agent allow-list or an API key; treat it as best-effort with a clear error ("Moxfield blocked the request. Export as text and paste it instead"). Do not scrape HTML.
- Both are untestable from this sandbox (no outbound access), so ship behind a fixture-based test and a feature flag. Also respect that private decks fail: show "This deck is private" rather than a generic error.

---

## P2: polish

- Hover preview is a large panel anchored at the top-left that covers the deck list and search results while the user scrolls (`04-partner-pair.png`). Anchor it beside the cursor and stop it covering the row under it.
- The search list gives no "in deck" indicator or count on a row (`Island` shows only `+`). Adding the 6th copy of a singleton card only produces a toast. Add a count badge, grey out added singleton cards, and use `+` / `+10` for basics.
- "Deck identity" filter is off by default after a commander is chosen, so off-colour cards show up. Default it on, with an "Ignore colour identity" escape hatch.
- `*CMP*` / companion lines: `1 Lurrus... *CMP*` is added to the 99; `Companion` sections are ignored without a message. Keep a companion slot or at least report it. Also `About:` header text becomes a card ("Unknown card: About: whatever").
- Test hand (`30-testhand.png`): works, with a free first mulligan and London bottoming, but the first mulligan button says "New hand" and a label hint only shows from mulligan 2. No Keep action, no turn-by-turn goldfish (play land / next turn), no land-count odds. It does not show commanders and "Draw" does not report the library size.
- Deck header buttons wrap (`Export` falls under the title on long names) at 1440px (`21-precon-imported.png`). Put Test hand/Import/Export in an overflow menu.
- Export uses `Commander` / `Deck` headers and alphabetical order only: it lacks set codes and categories, so a Commandery -> Moxfield round trip loses printings. Round trip itself is clean: I imported a precon, removed 3 cards, exported and re-imported, and got 97 identical cards and the same commander (`22-export.png`, `23-roundtrip.png`).
- Persistence is `localStorage` only (reload kept all decks). The "stored in this browser only" note is easy to miss. Offer "Download all decks (.json)" and "Import backup" and a one-time banner when the user has 3+ decks and has never exported.
- Deck-name rename dialog allows exact duplicates; add inline validation.
- The result list says "Load more (60 / 32517)" with no virtual jump; fine, but add "Sort by EDHREC rank/popularity" once available.

---

## What works well (keep)

- Partner, Friends-forever and Background pairing is rule-checked and works: Thrasios + Tymna and Wilson + Acolyte of Bahamut set correctly and show combined identity (`04-partner-pair.png`, `07-background-pair.png`). `*CMDR*` markers on two lines also give a partner pair.
- Moxfield text with set codes, collector numbers and `*F*` foil markers parses cleanly. `1x`, `(set) num`, `[SET]`, Sideboard/Maybeboard headers and `SB:` are handled; accents (`Lim-Dûl`, `Jötun`) and front-face-only DFC names resolve.
- All 188 precons import in one click with a searchable list; each is exactly 100/100, "Valid", with a curve and bracket (`21-precon-imported.png`).
- Live validation covers count, singleton, identity and bans; the bracket estimate gives reasons. The "Only N lands" warning is useful.
- Text round trip (export -> re-import) preserves the deck exactly.
- Card DB search is fast (first results in about 1 s after load) and handles `t:` `o:` `-` and quoted phrases and accent-insensitive names.
- Persistence after reload, duplicate (adds "copy") and delete-with-confirm all work. Goldfish hand with London mulligan is a good start.

---

## Suggested order for builders
1. P0-1 and P0-2 together (parser fixes + review step), with a fixtures test file built from the formats above.
2. P1-2 (Æ and slash names) and P1-1 (commander detection/picker), since they share the parser.
3. P1-3 (search syntax and "didn't understand" hint).
4. P1-5 (mobile) and P1-6 (library) before URL import (P1-9), so imported decks have somewhere to live.
5. P1-7/P1-8 analysis and validation UX.

Scripts used (not part of the repo): `/tmp/r1/*.py`, with input fixtures in `/tmp/r1/fmts.py`.
