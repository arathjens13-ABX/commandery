// Card reports: filing one from a live, undone, crashed, finished and private game; who may read them; and replaying one.
import { generateKeyPairSync, sign } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ServerHandle } from '../src/server.js';
import { parseReportsKey, scrubView, signedText } from '../src/reports.js';
import { fetchReports, replayReport } from '../src/tools/reports.js';
import { TestClient, seatTable, startServer } from './helpers.js';

const keys = generateKeyPairSync('ed25519');
const pub = keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
const pem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;

let srv: ServerHandle;
beforeAll(async () => { srv = await startServer({ reportsPublicKey: pub, buildSha: 'abc123', undoTimeoutMs: 2000 }); });
afterAll(async () => { await srv.close(); });

const lastView = (c: TestClient, gameId: string) => [...c.msgs].reverse().find((m) => m.t === 'gameView' && m.gameId === gameId)!.view;
const seenOf = (v: any) => ({ version: v.version, turn: v.turn, step: v.step });
const newest = async () => (await fetchReports(srv.url, pem)).at(-1)!;

async function game(names: [string, string], opts: { rated?: boolean } = {}) {
  const [a, b] = await Promise.all(names.map((n) => TestClient.login(srv, n)));
  const tableId = await seatTable(a!, [b!], { rated: opts.rated ?? false });
  await a!.req({ t: 'startTable', tableId });
  const gameId = (await a!.waitFor((m) => m.t === 'gameStart')).gameId as string;
  await a!.waitFor((m) => m.t === 'gameView' && m.view.pending?.mine);
  return { a: a!, b: b!, gameId };
}
const keep = async (c: TestClient, gameId: string) => {
  const v = lastView(c, gameId);
  expect((await c.req({ t: 'game', gameId, version: v.version, input: { type: 'respond', decisionId: v.pending.decision.id, response: { kind: 'mulligan', keep: true } } })).t).toBe('ok');
  await new Promise((r) => setTimeout(r, 100));
};

describe('filing a card report', () => {
  it('stores the whole game, without names or chat, and the replay reproduces the table', async () => {
    const { a, b, gameId } = await game(['Zebediah', 'Quintessa']);
    await a.req({ t: 'chat', room: `game:${gameId}`, text: 'secret chatter' });
    await keep(a, gameId);
    const r = await a.req({ t: 'reportCard', gameId, card: { name: 'Sol Ring', cardId: 'sol-ring', objectId: 'o1' }, note: '  did nothing ', seen: seenOf(lastView(a, gameId)) });
    expect(r.t).toBe('cardReported');
    // nothing about the game goes back to the player
    expect(Object.keys(r).sort()).toEqual(['number', 'rid', 't']);
    const { number, report } = await newest();
    expect(number).toBe(r.number);
    expect(report).toMatchObject({ card: { name: 'Sol Ring', cardId: 'sol-ring', objectId: 'o1' }, note: 'did nothing', build: 'abc123', reporter: a.userId });
    expect(report.game.seed).toMatch(/^[0-9a-f]{32}$/);
    expect(report.seats.map((s) => s.name)).toEqual(['Player 1', 'Player 2']);
    expect(report.seats[0]!.cards).toContainEqual({ name: 'Wastes', count: 98 });
    expect(report.inputs.length).toBeGreaterThan(0);
    const raw = JSON.stringify(report);
    for (const s of ['Zebediah', 'Quintessa', 'secret chatter']) expect(raw).not.toContain(s);
    const p = replayReport(srv.adapter, report);
    expect(p).toMatchObject({ applied: report.inputs.length, total: report.inputs.length });
    expect(p.error).toBeUndefined();
    await a.close(); await b.close();
  });

  it('keeps what an undo took back', async () => {
    const { a, b, gameId } = await game(['RepUndoA', 'RepUndoB']);
    await keep(a, gameId);
    await a.req({ t: 'undo', gameId, action: 'request' });
    await b.waitFor((m) => m.t === 'undo' && m.state);
    await b.req({ t: 'undo', gameId, action: 'allow' });
    await a.waitFor((m) => m.t === 'undo' && m.outcome === 'done');
    await new Promise((r) => setTimeout(r, 100));
    await a.req({ t: 'reportCard', gameId, card: null, note: 'wrong before the undo', seen: seenOf(lastView(a, gameId)) });
    const { report } = await newest();
    expect(report.live!.versionOffset).toBeGreaterThan(0);
    expect(report.live!.undone[0]!.inputs[0]).toMatchObject({ player: a.userId, type: 'respond', response: { kind: 'mulligan', keep: true } });
    expect(replayReport(srv.adapter, report).applied).toBe(report.inputs.length);
    await a.close(); await b.close();
  });

  it('works on a game the engine crashed, and says why it stopped', async () => {
    const { a, b, gameId } = await game(['CrashA', 'CrashB']);
    srv.hub.roomById(gameId)!.abort('engine error: boom');
    await a.waitFor((m) => m.t === 'gameOver');
    expect((await a.req({ t: 'reportCard', gameId, card: null, note: 'it died', seen: null })).t).toBe('cardReported');
    expect((await newest()).report.live!.abortReason).toBe('engine error: boom');
    await a.close(); await b.close();
  });

  it('works from the stored game once the room is gone', async () => {
    const { a, b, gameId } = await game(['LateA', 'LateB']);
    await keep(a, gameId);
    srv.hub.roomById(gameId)!.abort('over');
    (srv.hub as any).rooms.delete(gameId);
    expect((await a.req({ t: 'reportCard', gameId, card: null, note: 'late', seen: null })).t).toBe('cardReported');
    const { report } = await newest();
    expect(report.live).toBeNull();
    expect(report.inputs.length).toBeGreaterThan(0);
    await a.close(); await b.close();
  });

  it('refuses outsiders of private games, unknown games and malformed reports', async () => {
    const { a, b, gameId } = await game(['PrivA', 'PrivB']);
    const x = await TestClient.login(srv, 'Outsider');
    const send = (over: Record<string, unknown>, c = a) => c.req({ t: 'reportCard', gameId, card: null, note: 'n', seen: null, ...over });
    expect((await send({}, x)).t).toBe('cardReported'); // an open game can be watched, so it can be reported
    expect((await newest()).report.reporter).toBeNull();
    srv.hub.roomById(gameId)!.isPrivate = true;
    expect((await send({}, x)).code).toBe('not_found');
    expect((await send({})).t).toBe('cardReported');
    expect((await send({ gameId: 'gnope' })).code).toBe('not_found');
    for (const bad of [{ note: 'x'.repeat(501) }, { note: 5 }, { card: { name: 7 } }, { card: { name: 'x'.repeat(201) } }, { card: 'Sol Ring' }, { seen: { version: 'a' } }, { gameId: '../x' }]) {
      expect((await send(bad)).code, JSON.stringify(bad)).toBe('invalid');
    }
    await a.close(); await b.close(); await x.close();
  });

  it('limits how many one player can file, and keeps only the newest', async () => {
    const s2 = await startServer({ reportsPublicKey: pub, reportsPerUserPerHour: 5, reportsKeep: 3 });
    const a = await TestClient.login(s2, 'Many');
    const t = await seatTable(a, [], { rated: false, maxPlayers: 2 });
    await a.req({ t: 'addBot', tableId: t });
    await a.req({ t: 'startTable', tableId: t });
    const gameId = (await a.waitFor((m) => m.t === 'gameStart')).gameId;
    const go = () => a.req({ t: 'reportCard', gameId, card: null, note: 'n', seen: null });
    for (let i = 0; i < 5; i++) expect((await go()).t).toBe('cardReported');
    expect(await go()).toMatchObject({ code: 'rate_limited' });
    expect((await fetchReports(s2.url, pem)).map((r) => r.number)).toEqual([3, 4, 5]);
    expect((await fetchReports(s2.url, pem, 4)).map((r) => r.number)).toEqual([5]);
    expect(s2.db.deleteCardReportsBefore(Date.now() + 1)).toBe(3);
    await a.close(); await s2.close();
  });
});

