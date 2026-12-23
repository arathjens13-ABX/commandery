// ALL engine access goes through this file. The rest of the server only sees `EngineAdapter`.
//
// Selection: env ENGINE=mock forces the mock; otherwise the real engine (@commandery/engine) is tried
// (dev under tsx: packages/engine/src/index.ts, prod: the package's dist) and we fall back to the mock
// (packages/engine/src/mock.ts) if it can't be loaded. The chosen engine is logged.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { BotLevel, CardDef, DeckList, DecisionResponse, FormatId, PlayerId, DeckValidation, ClientCard } from '@commandery/shared';
import type { CardDatabase, Game, GameConfig, RecordedInput, InputResult } from './types.js';
import { REPO_ROOT, type Config } from '../config.js';
import type { CardStore } from '../cards/store.js';
import { errMsg, type Logger } from '../util.js';

export interface EngineAdapter {
  readonly name: 'real' | 'mock';
  readonly version: string;
  readonly cards: CardDatabase;
  createGame(config: GameConfig): Game;
  botRespond(game: Game, player: PlayerId, level?: BotLevel): DecisionResponse;
  /** Real engine only (or the mock's own deterministic replay). May be absent. */
  replayGame?(config: GameConfig, inputs: RecordedInput[]): Game;
  validateDeck(deck: DeckList): DeckValidation;
  /** Resolve a validated deck into engine card definitions. Throws on unknown cards. */
  resolveDeck(deck: DeckList): { commanders: CardDef[]; library: CardDef[] };
}

type EngineModule = {
  createGame: (c: GameConfig) => Game;
  botRespond: (g: Game, p: PlayerId, level?: BotLevel) => DecisionResponse;
  replayGame?: (c: GameConfig, i: RecordedInput[]) => Game;
  loadCardDatabase: (dir: string) => Promise<CardDatabase>;
  ENGINE_VERSION?: string;
};
type MockModule = {
  createMockGame: (c: { gameId: string; format: FormatId; seats: { id: PlayerId; name: string; commanderName?: string }[] }) => Game;
  mockRespond: (d: NonNullable<ReturnType<Game['pending']>>['decision']) => DecisionResponse;
};

const isTsRuntime = import.meta.url.endsWith('.ts');

async function tryImport(spec: string, log: Logger): Promise<unknown | null> {
  try {
    return await import(/* @vite-ignore */ spec);
  } catch (e) {
    log.info(`engine candidate ${spec} not loadable: ${errMsg(e).split('\n')[0]}`);
    return null;
  }
}

async function importReal(log: Logger): Promise<EngineModule | null> {
  const cands: string[] = [];
  const src = path.join(REPO_ROOT, 'packages/engine/src/index.ts');
  const dist = path.join(REPO_ROOT, 'packages/engine/dist/index.js');
  if (isTsRuntime && fs.existsSync(src)) cands.push(pathToFileURL(src).href);
  cands.push('@commandery/engine');
  if (fs.existsSync(dist)) cands.push(pathToFileURL(dist).href);
  for (const c of cands) {
    const m = (await tryImport(c, log)) as Partial<EngineModule> | null;
    if (m && typeof m.createGame === 'function' && typeof m.botRespond === 'function' && typeof m.loadCardDatabase === 'function') {
      log.info(`real engine module found via ${c}`);
      return m as EngineModule;
    }
  }
  return null;
}

async function importMock(): Promise<MockModule> {
  const cands = [path.join(REPO_ROOT, 'packages/engine/dist/mock.js'), path.join(REPO_ROOT, 'packages/engine/src/mock.ts')];
  const errors: string[] = [];
  for (const c of cands) {
    if (!fs.existsSync(c)) continue;
    try {
      const m = (await import(/* @vite-ignore */ pathToFileURL(c).href)) as Partial<MockModule>;
      if (typeof m.createMockGame === 'function' && typeof m.mockRespond === 'function') return m as MockModule;
    } catch (e) {
      errors.push(`${c}: ${errMsg(e)}`);
    }
  }
  throw new Error(`Cannot load the mock engine (${errors.join('; ') || 'files not found'})`);
}

/** Apply one recorded input through the public Game API (used for replay stepping). */
export function applyRecorded(game: Game, inp: RecordedInput): InputResult {
  switch (inp.type) {
    case 'respond': return game.respond(inp.player, inp.decisionId, inp.response);
    case 'manual': return game.manual(inp.player, inp.op);
    case 'setStops': return game.setStops(inp.player, inp.stops);
    case 'concede': return game.concede(inp.player);
    case 'timeout': return game.timeoutDefault();
  }
}

export async function loadEngine(cfg: Config, store: CardStore, log: Logger): Promise<EngineAdapter> {
  const validateDeck = (d: DeckList) => store.validate(d);
  const byIdFromClient = (): CardDatabase => ({
    byId: new Map(store.cards.map((c) => [c.id, c as unknown as CardDef])),
    byName: new Map(store.cards.map((c) => [c.name.toLowerCase(), c as unknown as CardDef])),
    tokens: new Map(),
  });
  const makeResolver = (db: CardDatabase) => (deck: DeckList) => {
    const get = (name: string): CardDef => {
      const c: ClientCard | undefined = store.lookup(name);
      const def = (c && db.byId.get(c.id)) ?? db.byName.get(name.toLowerCase());
      if (!def) throw new Error(`Card not in engine database: ${name}`);
      return def;
    };
    const commanders = deck.commanders.map(get);
    const library: CardDef[] = [];
    for (const e of deck.cards) {
      const def = get(e.name);
      for (let i = 0; i < e.count; i++) library.push(def);
    }
    return { commanders, library };
  };

  if (cfg.engine !== 'mock') {
    const mod = await importReal(log);
    if (mod) {
      try {
        const db = await mod.loadCardDatabase(store.fixture ? '/nonexistent-fixture' : store.dir);
        log.info('ENGINE: real (@commandery/engine)');
        return {
          name: 'real', version: mod.ENGINE_VERSION ?? 'real', cards: db,
          createGame: (c) => mod.createGame(c),
          botRespond: (g, p, level) => mod.botRespond(g, p, level),
          replayGame: mod.replayGame ? (c, i) => mod.replayGame!(c, i) : undefined,
          validateDeck, resolveDeck: makeResolver(db),
        };
      } catch (e) {
        log.warn(`real engine found but loadCardDatabase failed (${errMsg(e)}); falling back to the mock engine`);
      }
    } else {
      log.warn('real engine (@commandery/engine) not available; falling back to the mock engine');
    }
  }
  const mock = await importMock();
  log.info('ENGINE: mock (packages/engine/src/mock.ts) -- games are scripted, not real Magic');
  const db = byIdFromClient();
  const toMock = (c: GameConfig) => ({
    gameId: c.gameId, format: c.format,
    seats: c.seats.map((s) => ({ id: s.id, name: s.name, commanderName: s.commanders[0]?.name })),
  });
  const createGame = (c: GameConfig) => mock.createMockGame(toMock(c));
  return {
    name: 'mock', version: 'mock-0', cards: db,
    createGame,
    botRespond: (g, p) => {
      const pend = g.pending();
      if (!pend || pend.player !== p) throw new Error('bot has nothing pending');
      return mock.mockRespond(pend.decision);
    },
    replayGame: (c, inputs) => {
      const g = createGame(c);
      for (const i of inputs) {
        const r = applyRecorded(g, i);
        if (!r.ok) throw new Error(`replay input rejected: ${r.error}`);
      }
      return g;
    },
    validateDeck, resolveDeck: makeResolver(db),
  };
}
