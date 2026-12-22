# Scenario kit

Multi-card interactions played through the public decision API, with a readable transcript of every prompt.
These are exploratory checks, not part of `vitest` (CI does not run them): many fail today because they record known bugs,
and a few failing expectations are test mistakes (listed below). When a bug is fixed, move its scenario into a `*.test.ts`.

Run from `packages/engine`: `npx tsx test/scenarios/r7.ts [name regex] [-v]`. Failures print the transcript; `KNOWN GAPS` lists
cards already marked partial or manual.

Known mistakes in the expectations, not engine bugs: Maelstrom Wanderer (library order), Hellspark Elemental (3 damage is right),
Atraxa + Jace and the r3 Saga test (the bot declined to proliferate), Valgavoth (never gets to respond), Gonti (cast label),
Kathril's count, Omo's creature target (r8), Kiora's Dismissal, Winter Orb and Lorthos (r10), and in r8 Rain of Riches,
Bigger on the Inside, Abaddon and Molecule Man (their conditions are not met in the setup).
