import { changedFace } from './textChange.js';
import type { CardFace, CardDef, LogEntry, PlayerId, ObjectId, LogRef } from '@commandery/shared';
import type { CardDatabase, GameConfig } from './api.js';
import type { GameState, GameObject, PlayerState, LKI, StackItem, GameEvent } from './state.js';
import type { Chars } from './characteristics.js';
import { rngInt, rngShuffle, rngCoin } from './rng.js';
import { scrubLogText } from './sanitize.js';
import { LoopWatch } from './loopWatch.js';
import { ComboWatch } from './repeat.js';

import { noteCreatureTypes } from './creatureTypes.js';
export class G {
  resolvingCtrl: string | undefined = undefined;
  resolvingSource: string | undefined = undefined;
  /** Unpredictable Cyclone */
  resolvingCycling = false;
  /** Zabaz, the Glimmerwasp */
  resolvingKeyword?: string;
  resolvingTargets: string[] = [];
  asking: import('./why.js').AskFrame[] = [];
  readonly loop = new LoopWatch();
  readonly combo = new ComboWatch();
  s!: GameState;
  readonly db: CardDatabase;
  readonly cfg: GameConfig;
  /** characteristics cache, valid for `cacheVer` */
  charCache = new Map<ObjectId, Chars>();
  cacheVer = -1;
  effectCache: unknown = null;
  /** Wrath of God, Blood Artist */
  held: import('./state.js').GameEvent[] | null = null;
  simul: { events: import('./state.js').GameEvent[]; lkis: import('./state.js').LKI[] } | null = null;
  computing = new Map<ObjectId, Chars>();
  nestedChars = new Map<ObjectId, Chars>();
  /** During a manualResolve decision */
  lifelinkBuf: { src: string; player: string; amt: number }[] | null = null;
  manualReasons: { source: string; api: string; why: string }[] = [];
  noops: { source: string; api: string; text: string; turn: number }[] = [];
  watch: { before(item: import('./state.js').StackItem): void; after(item: import('./state.js').StackItem): void } | null = null;
  manualAffected: { objects: string[]; players: string[] } | null = null;
  constructor(cfg: GameConfig) {
    this.cfg = cfg;
    this.db = cfg.cards;
    noteCreatureTypes(this.db);
  }

  finished(): boolean {
    return (this.s.status as string) === 'finished';
  }

  /** Mark state as mutated */
  touch(): void {
    this.s.ver++;
    this.s.version++;
  }

  obj(id: ObjectId): GameObject | undefined {
    return this.s.objects[id];
  }
  mustObj(id: ObjectId): GameObject {
    const o = this.s.objects[id];
    if (!o) throw new Error(`no such object ${id}`);
    return o;
  }
  player(id: PlayerId): PlayerState {
    const p = this.s.players.find((x) => x.id === id);
    if (!p) throw new Error(`no such player ${id}`);
    return p;
  }
  def(o: GameObject): CardDef | undefined {
    return o.cardId ? this.db.byId.get(o.cardId) : undefined;
  }
  face(o: GameObject): CardFace {
    const f = this.copiableFace(o);
    return o.textMods || o.textBox ? changedFace(this.s, o, f) : f;
  }
  /** Printed (copiable) face of an object. */
  copiableFace(o: GameObject): CardFace {
    if (o.copyFace) return o.copyFace;
    if (o.token) return o.token.face;
    const d = this.def(o);
    if (!d) throw new Error(`unknown card ${o.cardId}`);
    return d.faces[Math.min(o.faceIndex, d.faces.length - 1)];
  }

  newObjId(): ObjectId {
    return `o${++this.s.nextObj}`;
  }
  newMiscId(prefix: string): string {
    return `${prefix}${++this.s.nextMisc}`;
  }
  ts(): number {
    return ++this.s.nextTs;
  }

  // ------------------------------------------------------------- rng ----
  int(n: number): number {
    return rngInt(this.s.rng, n);
  }
  coin(): boolean {
    return rngCoin(this.s.rng);
  }
  shuffleArr<T>(a: T[]): T[] {
    return rngShuffle(this.s.rng, a);
  }

  // ------------------------------------------------------------- players ----
  alivePlayers(): PlayerState[] {
    return this.s.players.filter((p) => p.status === 'playing');
  }
  apnap(from: PlayerId = this.s.activePlayer): PlayerId[] {
    const order = this.s.seatOrder;
    const i = order.indexOf(from);
    const out: PlayerId[] = [];
    for (let k = 0; k < order.length; k++) {
      const pid = order[(i + (this.s.reversed ? order.length - k : k)) % order.length];
      if (this.player(pid).status === 'playing') out.push(pid);
    }
    return out;
  }
  opponents(p: PlayerId): PlayerId[] {
    return this.alivePlayers().filter((x) => x.id !== p).map((x) => x.id);
  }
  /** 800.4h */
  opponentsThisTurn(p: PlayerId): PlayerId[] {
    return this.s.players.filter((x) => x.id !== p).map((x) => x.id);
  }
  nextPlayer(p: PlayerId): PlayerId {
    const order = this.s.seatOrder;
    const i = order.indexOf(p);
    for (let k = 1; k <= order.length; k++) {
      const pid = order[(i + (this.s.reversed ? order.length - k : k)) % order.length];
      if (this.player(pid).status === 'playing') return pid;
    }
    return p;
  }

