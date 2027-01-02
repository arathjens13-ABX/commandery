# @commandery/carddb

Build script that turns Forge's GPL card data (`forge-gui/res`) into the JSON files Commandery loads.

```
npm run build -w @commandery/carddb          # FORGE_RES=/path/to/forge-gui/res overrides the source (default /home/claude/vendor/forge/forge-gui/res)
npm test -w @commandery/carddb               # runs against the generated JSON (build first)
```

`pictures.tsv` holds where each card's picture is on Scryfall, so browsers need not look it up (some networks block that).
`npm run pictures -w @commandery/carddb` rewrites it from Scryfall's daily card file and rebuilds. Run it after moving Forge to
a newer commit (a test fails until you do) or to pick up better scans.

`printings.tsv` lists every official printing of each card and token, for the art picker. The same command rewrites it, and the build
turns it into `data/generated/art/00.json` to `ff.json`. Run it after a new set to offer its art.

Output goes to `data/generated/` (override with `CARDDB_OUT`). The build never aborts on a bad file; problems are
collected as categorised warnings (printed, and stored in `meta.json`).

| file | content |
|---|---|
| `cards.full.json` | `CardDef[]` (scripts, svars, all faces) for server + engine |
| `cards.client.json` | `ClientCard[]` minified, no scripts, no `support` (the engine's coverage tool adds that) |
| `tokens.json` / `tokens.client.json` | `TokenDef[]` / `ClientToken[]` (image = Scryfall set `t<code>` + number from edition `[tokens]` sections) |
| `precons.json` | `PreconDeck[]` (188) |
| `brackets.json` | `BracketData` (Game Changers, MLD, extra turns, chained extra turns, combos) |
| `formats.json` | `FormatBanlists` (per format: banned, banned as commander, banlist date) |
| `meta.json` | counts, build time, Forge commit, unresolved precon cards, stats, warning counts |

## Counts (Forge commit 0fe10df9)

34,482 cards, 32,517 Commander-legal, 60 banned, 1,905 not_legal, 34,462 with an image, 3,985 can be commander,
53 Game Changers, 864 tokens (776 with images), 188 precons, 2,172 combos.
Layouts: normal 33562, transform 399, split 128, adventure 151, modal_dfc 101, prepare 71, flip 20, specialize 19,
omen 16, meld 14, vengeance 1.

## Rules used

**Parsing.** Cards are split into faces at `ALTERNATE` / `SPECIALIZE:<COLOR>` lines; `AlternateMode:` maps to the
layout (DoubleFaced=transform, Modal=modal_dfc, Split, Adventure, Flip, Meld, Omen, Prepare, Specialize, Vengeance).
`CopyFaceFrom:<name>` faces (composite split cards such as Bind // Liberate) are copied from the named card's front face.
`CardDef.name` is the front-face name; split cards are `Left // Right`. File names are never used for names.
`A:` lines become `SP`/`AB`, `T:` triggers (api = `Mode$`), `S:` statics (api = `Mode$`), `R:` replacements
(api = `Event$`). Params are split on ` | `, key/value on the first `$ `; the head key (`SP$`/`AB$`) is not in `params`,
but `Mode$`/`Event$` stay in `params` for T/S/R lines. `raw` is the original line prefixed with `A:`/`T:`/`S:`/`R:`.
Planeswalker Oracle `[+1]:` is rewritten as `+1:` (and `-` as U+2212).

**Mana.** Forge tokens `2`, `G`, `WU` (hybrid), `2R` (two-brid), `BP` (phyrexian), `RWP`, `CW`, `S`, `X` map to
`{2}{G}{W/U}{2/R}{B/P}{R/W/P}{C/W}{S}{X}`. cmc: X=0, `{2/W}`=2, hybrid and phyrexian=1. Split card cmc is the sum of halves;
every other layout uses the front face.

**Color identity.** Union over all faces of: mana cost symbols; explicit `Colors:` indicator; mana symbols in Oracle text
with parenthesised reminder text removed (hybrid counts both colors, phyrexian its color, `{2/W}` W); and the basic land
types of land faces (Plains W, Island U, Swamp B, Mountain R, Forest G — this is why Sacred Foundry is RW although its mana
text is reminder text). `Devoid` makes the face colorless but keeps the cost in the identity.

**Legality** (`legal.commander` uses `Commander.txt`, `legal.duelCommander` uses `src/duelCommander.ts`, `legal.oathbreaker` uses `src/oathbreaker.ts`), evaluated in order:
1. `not_legal` if any face has a non-traditional type (Plane, Phenomenon, Scheme, Ongoing, Vanguard, Conspiracy, Dungeon,
   Attraction, Sticker, Contraption, Emblem), or the card is a rebalanced Alchemy card (`cardsfolder/rebalanced/`, name `A-...`).
2. `banned` if the front name (or either half of a split card) is on the format's `Banned:` list.
3. `not_legal` if no printing exists in a set whose `Type=` is not `Funny`, `Online` or `Other` (a printing in an edition's
   `[rebalanced]` section does not count). So Un-sets, Mystery Booster playtest cards, Alchemy/Arena/MTGO-only cards are
   `not_legal`; Promo, Collector_Edition, Boxed_Set etc. count as paper.
4. Otherwise `legal`.

`legal.brawl` uses `Brawl.txt` and is `not_legal` for cards that are not on MTG Arena: neither in one of its `Sets:` nor in `Additional:`, with corrections in `src/brawl.ts`.

Counts (Commander): not_legal = 230 A- rebalanced + 159 Plane + 106 Vanguard + 102 Scheme + 25 Conspiracy + 14 Phenomenon + 1 Dungeon + 1,268 with no paper printing.
Conspiracy cards that are on the banlist are reported `not_legal` (type rule wins). `DUEL_BANNED_AS_COMMANDER` sets
`CardDef.bannedAsCommander.duelCommander`. Note: 'DeckRule:' Rulebreaker exemptions (13 commanders) are not modelled.

**Commander eligibility.** Front face is a Legendary Creature; or a Background (Enchantment — Background); or Oracle/`K:`/`Text:` says
"can be your commander"; or a Legendary Spacecraft / Legendary Vehicle with printed power (2025 rules — the Edge of Eternities and
Aetherdrift precons need this; the `Text:` rule alone would reject their commanders).

**Partner** (from the front face's `K:` lines): `Partner`; `Partner with:<Name>[:<Short>]` -> partnerWith; `Partner:Friends forever`;
`Partner:<Other>` (Character select, Survivors, Father & Son) -> `other` with that text; `Choose a Background`; `Doctor's companion`;
Enchantment — Background -> background; Legendary creature with subtype Doctor -> doctor.

**maxCopies.** Basic supertype -> 999; `A deck can have any number of cards named` -> 999; `K:DeckLimit:N` / "up to <word> cards named" -> N; else 1.

**Brackets.** `gameChanger` / `bracketFlags` match the card name or any face name against `lists/*.txt`.
`estimateBracket` is a port of Forge's `CommanderBracketCalculator` (see `packages/shared/src/deck.ts`).

**Images / dates.** Only edition card lines (not `[tokens]`/`[other]`) are used. Preference order: `[cards]` section of a
non-Funny/Online/Other set that is not Collector_Edition/Boxed_Set/Promo; then the same with those types; then other sections;
within a tier plain numeric collector numbers (`123`, `123a`) before odd ones, then newest date. Printings dated in the future are
deprioritised. Editions without `ScryfallCode` (6) use their lowercase `Code`. `releaseDate` = newest (non-future) paper printing date;
`rarity` is the chosen printing's.

**Precons.** Headers are case-insensitive, `[Sideboard]` ignored, `Name=` bracket tags stripped (`[SET] [YEAR]`), trailing `+` on card names stripped,
names resolved against the card DB (canonical names written out). Unresolvable cards are listed in `meta.json -> unresolvedPreconCards`
(currently 2, both cards missing from Forge's data: Arvinox, the Mind Flail; Baldin, Century Herdmaster).

## Known limitations
- Cards that exist in editions but not in Forge's `cardsfolder` are absent.
- `A:` lines with unusual heads (e.g. `ST$` on Circling Vultures) are dropped with a warning.
- Specialize cards keep all six faces; `layout` is `specialize`. Meld result faces are included only where Forge puts them in the same file.
- `canBeCommander` is true for Backgrounds, but a Background alone is not a legal commander (the validator checks pairing).
