// Bot speed and step by step
import { afterEach, describe, expect, it } from 'vitest';
import { preconToDeck, type LogEntry } from '@commandery/shared';
import { sharedPace, worthAPause } from '../src/botPace.js';
import type { Config } from '../src/config.js';
import { createServer, type ServerHandle } from '../src/server.js';
import { silentLogger } from '../src/util.js';
import { TestClient } from './helpers.js';

const say = (text: string, kind: LogEntry['kind'] = 'game', player?: string): LogEntry => ({ seq: 1, turn: 1, text, kind, player });
const me = new Set(['me']);

describe('what is worth a pause', () => {
  it('stops for what bots do and what comes of it, not for bookkeeping', () => {
    for (const e of [say('b plays [[o1]].', 'action', 'b'), say('b casts [[o1]].', 'action', 'b'), say('b attacks me with [[o1]].', 'action', 'b'), say('Combat damage: [[o1]] deals 2 to me.'), say('[[o1]] dies.'), say('b draws 3 cards.'), say('b puts [[o1]] onto the battlefield.')]) expect(worthAPause(e, me, true), e.text).toBe(true);
    for (const e of [say('Turn 3: b'), say('[[o1]] triggers: When it enters, draw a card.'), say('[[o1]] resolves, but nothing happens (no target).'), say('[[o1]] enters the battlefield.'), say('b searches their library.'), say('b chooses Sliver.'), say('b puts a card into the hand.'), say('b keeps.'), say('b keeps after 1 mulligan.'), say('hello', 'chat'), say('Auto: x', 'private'), say('me casts [[o1]].', 'action', 'me')]) expect(worthAPause(e, me, true), e.text).toBe(false);
  });
  it("on a person's own turn, only what the bots do", () => {
    expect(worthAPause(say('[[o1]] dies.'), me, false)).toBe(false);
    expect(worthAPause(say('b casts [[o1]].', 'action', 'b'), me, false)).toBe(true);
  });
  it('several people: the slowest wins, and nobody waits for a button', () => {
    expect(sharedPace([])).toBe('normal');
    expect(sharedPace(['step'])).toBe('step');
    expect(sharedPace(['fast', 'normal'])).toBe('normal');
    expect(sharedPace(['fast', 'step'])).toBe('relaxed');
  });
});

