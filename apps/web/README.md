# @commandery/web

React 19 + Vite SPA for Commandery (lobby, deckbuilder, game table, ladder, tiers, formats, cards, settings, replay).

## Commands
- `npm run dev -w @commandery/web` - Vite on :5173. `/ws` and `/data` proxy to the server on :8080; `/data/*.json` is served straight from `data/generated` when present.
- `npm run build -w @commandery/web` - `tsc --noEmit` + `vite build` (output `dist/`).
- `npm test -w @commandery/web` - vitest (deck store, search, log, arrange/distribute/combat helpers, SSR render of every fixture).
- Dev harness: `/dev/fixtures` (optionally `?f=payMana`) renders the table for each `packages/shared/fixtures/*.json`; inputs go to the console.

## Structure
- `src/net` - reconnecting socket (`socket.ts`), zustand stores (session, lobby/chat, games keyed by id with seq-deduped logs, replays, toasts).
- `src/cards` - IndexedDB-cached card DB + search index in a Web Worker (`search.worker.ts`, pure `search.ts`), card cache store, Scryfall image resolver (`images.ts`, batched POST /cards/collection, <=5 req/s, disabled by the Text-only setting).
- `src/decks` - deck store (localStorage), pure deck ops, validation hook (shared `validateDeck`), import/export, test hand.
- `src/game` - table (`GameTable`, `PlayerBoard`, `BFCard`), `interaction.ts` (board click state machine), `DecisionPanel.tsx` (every Decision kind), manual tools, log linkify, arrange/distribute helpers.
- `src/pages` - route components. `src/components` - pips, card frames, preview, dialogs, menus. `src/dev/sampleCards.ts` - fallback cards.
