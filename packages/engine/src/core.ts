// The runtime object `G` shared by every rules module. Holds the state, the card database and small helpers.
import { changedFace } from './textChange.js';
import type { CardFace, CardDef, LogEntry, PlayerId, ObjectId, LogRef } from '@commandery/shared';
import type { CardDatabase, GameConfig } from './api.js';
import type { GameState, GameObject, PlayerState, LKI } from './state.js';
import type { Chars } from './characteristics.js';
import { rngInt, rngShuffle, rngCoin } from './rng.js';
import { scrubLogText } from './sanitize.js';

import { noteCreatureTypes } from './creatureTypes.js';
export class G {
  /** Controller of the spell/ability resolving right now (transient, not game state). */
  resolvingCtrl: string | undefined = undefined;
  /** Source object of the spell/ability resolving right now (transient). */
  resolvingSource: string | undefined = undefined;
  /** The ability resolving right now is a cycling ability (Unpredictable Cyclone replaces only its draw). */
  resolvingCycling = false;
  /** The keyword whose triggered ability is resolving ("Modular"), read by replacements that care about the cause (Zabaz). */
  resolvingKeyword?: string;
  /** What the spell or ability resolving right now targets (distinct ids). */
  resolvingTargets: string[] = [];
  s!: GameState;
  readonly db: CardDatabase;
  readonly cfg: GameConfig;
  /** characteristics cache, valid for `cacheVer` */
  charCache = new Map<ObjectId, Chars>();
  cacheVer = -1;
  effectCache: unknown = null;
  /** While set, battlefield-leaving ChangesZone events are collected here and emitted together (with each other's last-known info) when the batch ends: creatures that die at the same time all see each other die (Wrath of God + Blood Artist). */
  simul: { events: import('./state.js').GameEvent[]; lkis: import('./state.js').LKI[] } | null = null;
  /** Objects whose characteristics are being computed (re-entrancy guard + partial results) */
  computing = new Map<ObjectId, Chars>();
  /** Results computed while another object's characteristics were being computed: reused until the outermost computation ends (keeps self-referential statics such as "+1/+1 for each other legendary creature" polynomial instead of factorial). */
  nestedChars = new Map<ObjectId, Chars>();
  /** During a manualResolve decision: objects/players the resolving ability affects (manual-op permissions). */
  /** Lifelink gains during the current combat damage step (flushed into one log line by combatDamage); not part of game state. */
  lifelinkBuf: { src: string; player: string; amt: number }[] | null = null;
  /**
   * Audit trail (not game state): abilities that resolved with zero state change and zero log lines. Each one is either a legitimate
   * "nothing to do" (no legal object, condition false) or an unautomated ability that silently did nothing; the soak reports them by card.
   */
  manualReasons: { source: string; api: string; why: string }[] = [];
  noops: { source: string; api: string; text: string; turn: number }[] = [];
  /** Read-only observer around the resolution of each stack item (the nightly test games compare the table before and after). Unset in real games. */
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

  /** Mark state as mutated: invalidates caches and bumps the public version. */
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
  /** Face of an object, with text-changing effects applied (textChange.ts). */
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
  /** Players in turn order starting from `from`, alive only. */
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
  /** All objects in a zone (battlefield: all controllers; stack: spell objects). */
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
      // 702.26b: a phased-out permanent is treated as though it doesn't exist
      if (o && !(o.phasedOut && zone === 'battlefield')) out.push(o);
    }
    return out;
  }
  battlefieldOf(player: PlayerId): GameObject[] {
    return this.inZone('battlefield').filter((o) => o.controller === player);
  }

  // ------------------------------------------------------------- log ----
  /** Append a log entry. `text` may contain [[oN]] / [[p:id]] refs; refs are snapshotted. */
  log(text0: string, opts: { kind?: LogEntry['kind']; player?: PlayerId; visibleTo?: PlayerId[]; choice?: LogEntry['choice']; by?: string; extraFrom?: string } = {}): void {
    const s = this.s;
    const text = scrubLogText(text0);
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
          ? { name: ob.zone === 'battlefield' || ob.zone === 'stack' ? 'Face-down creature' : 'Face-down card' } // never leak a face-down identity through the public log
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
  pn(p: PlayerId): string {
    return this.player(p).name;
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

/** Replace the whole game state with a snapshot (casting rollback) while keeping counters monotonic. */
export function restoreSnapshot(g: G, snap: GameState): void {
  const cur = g.s;
  snap.nextDecision = Math.max(snap.nextDecision, cur.nextDecision);
  snap.nextSeq = Math.max(snap.nextSeq, cur.nextSeq);
  snap.ver = cur.ver + 1;
  snap.version = cur.version + 1;
  // Restore in place: running turn/priority/combat generators hold `const s = g.s`, so swapping the object left them on a
  // stale copy (a rolled-back cast mid-turn made the turn loop see no combat and skip blockers and combat damage).
  const rec = cur as unknown as Record<string, unknown>;
  for (const k of Object.keys(rec)) if (!(k in snap)) delete rec[k];
  Object.assign(cur, snap);
  g.charCache.clear();
  g.effectCache = null;
  g.cacheVer = -1;
}