let srv: ServerHandle;
afterEach(async () => { await (srv as ServerHandle | undefined)?.close(); });
async function begin(pace: string | undefined, over: Partial<Config> = {}, people = 1) {
  srv = await createServer(
    { port: 0, host: '127.0.0.1', dbPath: ':memory:', dev: true, botMinMs: 0, botMaxMs: 0, heartbeatMs: 60_000, authPerIpPerMin: 100_000, guestsPerIpPerHour: 100_000, wsBurst: 100000, wsPerSec: 100000, ...over },
    silentLogger, { ...process.env, ENGINE: 'auto' },
  );
  const precons = srv.store.botPrecons();
  const cs: TestClient[] = [];
  for (let i = 0; i < people; i++) {
    const c = await TestClient.connect(srv.wsUrl);
    const w = await c.req({ t: 'hello', name: `Pace${i}`, ...(pace ? { botPace: pace } : {}) });
    c.userId = w.user.id; c.token = w.token;
    cs.push(c);
  }
  const [c] = cs as [TestClient];
  const id = (await c.req({ t: 'createTable', format: 'commander', maxPlayers: people + 1, bracket: null, rated: false, deck: preconToDeck(precons[0]!, 'commander') })).table.id as string;
  for (const o of cs.slice(1)) await o.req({ t: 'joinTable', tableId: id, deck: preconToDeck(precons[1]!, 'commander') });
  await c.req({ t: 'addBot', tableId: id, preconId: precons[2]!.id });
  for (const o of cs) await o.req({ t: 'ready', tableId: id, ready: true });
  expect((await c.req({ t: 'startTable', tableId: id })).t).toBe('ok');
  const gameId = (await c.waitFor((m) => m.t === 'gameStart')).gameId as string;
  return { c, cs, gameId, room: srv.hub.roomById(gameId)! as any };
}
/** A person who only passes, so that games last */
function quiet(room: any) {
  const { player, decision: d } = room.engineGame.pending();
  if (d.kind === 'priority') return { kind: 'action', actionId: d.actions.find((a: any) => a.type === 'pass' && !a.until).id };
  if (d.kind === 'declareAttackers') return { kind: 'attackers', attacks: [] };
  return srv.adapter.botRespond(room.engineGame, player);
}
const tick = (ms = 4) => new Promise((r) => setTimeout(r, ms));
/** Answers for the person until the bots wait, or the turn is reached */
async function until(c: TestClient, room: any, stop: () => boolean, onStep?: (s: any) => Promise<void>) {
  for (let i = 0; i < 4000 && room.state === 'running'; i++) {
    if (stop()) return;
    const p = room.engineGame.pending();
    if (room.step && onStep) await onStep(room.step);
    else if (p?.player === c.userId) await c.req({ t: 'game', gameId: room.id, version: room.ver(), input: { type: 'respond', decisionId: p.decision.id, response: quiet(room) } });
    else await tick();
  }
  const p = room.engineGame.pending();
  throw new Error(`never got there: ${room.state}, turn ${room.turn}, ${p?.player === c.userId ? 'person' : 'bot'} ${p?.decision.kind}, step ${JSON.stringify(room.step)}, timer ${!!room.botTimer}, ${room.lastResult?.reason}, ${room.engineGame.log(null).slice(-6).map((e: LogEntry) => e.text).join(' | ')}`);
}
const clock = (c: TestClient) => [...c.msgs].reverse().find((m) => m.t === 'gameView' || m.t === 'clock')!.clock;