  // ------------------------------------------------------------- zones ----
  zoneList(player: PlayerId, zone: 'library' | 'hand' | 'graveyard' | 'exile' | 'command'): ObjectId[] {
    return this.s.lists[player][zone];
  }
  inZone(zone: GameObject['zone'], player?: PlayerId): GameObject[] {
    const s = this.s;
    let ids: ObjectId[];
    if (zone === 'battlefield') ids = s.battlefield;
    else if (zone === 'stack') ids = s.stack.filter((x) => x.kind === 'spell').map((x) => x.id);
    else if (player) ids = s.lists[player][zone];
    else ids = s.seatOrder.flatMap((p) => s.lists[p][zone]);
    const out: GameObject[] = [];
    for (const id of ids) {
      const o = s.objects[id];
      // CR 702.26b
      if (o && !(o.phasedOut && zone === 'battlefield')) out.push(o);
    }
    return out;
  }
  battlefieldOf(player: PlayerId): GameObject[] {
    return this.inZone('battlefield').filter((o) => o.controller === player);
  }

  // ------------------------------------------------------------- log ----
  log(text0: string, opts: { kind?: LogEntry['kind']; player?: PlayerId; visibleTo?: PlayerId[]; choice?: LogEntry['choice']; by?: string; extraFrom?: string } = {}): void {
    const s = this.s;
    const text = scrubLogText(text0);
    if (this.combo.hushed(this, text)) return;
    const refs: Record<ObjectId, LogRef> = {};
    for (const m of `${text}${opts.by ?? ''}${opts.extraFrom ?? ''}`.matchAll(/\[\[(o\d+)\]\]/g)) {
      const o = s.objects[m[1]];
      const lki = s.lki[m[1]];
      const ob = o ?? lki?.obj;
      if (ob) {
        let name = lki?.chars.name;
        try {
          name = o ? this.nameOf(o) : name;
        } catch {
          /* ignore */
        }
        refs[m[1]] = ob.faceDown && ob.zone !== 'graveyard' && ob.zone !== 'hand'
          ? { name: ob.zone === 'battlefield' || ob.zone === 'stack' ? 'Face-down creature' : 'Face-down card' }
          : { name: name ?? '?', cardId: ob.cardId ?? undefined, tokenScript: ob.token?.script, faceIndex: ob.faceIndex };
      }
    }
    const e: LogEntry = { seq: ++s.nextSeq, turn: s.turn, text, kind: opts.kind ?? 'game' };
    if (opts.player) e.player = opts.player;
    if (Object.keys(refs).length) e.refs = refs;
    if (opts.by) e.by = opts.by;
    if (opts.extraFrom) e.extraFrom = opts.extraFrom;
    if (opts.visibleTo) e.visibleTo = opts.visibleTo;
    if (opts.choice) e.choice = opts.choice;
    s.log.push(e);
    s.version++;
  }
  nameOf(o: GameObject): string {
    return this.face(o).name;
  }
  /** [[oN]] token for a log. */
  r(o: GameObject | ObjectId): string {
    return `[[${typeof o === 'string' ? o : o.id}]]`;
  }
  /** Stifle, Strionic Resonator */
  refOf(id: string): string {
    if (this.obj(id)) return this.r(id);
    const it = this.s.stack.find((i) => i.id === id);
    return it ? `${it.sourceName}'s ability` : '(gone)';
  }
  pn(p: PlayerId): string {
    return this.player(p).name;
  }

  /** Double Vision, Rings of Brighthearth */
  leftStack(item: StackItem): void {
    const s = this.s;
    const waits = (e?: GameEvent) => !!e && (e.card === item.id || e.extra?.stackId === item.id);
    if (!s.stack.some((i) => i.id !== item.id && waits(i.event)) && !s.pending.some((t) => waits(t.event))) return;
    (s.left ??= {})[item.id] = { item: structuredClone(item), obj: structuredClone(s.objects[item.id]) };
  }

  saveLki(o: GameObject, chars: LKI['chars'], from: GameObject['zone']): LKI {
    const lki: LKI = { obj: structuredClone(o), chars, from };
    const s = this.s;
    s.lki[o.id] = lki;
    s.lkiOrder.push(o.id);
    while (s.lkiOrder.length > 120) delete s.lki[s.lkiOrder.shift()!];
    return lki;
  }
}

export function restoreSnapshot(g: G, snap: GameState): void {
  const cur = g.s;
  snap.nextDecision = Math.max(snap.nextDecision, cur.nextDecision);
  snap.nextSeq = Math.max(snap.nextSeq, cur.nextSeq);
  snap.ver = cur.ver + 1;
  snap.version = cur.version + 1;
  // Restore in place
  const rec = cur as unknown as Record<string, unknown>;
  for (const k of Object.keys(rec)) if (!(k in snap)) delete rec[k];
  Object.assign(cur, snap);
  g.charCache.clear();
  g.effectCache = null;
  g.cacheVer = -1;
}
