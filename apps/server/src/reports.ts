// Card reports
import zlib from 'node:zlib';
import { createPublicKey, verify, type KeyObject } from 'node:crypto';
import { promisify } from 'node:util';
import type { BotLevel, CardReportRef, GameView, GameVariant, ReportSeen } from '@commandery/shared';
import type { GameRow, StoredSeat } from './db.js';
import type { RecordedInput } from './engine/types.js';

export const gzip = promisify(zlib.gzip);
export const gunzip = promisify(zlib.gunzip);

export interface LiveReportState {
  inputs: RecordedInput[];
  engineVersion: number;
  versionOffset: number;
  view: GameView | null;
  undone: { at: number; inputs: RecordedInput[] }[];
  abortReason?: string;
}

export interface CardReport {
  v: 1;
  at: number;
  card: CardReportRef | null;
  note: string;
  seen: ReportSeen | null;
  reporter: string | null;
  build: string;
  game: {
    id: string; format: string; seed: string; rated: boolean; startedAt: number; ended: boolean;
    engine: string; engineVersion: string; cardDbVersion: string;
    config: { randomizeFirst?: boolean; opening?: Record<string, string[]>; variant?: { kind: GameVariant; archenemy?: string } };
  };
  seats: { id: string; name: string; bot: boolean; level?: BotLevel; commanders: string[]; cards: { name: string; count: number }[] }[];
  inputs: RecordedInput[];
  live: Omit<LiveReportState, 'inputs'> | null;
}

export function scrubView(view: GameView, label: Map<string, string>): GameView {
  const real = view.players.map((p) => [p.name, label.get(p.id) ?? p.id] as const).filter(([n]) => n.length > 0).sort((a, b) => b[0].length - a[0].length);
  const text = (s: string): string => {
    let out = s;
    for (const [name, to] of real) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}_])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}_])`, 'gu'), to);
    return out;
  };
  const pending = view.pending ? (JSON.parse(JSON.stringify(view.pending), (k, v) => ((k === 'prompt' || k === 'label' || k === 'text') && typeof v === 'string' ? text(v) : v)) as GameView['pending']) : null;
  return {
    ...view,
    players: view.players.map((p) => ({ ...p, name: label.get(p.id) ?? p.id, ...(p.lossReason ? { lossReason: text(p.lossReason) } : {}) })),
    log: view.log.filter((e) => e.kind !== 'chat').map((e) => ({ ...e, text: text(e.text) })),
    pending,
    ...(view.result ? { result: { ...view.result, reason: text(view.result.reason) } } : {}),
  };
}

export function buildReport(o: { row: GameRow; live: LiveReportState | null; reporter: string | null; card: CardReportRef | null; note: string; seen: CardReport['seen']; build: string }): CardReport {
  const { row, live } = o;
  const stored = JSON.parse(row.seats) as StoredSeat[];
  const label = new Map(stored.map((s, i) => [s.id, `Player ${i + 1}`]));
  return {
    v: 1, at: Date.now(), card: o.card, note: o.note, seen: o.seen, reporter: o.reporter, build: o.build,
    game: {
      id: row.id, format: row.format, seed: row.seed, rated: !!row.rated, startedAt: row.started_at, ended: row.ended_at !== null,
      engine: row.engine, engineVersion: row.engine_version, cardDbVersion: row.card_db_version, config: JSON.parse(row.config) as CardReport['game']['config'],
    },
    seats: stored.map((s) => ({ id: s.id, name: label.get(s.id)!, bot: s.bot, ...(s.level ? { level: s.level } : {}), commanders: s.deck.commanders, cards: s.deck.cards })),
    inputs: live ? live.inputs : (JSON.parse(row.inputs) as RecordedInput[]),
    live: live ? { engineVersion: live.engineVersion, versionOffset: live.versionOffset, view: live.view ? scrubView(live.view, label) : null, undone: live.undone, ...(live.abortReason ? { abortReason: live.abortReason } : {}) } : null,
  };
}

// ------------------------------------------------------------------- reading ----
const MAX_SKEW_MS = 5 * 60_000;

/** The bytes a reader signs */
export const signedText = (pathAndQuery: string, ts: string): string => `commandery-reports\nGET\n${pathAndQuery}\n${ts}`;

export function parseReportsKey(v: string | null): KeyObject | null {
  if (!v) return null;
  try {
    const k = createPublicKey({ key: Buffer.from(v, 'base64'), format: 'der', type: 'spki' });
    return k.asymmetricKeyType === 'ed25519' ? k : null;
  } catch { return null; }
}

export function readerAllowed(key: KeyObject, pathAndQuery: string, ts: unknown, sig: unknown, now = Date.now()): boolean {
  if (typeof ts !== 'string' || typeof sig !== 'string' || !/^\d{10,16}$/.test(ts) || Math.abs(now - Number(ts)) > MAX_SKEW_MS) return false;
  try { return verify(null, Buffer.from(signedText(pathAndQuery, ts)), key, Buffer.from(sig, 'base64')); } catch { return false; }
}