describe('step by step', () => {
  it('waits after each bot play, goes on with Next, and never stops for your own plays', async () => {
    const { c, gameId, room } = await begin('step');
    await until(c, room, () => !!room.step);
    await tick(60);
    const s = room.step, at = room.ver();
    expect(clock(c)).toMatchObject({ pace: 'step', step: { id: s.id, player: c.userId } });
    await tick(100);
    expect(room.ver()).toBe(at);
    await c.req({ t: 'botStep', gameId, id: s.id + 5, go: 'next' });
    expect(room.step).toBe(s);
    expect((await c.req({ t: 'botStep', gameId, id: s.id, go: 'later' })).code).toBe('invalid');
    const other = await TestClient.login(srv, 'Nosy');
    await other.req({ t: 'botStep', gameId, id: s.id, go: 'next' });
    expect(room.step).toBe(s);
    let steps = 0;
    await until(c, room, () => steps >= 4, async (st) => {
      steps++;
      const news = room.engineGame.log(null).filter((e: LogEntry) => e.seq > st.since && !(e.player === c.userId));
      expect(news.some((e: LogEntry) => worthAPause(e, new Set([c.userId]), true))).toBe(true);
      await c.req({ t: 'botStep', gameId, id: st.id, go: 'next' });
    });
    expect(steps).toBe(4);
  }, 60_000);

  it('shows the last play of a bot turn before your own turn, and your answer closes it', async () => {
    const { c, gameId, room } = await begin('step');
    const pass = (st: any) => c.req({ t: 'botStep', gameId, id: st.id, go: 'next' }).then(() => {});
    const mine = () => !!room.step && room.engineGame.pending()?.player === c.userId;
    await until(c, room, mine, pass);
    const s = room.step;
    expect(s.turn).toBeLessThan(room.liveTurn());
    await pass(s);
    expect(room.step).toBeNull();
    expect(room.engineGame.pending()?.player).toBe(c.userId);
    await until(c, room, () => mine() && room.step.id !== s.id, pass);
    const again = room.step.id, p = room.engineGame.pending();
    await c.req({ t: 'game', gameId, version: room.ver(), input: { type: 'respond', decisionId: p.decision.id, response: quiet(room) } });
    expect(room.step?.id).not.toBe(again);
  }, 60_000);

  it('plays out the rest of the turn when asked, and stops again on a later one', async () => {
    const { c, gameId, room } = await begin('step');
    const turns: number[] = [];
    const trail: string[] = [];
    await until(c, room, () => turns.length >= 2, async (st) => { if (st.turn === room.liveTurn()) turns.push(st.turn); trail.push(`${st.turn}/${room.liveTurn()} ${room.playOutTurn}: ${room.engineGame.log(null).filter((e: LogEntry) => e.seq > st.since).map((e: LogEntry) => `T${e.turn} ${e.text}`).join(" | ")}`); await c.req({ t: 'botStep', gameId, id: st.id, go: 'turn' }); });
    expect(new Set(turns).size, trail.join("\n")).toBe(2);
  }, 60_000);

  it('goes on when it is switched off, undone, or nobody answers', async () => {
    const { c, gameId, room } = await begin('step', { botStepMs: 300 });
    await until(c, room, () => !!room.step);
    expect((await c.req({ t: 'undo', gameId, action: 'request' })).t).toBe('ok');
    await until(c, room, () => !!room.step);
    const at = room.ver();
    expect((await c.req({ t: 'botPace', pace: 'warp' })).code).toBe('invalid');
    await c.req({ t: 'botPace', pace: 'normal' });
    expect(room.step).toBeNull();
    await until(c, room, () => room.ver() > at);
    expect(clock(c).step).toBeUndefined();
    await c.req({ t: 'botPace', pace: 'step' });
    await until(c, room, () => !!room.step);
    await tick(400);
    expect(room.step).toBeNull();
    expect(room.stepAway).toBe(true);
  }, 60_000);

  it('still waits after you reconnect', async () => {
    const { c, gameId, room } = await begin('step');
    await until(c, room, () => !!room.step);
    const s = room.step;
    await c.close();
    const again = await TestClient.connect(srv.wsUrl);
    await again.req({ t: 'hello', token: c.token, botPace: 'step' });
    expect(room.step).toBe(s);
    expect((await again.waitFor((m) => m.t === 'gameView' || m.t === 'clock')).clock.step.id).toBe(s.id);
    await again.req({ t: 'botStep', gameId, id: s.id, go: 'next' });
    expect(room.step?.id).not.toBe(s.id);
  }, 60_000);

  it('with two people the bots never wait for a button, until one of them is out', async () => {
    const { c, cs, room } = await begin('step', {}, 2);
    expect(room.pace()).toBe('relaxed');
    await cs[1]!.req({ t: 'game', gameId: room.id, version: room.ver(), input: { type: 'concede' } });
    await tick(60);
    expect(room.pace()).toBe('step');
    await until(c, room, () => !!room.step);
    expect(room.step.player).toBe(c.userId);
  }, 60_000);
});

describe('timed speeds', () => {
  it('fast is quicker than normal, and relaxed waits only after something happened', async () => {
    const { c, room } = await begin(undefined, { botMinMs: 100, botMaxMs: 100, botRelaxedMs: 700 });
    expect(room.botDelay('fast')).toBe(30);
    expect(room.botDelay('normal')).toBe(100);
    expect(room.pace()).toBe('normal');
    const log = room.game.log.bind(room.game), view = room.game.view.bind(room.game);
    let extra: LogEntry[] = [];
    room.game.log = (v: string | null) => [...log(v), ...extra];
    room.game.view = (v: string | null) => ({ ...view(v), status: 'playing' });
    room.seenLog = room.lastLog();
    expect(room.botDelay('relaxed')).toBe(100);
    extra = [{ ...say('b casts [[o1]].', 'action', 'b'), seq: 1e6 }];
    expect(room.botDelay('relaxed')).toBe(700);
    expect(room.botDelay('relaxed')).toBe(100);
    await c.close();
  }, 60_000);
});
