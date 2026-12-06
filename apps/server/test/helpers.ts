import WebSocket from 'ws';
import type { DeckList } from '@commandery/shared';
import { createServer, type ServerHandle } from '../src/server.js';
import { silentLogger } from '../src/util.js';
import type { Config } from '../src/config.js';
// The mock's scripted answer function doubles as the test "player".
import { mockRespond } from '../../../packages/engine/src/mock.js';

export type Msg = Record<string, any> & { t: string };

export async function startServer(over: Partial<Config> = {}): Promise<ServerHandle> {
  return createServer(
    {
      port: 0, host: '127.0.0.1', dbPath: ':memory:', dataDir: '/nonexistent-commandery-test-data', engine: 'mock', dev: true,
      botMinMs: 0, botMaxMs: 0, heartbeatMs: 60_000, ratedMinTurnsEach: 0, // 0: instant-concede tests still rate; round3 tests set it explicitly
      // per-IP budgets are for abuse tests only: every test client shares 127.0.0.1
      authPerIpPerMin: 100_000, guestsPerIpPerHour: 100_000, replayCooldownMs: 0, ...over,
    },
    silentLogger,
    { ...process.env, ENGINE: 'mock' },
  );
}

export function fixtureDeck(commander = 'Fixture Commander'): DeckList {
  return { name: 'Test', format: 'commander', commanders: [commander], cards: [{ name: 'Sol Ring', count: 1 }, { name: 'Wastes', count: 98 }] };
}

export class TestClient {
  ws!: WebSocket;
  msgs: Msg[] = [];
  private cursor = 0;
  private rid = 0;
  private listeners: (() => void)[] = [];
  token = '';
  userId = '';
  name = '';
  responses = 0;
  autoplay = false;
  autoLimit = Infinity;

  static async connect(url: string, headers: Record<string, string> = {}): Promise<TestClient> {
    const c = new TestClient();
    c.ws = new WebSocket(url, { headers });
    c.ws.on('message', (d) => {
      const m = JSON.parse(String(d)) as Msg;
      c.msgs.push(m);
      c.onMsg(m);
      c.listeners.slice().forEach((l) => l());
    });
    await new Promise<void>((res, rej) => { c.ws.once('open', () => res()); c.ws.once('error', rej); c.ws.once('unexpected-response', (_q, r) => rej(new Error(`HTTP ${r.statusCode}`))); });
    return c;
  }

  static async login(srv: ServerHandle, name?: string, opts: { register?: boolean } = {}): Promise<TestClient> {
    const c = await TestClient.connect(srv.wsUrl);
    const w = await c.req({ t: 'hello', name });
    c.token = w.token; c.userId = w.user.id; c.name = w.user.name;
    if (opts.register) {
      const r = await c.req({ t: 'register', name: name!, password: 'secret-pass' });
      if (r.t !== 'welcome') throw new Error(`register failed: ${JSON.stringify(r)}`);
      c.name = r.user.name;
    }
    return c;
  }

  private onMsg(m: Msg): void {
    if (!this.autoplay || m.t !== 'gameView') return;
    const p = m.view?.pending;
    if (p?.mine && this.responses < this.autoLimit) {
      this.responses++;
      this.send({ t: 'game', gameId: m.gameId, version: m.view.version, input: { type: 'respond', decisionId: p.decision.id, response: mockRespond(p.decision) } });
    }
  }

  send(m: Record<string, unknown>): void { this.ws.send(JSON.stringify(m)); }

  req(m: Record<string, unknown>, ms = 5000): Promise<Msg> {
    const rid = ++this.rid;
    this.send({ ...m, rid });
    return this.waitFor((x) => x.rid === rid, ms, true);
  }

  /** Find the next unread message matching pred (or wait for it). */
  waitFor(pred: (m: Msg) => boolean, ms = 5000, fromStart = false): Promise<Msg> {
    return new Promise((resolve, reject) => {
      const check = (): boolean => {
        for (let i = fromStart ? 0 : this.cursor; i < this.msgs.length; i++) {
          if (pred(this.msgs[i]!)) { if (!fromStart) this.cursor = i + 1; cleanup(); resolve(this.msgs[i]!); return true; }
        }
        return false;
      };
      const timer = setTimeout(() => { cleanup(); reject(new Error(`timeout waiting for message; got: ${this.msgs.slice(-6).map((x) => x.t + (x.code ? `(${x.code})` : '')).join(', ')}`)); }, ms);
      const cleanup = () => { clearTimeout(timer); this.listeners = this.listeners.filter((l) => l !== check); };
      if (!check()) this.listeners.push(check);
    });
  }

  find(pred: (m: Msg) => boolean): Msg | undefined { return this.msgs.find(pred); }
  all(pred: (m: Msg) => boolean): Msg[] { return this.msgs.filter(pred); }
  async close(): Promise<void> {
    if (this.ws.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((r) => { this.ws.once('close', () => r()); this.ws.close(); setTimeout(r, 500); });
  }
  closed(): Promise<number> {
    return new Promise((r) => { if (this.ws.readyState === WebSocket.CLOSED) r(0); else this.ws.once('close', (code) => r(code)); });
  }
}

/** Create a table with `host`, have `others` join, everyone ready; returns table id. */
export async function seatTable(host: TestClient, others: TestClient[], opts: { rated?: boolean; maxPlayers?: number } = {}): Promise<string> {
  const created = await host.req({ t: 'createTable', format: 'commander', maxPlayers: opts.maxPlayers ?? others.length + 1, bracket: null, rated: opts.rated ?? true, deck: fixtureDeck() });
  if (created.t !== 'table') throw new Error(`createTable failed: ${JSON.stringify(created)}`);
  const id = created.table.id as string;
  for (const o of others) {
    const j = await o.req({ t: 'joinTable', tableId: id, deck: fixtureDeck('Fixture Commander Two') });
    if (j.t !== 'table') throw new Error(`join failed: ${JSON.stringify(j)}`);
  }
  for (const c of [host, ...others]) await c.req({ t: 'ready', tableId: id, ready: true });
  return id;
}