describe('reading card reports', () => {
  const get = (p: string, h: Record<string, string> = {}) => fetch(srv.url + p, { headers: h }).then((r) => r.status);
  const auth = (p: string, ts = String(Date.now()), key: string = pem) => ({ 'x-reports-time': ts, 'x-reports-signature': sign(null, Buffer.from(signedText(p, ts)), key).toString('base64') });
  it('needs a fresh signature, by the right key, for this very request', async () => {
    const p = '/api/reports?after=0';
    expect(await get(p, auth(p))).toBe(200);
    expect(await get(p)).toBe(403);
    expect(await get('/api/reports?after=1', auth(p))).toBe(403);
    expect(await get(p, auth(p, String(Date.now() - 6 * 60_000)))).toBe(403);
    expect(await get(p, { ...auth(p), 'x-reports-time': String(Date.now() + 1000) })).toBe(403);
    expect(await get(p, auth(p, undefined, generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }) as string))).toBe(403);
    expect(await get(p, { 'x-reports-time': 'x', 'x-reports-signature': '%' })).toBe(403);
  });
  it('pages through many', async () => {
    const before = (await fetchReports(srv.url, pem)).length;
    for (let i = 0; i < 23; i++) srv.db.insertCardReport((await import('node:zlib')).gzipSync('{}'), 2000);
    expect((await fetchReports(srv.url, pem)).length).toBe(before + 23);
  });
  it('is off without a key', async () => {
    expect(parseReportsKey(null)).toBeNull();
    expect(parseReportsKey('nonsense')).toBeNull();
    const s2 = await startServer();
    expect((await fetch(`${s2.url}/api/reports?after=0`, { headers: auth('/api/reports?after=0') })).status).toBe(404);
    await s2.close();
  });
});

it('names are only replaced as whole words, and names with symbols are handled', () => {
  const v: any = { players: [{ id: 'u1', name: 'Al' }, { id: 'u2', name: 'A.l+(x)' }], log: [{ kind: 'game', text: 'Al casts Altar; A.l+(x) waits' }, { kind: 'chat', text: 'hi' }], pending: { player: 'u1', mine: false, prompt: 'Al is choosing' }, result: { reason: 'Al is the last player standing' } };
  const s = scrubView(v, new Map([['u1', 'Player 1'], ['u2', 'Player 2']]));
  expect(s.log.map((e) => e.text)).toEqual(['Player 1 casts Altar; Player 2 waits']);
  expect((s.pending as any).prompt).toBe('Player 1 is choosing');
  expect(s.result!.reason).toBe('Player 1 is the last player standing');
});
