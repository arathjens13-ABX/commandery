# Roadmap

Live, editable version: https://claude.ai/artifact/WZYRAqupeAawkN9DmNxgqw (keep both in sync after each round).

| Item | Area | Horizon | Status |
|---|---|---|---|
| Import decks from Moxfield and Archidekt links | Decks | Now | Done (0.2.0) |
| Stronger paste import: set codes, categories, maybeboards, clear error report | Decks | Now | Done (0.2.0) |
| Deckbuilder flow: commander picker, identity-aware search, quick add | Decks | Now | Done (0.2.0) |
| Table readability: seat sizing, hand, stack, clearer prompts | Table | Now | Done (0.2.0) |
| Fewer clicks: smarter auto-pass, hotkeys, auto-pick a single legal target | Table | Now | Done (0.2.0) |
| Mobile-friendly table layout | Table | Now | Done (0.2.0) |
| Auto-pay with Signets and filter mana sources | Engine | Now | Done (0.3.0) |
| Automate Cascade, Storm, spell copies, cast-without-paying, Suspend | Engine | Next | Planned |
| Deck sharing links | Social | Now | Done (0.3.0) |
| Profiles, friends list | Social | Next | Planned |
| Replay viewer polish | Social | Next | Planned |
| Duel Commander, Brawl, Oathbreaker | Formats | Later | Planned |
| Stronger practice bot (easy, normal, hard) | Engine | Later | Done |
| Public hosting: Deploy-ready (0.4.0); go-live needs owner's account (single instance + SQLite volume; Postgres for multi-instance is later) | Ops | Now | Deploy-ready |
| Postgres + multi-instance scale, resume games after restart | Ops | Later | Planned |
| Link import verified against live Archidekt/Moxfield (sandbox can't reach them) | Decks | Now | Planned |
| Deck view on the table: card images mode check, hand bar sizing | Table | Now | Planned (needs real Scryfall access to check art mode) |
| Release blockers from round-3 QA (concede/game over, ghost tables, clean exit, rating farming) | Release | Now | Done (0.4.0) |
| Resume running games after a deploy (replay saved inputs) | Ops | Next | Planned |
| Takedown contact email in README | Release | Now | Needs owner |
| New-user path: play a precon vs bots in one click | Onboarding | Now | Done (0.3.0) |
| Impulse-play effects (MayPlay/exile-play, ~460 cards) | Engine | Next | Planned |
| Cancel-rollback probe mismatch (1 in 1,052) | Engine | Now | Done (0.4.0): decisions left in a turn aborted by a concede are now settled |

## Gameplay UX roadmap (2026-12-06)
| Step | What | Status |
|---|---|---|
| 1 | Whose move is it: turn banner, "your move" glow, opponent "thinking" badge, pass outcome, tab title, optional chime | Done (PR #5) |
| 2 | Hidden info: show reveal windows, opponents' revealed/looked-at hands on their mat, library reveals visible (engine), "seen this game" list | Done (PR #6) |
| 3 | Card effects: opponent cast spotlight, stack-to-target arrows, better scry/surveil/search windows, mode and X choices | Done (PR #7) |
| 4 | Combat motion: attack slide, block clash, damage numbers, death fade; reduced motion + on/off setting | Done (PR #8) |
| 5 | Polish: hand fan fit at 1080p, clearer playable cards, source card on choices, phone parity | Done (PR #9) |
| 6 | Play areas and feel: labeled zones (creatures, artifacts, enchantments, planeswalkers and other, lands) with library/graveyard/exile piles; card-play animations; optional manual draw | In review |
| 7 | Hands-on table: table kit, library pile menu, drag and drop, dice/coin/random player, quick tokens, hotkeys | In review |
| 8 | Game trackers: storm and spells this turn, lands played, cards drawn, graveyard types, designations (Monarch, Initiative, Day/Night, City's Blessing), life history | In review (Day/Night and City's Blessing need engine support first) |
| 9 | Priority control: auto-yield to a trigger, stop on a named card (watch list), auto-pay preview (hold priority already works: you get priority back after casting) | In review |
| 10 | Table talk: quick messages, point at a card, chat bubbles, card links in chat | In review |
| 11 | Board readability: P/T colors vs printed, keyword tags, summoning-sick marker | In review |
| 12 | End-of-game summary: per-player totals and the full life chart | In review |
| later | Undo / takeback request (needs engine rollback), Day/Night and City's Blessing (engine), Planechase / Archenemy | Planned |
| later | Engine: play with top of library revealed (Courser), look at top any time (Bolas's Citadel) | Planned |

## Improvement loop
Each round: (1) independent reviewer agents use the running site in a real browser and write ranked findings to `docs/reviews/round-N-*.md`; (2) triage; (3) builder agents implement with tests; (4) orchestrator verifies (all suites + browser walkthrough), updates CHANGELOG/ROADMAP/the shared doc, commits.
