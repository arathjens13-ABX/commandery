// Cockatrice-style manual table tools (PLAN §4.7) with the permission rules documented above ManualOp in shared/game.ts.
import type { PlayerId, ObjectId, ManualOp, Decision, ZoneName } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import type { Gen } from './util.js';
import { moveObject, drawCards, millCards, shuffleLibrary, addCounters, removeCounters, newObject, createToken } from './ops.js';
import { counterKey } from './values.js';
import { MANA_SYMBOLS } from './mana.js';
import { chars } from './characteristics.js';
import { emit } from './events.js';
import { canSee } from './view.js';
import { addEffect } from './effectsUtil.js';

interface PendLike {
  player: PlayerId;
  decision: Decision;
}

export type PermResult = { ok: true; consent: PlayerId[] } | { ok: false; error: string };

const esc = (t: string) => t.replace(/\[\[/g, '[​[');

function ownerOfScope(g: G, o: GameObject): PlayerId {
  return o.zone === 'battlefield' || o.zone === 'stack' ? o.controller : o.owner;
}

/** Players (other than the actor) whose objects / life this op touches, and the objects/players touched. */
function affectedBy(g: G, actor: PlayerId, op: ManualOp): { players: Set<PlayerId>; objects: Set<ObjectId>; error?: string } {
  const players = new Set<PlayerId>();
  const objects = new Set<ObjectId>();
  const needObj = (id: ObjectId): GameObject | undefined => {
    const o = g.obj(id);
    return o;
  };
  const touchObj = (o: GameObject) => {
    objects.add(o.id);
    const sc = ownerOfScope(g, o);
    if (sc !== actor) players.add(sc);
    if (o.owner !== actor && o.zone !== 'battlefield') players.add(o.owner);
  };
  switch (op.op) {
    case 'move': {
      const o = needObj(op.card);
      if (!o) return { players, objects, error: 'no such card' };
      touchObj(o);
      if (o.owner !== actor && op.to !== 'battlefield') players.add(o.owner);
      break;
    }
    case 'tap': case 'transform': case 'turnFaceUp': case 'attach': case 'keyword': {
      const o = needObj(op.card);
      if (!o) return { players, objects, error: 'no such card' };
      touchObj(o);
      if (op.op === 'attach' && op.to) { const t = needObj(op.to); if (t) touchObj(t); }
      break;
    }
    case 'gainControl': {
      const o = needObj(op.card);
      if (!o) return { players, objects, error: 'no such card' };
      touchObj(o);
      if (op.controller !== actor) players.add(op.controller);
      break;
    }
    case 'counter': {
      if (op.target.kind === 'object') { const o = needObj(op.target.id); if (!o) return { players, objects, error: 'no such card' }; touchObj(o); }
      else { if (op.target.id !== actor) players.add(op.target.id); }
      break;
    }
    case 'life': case 'commanderDamage':
      if (op.player !== actor) players.add(op.player);
      break;
    case 'createCopyToken': {
      const o = needObj(op.of);
      if (!o) return { players, objects, error: 'no such card' };
      touchObj(o); // copying reads the card: another player's hand/library/face-down card must go through their scope (rated: refused)
      break;
    }
    case 'reveal': {
      for (const id of op.cards) { const o = needObj(id); if (!o) return { players, objects, error: 'no such card' }; if (o.owner !== actor) players.add(o.owner); objects.add(id); }
      break;
    }
    default: break;
  }
  return { players, objects };
}

const RATED_PRIORITY_OPS = new Set<ManualOp['op']>(['note', 'reveal', 'tap', 'attach', 'transform', 'turnFaceUp', 'roll', 'randomPlayer', 'revealTop']);

export function checkManualPermission(g: G, pend: PendLike, actor: PlayerId, op: ManualOp): PermResult {
  const s = g.s;
  const me = s.players.find((p) => p.id === actor);
  if (!me || me.status !== 'playing') return { ok: false, error: 'you are not in the game' };
  const k = pend.decision.kind;
  if (pend.player !== actor || (k !== 'priority' && k !== 'manualResolve')) return { ok: false, error: 'manual tools are only available while you hold priority or a manual resolution' };
  // Rated games are automation-first: at plain priority only bookkeeping-safe tools are allowed, so the table tools
  // can't be used to gain resources (life, cards, mana, tokens, searches). During a manualResolve (an effect the engine
  // can't automate) the full toolset is available, scoped as below.
  if (s.rated && k === 'priority' && !RATED_PRIORITY_OPS.has(op.op)) {
    return { ok: false, error: 'in rated games, table tools other than tap/attach/transform/reveal/note are only available while resolving an effect manually' };
  }
  const a = affectedBy(g, actor, op);
  if (a.error) return { ok: false, error: a.error };
  const others = [...a.players].filter((p) => p !== actor && s.players.find((x) => x.id === p)?.status === 'playing');
  if (others.length === 0) return { ok: true, consent: [] };
  // during a manualResolve the ability's affected objects/players may be touched freely
  if (k === 'manualResolve' && g.manualAffected) {
    const aff = g.manualAffected;
    const okObjs = [...a.objects].every((id) => aff.objects.includes(id) || g.obj(id)?.owner === actor && g.obj(id)?.controller === actor);
    const okPlayers = others.every((p) => aff.players.includes(p) || [...a.objects].some((id) => aff.objects.includes(id) && (g.obj(id)?.controller === p || g.obj(id)?.owner === p)));
    if (okObjs && okPlayers) return { ok: true, consent: [] };
  }
  if (s.rated) return { ok: false, error: 'you may not touch other players’ cards or life in a rated game' };
  return { ok: true, consent: others };
}

/** Describe an op for the consent prompt shown to `viewer`: card names only for cards that player can see. */
function describeOp(g: G, op: ManualOp, viewer: PlayerId): string {
  const nm = (id: ObjectId) => { const o = g.obj(id); return o && canSee(g, viewer, o) ? g.nameOf(o) : 'a card'; };
  switch (op.op) {
    case 'move': return `move ${nm(op.card)} to ${op.to}`;
    case 'tap': return `${op.tapped ? 'tap' : 'untap'} ${nm(op.card)}`;
    case 'counter': return `${op.delta >= 0 ? 'add' : 'remove'} ${Math.abs(op.delta)} ${op.counter} counter(s)`;
    case 'life': return `change a player's life by ${op.delta}`;
    case 'commanderDamage': return `change commander damage by ${op.delta}`;
    case 'gainControl': return `give control of ${nm(op.card)} to ${g.pn(op.controller)}`;
    case 'keyword': return `${op.remove ? 'remove' : 'give'} ${op.keyword} ${op.remove ? 'from' : 'to'} ${nm(op.card)} ${op.until === 'eot' ? 'until end of turn' : 'while it stays on the battlefield'}`;
    default: return op.op;
  }
}

export function* execManual(g: G, actor: PlayerId, op: ManualOp, consent: PlayerId[]): Gen<void> {
  for (const c of consent) {
    const resp = yield {
      kind: 'chooseOption', purpose: 'manualRequest', player: c, prompt: `${g.pn(actor)} wants to ${describeOp(g, op, c)}. Allow?`,
      options: [{ id: 'yes', label: 'Allow' }, { id: 'no', label: 'Deny' }], min: 1, max: 1, cancellable: false,
    };
    if (!(resp.kind === 'options' && resp.ids[0] === 'yes')) {
      g.log(`${g.pn(c)} denied ${g.pn(actor)}'s manual request.`, { kind: 'manual', player: actor });
      return;
    }
  }
  yield* applyManual(g, actor, op);
  g.touch();
}

function* applyManual(g: G, actor: PlayerId, op: ManualOp): Gen<void> {
  const s = g.s;
  const me = g.pn(actor);
  const log = (t: string, vis?: PlayerId[]) => g.log(t, { kind: 'manual', player: actor, visibleTo: vis });
  switch (op.op) {
    case 'move': {
      const o = g.obj(op.card);
      if (!o) return;
      if (op.to === 'stack') { log(`${me} cannot move cards to the stack manually.`); return; }
      const from = o.zone;
      const hiddenFrom = from === 'hand' || from === 'library';
      const hiddenTo = op.to === 'hand' || op.to === 'library';
      // hidden -> hidden, or hidden -> face-down on the table: the identity stays private to the actor
      const secret = hiddenFrom && (hiddenTo || (!!op.faceDown && (op.to === 'battlefield' || op.to === 'exile')));
      const pubName = secret ? 'a card' : g.r(o);
      const moved = yield* moveObject(g, o.id, op.to, { position: op.position, faceDown: op.faceDown, tapped: op.tapped, controller: op.to === 'battlefield' ? actor : undefined, raw: true, cause: 'manual' });
      if (!moved && !o.isToken) return;
      const to = op.to === 'library' ? `library (${op.position ?? 'top'})` : op.to;
      if (secret && moved) {
        log(`${me} moves a card from ${from} to ${to}.`);
        log(`${me} moves ${g.r(moved)} from ${from} to ${to}.`, [actor]);
      } else log(`${me} moves ${pubName} from ${from} to ${to}.`);
      break;
    }
    case 'keyword': {
      const o = g.obj(op.card);
      if (!o || o.zone !== 'battlefield') return;
      const kw = op.keyword.replace(/[\[\]\n]/g, '').trim().slice(0, 40);
      if (!kw) return;
      addEffect(g, {
        controller: actor, source: op.until === 'permanent' ? o.id : undefined, objs: [o.id],
        duration: op.until === 'permanent' ? 'untilLeaves' : 'eot',
        mods: op.remove ? { removeKeywords: [kw] } : { addKeywords: [kw] },
      });
      log(`${me} ${op.remove ? 'removes' : 'gives'} ${esc(kw)} ${op.remove ? 'from' : 'to'} ${g.r(o)} ${op.until === 'eot' ? 'until end of turn' : 'while it stays on the battlefield'}.`);
      break;
    }
    case 'tap': {
      const o = g.obj(op.card);
      if (!o) return;
      o.tapped = op.tapped;
      g.touch();
      log(`${me} ${op.tapped ? 'taps' : 'untaps'} ${g.r(o)}.`);
      break;
    }
    case 'counter': {
      const key = counterKey(op.counter);
      if (op.delta >= 0) addCounters(g, op.target, key, op.delta);
      else removeCounters(g, op.target, key, -op.delta);
      const who = op.target.kind === 'player' ? g.pn(op.target.id) : g.r(op.target.id);
      log(`${me} ${op.delta >= 0 ? 'adds' : 'removes'} ${Math.abs(op.delta)} ${op.counter} counter(s) ${op.delta >= 0 ? 'to' : 'from'} ${who}.`);
      break;
    }
    case 'life': {
      const p = g.player(op.player);
      p.life += op.delta;
      if (op.delta < 0) p.lifeLost += -op.delta; else p.lifeGained += op.delta;
      g.touch();
      log(`${me} changes ${g.pn(op.player)}'s life by ${op.delta >= 0 ? '+' : ''}${op.delta} (now ${p.life}).`);
      break;
    }
    case 'commanderDamage': {
      const p = g.player(op.player);
      p.cmdrDamage[op.commanderKey] = Math.max(0, (p.cmdrDamage[op.commanderKey] ?? 0) + op.delta);
      g.touch();
      log(`${me} changes commander damage on ${g.pn(op.player)} by ${op.delta >= 0 ? '+' : ''}${op.delta}.`);
      break;
    }
    case 'createToken': {
      const td = g.db.tokens.get(op.tokenScript);
      if (!td) { log(`${me} tried to create unknown token ${esc(op.tokenScript)}.`); return; }
      const n = Math.max(1, Math.min(op.count, 50));
      for (let i = 0; i < n; i++) yield* createToken(g, td.face, td.id, actor, { tapped: op.tapped });
      log(`${me} creates ${n} ${td.face.name}${n > 1 ? 's' : ''}.`);
      break;
    }
    case 'createCopyToken': {
      const src = g.obj(op.of);
      if (!src) return;
      const n = Math.max(1, Math.min(op.count, 50));
      for (let i = 0; i < n; i++) yield* createToken(g, structuredClone(g.face(src)), 'copy', actor, { like: src });
      log(`${me} creates ${n} cop${n > 1 ? 'ies' : 'y'} of ${g.r(src)}.`);
      break;
    }
    case 'draw': {
      const n = Math.max(1, Math.min(op.count, 100));
      const got = yield* drawCards(g, actor, n);
      log(`${me} draws ${n} card${n > 1 ? 's' : ''}.`);
      if (got.length) log(`${me} draws ${got.map((o) => g.r(o)).join(', ')}.`, [actor]);
      break;
    }
    case 'mill': {
      const n = Math.max(1, Math.min(op.count, 100));
      const got = yield* millCards(g, actor, n);
      log(`${me} mills ${got.length} card${got.length === 1 ? '' : 's'}${got.length ? ': ' + got.map((o) => g.r(o)).join(', ') : ''}.`);
      break;
    }
    case 'shuffle': shuffleLibrary(g, actor); log(`${me} shuffles their library.`); break;
    case 'reveal': {
      s.revealed.push({ id: ++s.nextReveal, cards: [...op.cards], by: actor, to: op.to, reason: 'manual reveal' });
      g.touch();
      log(`${me} reveals ${op.cards.map((id) => g.r(id)).join(', ')}${op.to === 'all' ? '' : ' to ' + op.to.map((p) => g.pn(p)).join(', ')}.`, op.to === 'all' ? undefined : [actor, ...op.to]);
      break;
    }
    case 'lookAtTop': {
      const lib = s.lists[actor].library;
      const n = Math.max(1, Math.min(op.count, lib.length));
      if (lib.length === 0) { log(`${me}'s library is empty.`); return; }
      const top = lib.slice(-n).reverse(); // top first
      log(`${me} looks at the top ${n} card${n > 1 ? 's' : ''} of their library.`);
      log(`${me} sees ${top.map((id) => g.r(id)).join(', ')}.`, [actor]);
      const resp = yield {
        kind: 'arrange', player: actor, prompt: `Look at the top ${n} card${n > 1 ? 's' : ''}: arrange them`, cards: top,
        piles: [
          { id: 'top', label: 'Top of library', min: 0, max: n, ordered: true },
          { id: 'bottom', label: 'Bottom of library', min: 0, max: n, ordered: true },
          { id: 'graveyard', label: 'Graveyard', min: 0, max: n, ordered: false },
        ],
      };
      if (resp.kind !== 'arrange') return;
      const bottom = resp.piles['bottom'] ?? [];
      const gy = resp.piles['graveyard'] ?? [];
      const topList = resp.piles['top'] ?? [];
      for (const id of gy) yield* moveObject(g, id, 'graveyard', { raw: true, cause: 'manual' });
      for (const id of [...bottom].reverse()) { const o = g.obj(id); if (o) { const arr = s.lists[actor].library; const i = arr.indexOf(id); if (i >= 0) arr.splice(i, 1); arr.unshift(id); } }
      // top pile: first card = top
      const arr = s.lists[actor].library;
      for (const id of topList) { const i = arr.indexOf(id); if (i >= 0) arr.splice(i, 1); }
      for (const id of [...topList].reverse()) arr.push(id);
      g.touch();
      log(`${me} puts ${topList.length} on top, ${bottom.length} on the bottom and ${gy.length} into the graveyard.`);
      break;
    }
    case 'searchLibrary': {
      const lib = [...s.lists[actor].library];
      log(`${me} searches their library.`);
      const resp = yield { kind: 'chooseCards', purpose: 'other', player: actor, prompt: 'Search your library: choose cards to put into your hand', from: lib, min: 0, max: lib.length, cancellable: false };
      const chosen = resp.kind === 'cards' ? resp.cards : [];
      for (const id of chosen) yield* moveObject(g, id, 'hand', { raw: true, cause: 'manual' });
      shuffleLibrary(g, actor);
      log(`${me} puts ${chosen.length} card${chosen.length === 1 ? '' : 's'} into their hand and shuffles.`);
      if (chosen.length) log(`${me} found ${chosen.map((id) => g.r(id)).join(', ')}.`, [actor]);
      break;
    }
    case 'transform': {
      const o = g.obj(op.card);
      const d = o ? g.def(o) : undefined;
      if (!o || !d || d.faces.length < 2) return;
      o.faceIndex = (o.faceIndex + 1) % d.faces.length;
      g.touch();
      log(`${me} transforms ${g.r(o)}.`);
      break;
    }
    case 'turnFaceUp': {
      const o = g.obj(op.card);
      if (!o) return;
      o.faceDown = false;
      g.touch();
      emit(g, { type: 'TurnFaceUp', card: o.id, player: o.controller });
      log(`${me} turns ${g.r(o)} face up.`);
      break;
    }
    case 'attach': {
      const o = g.obj(op.card);
      if (!o) return;
      o.attachedTo = op.to ?? undefined;
      g.touch();
      log(`${me} ${op.to ? `attaches ${g.r(o)} to ${g.r(op.to)}` : `unattaches ${g.r(o)}`}.`);
      break;
    }
    case 'gainControl': {
      const o = g.obj(op.card);
      if (!o || g.player(op.controller).status !== 'playing') return;
      o.controller = op.controller;
      o.ctrlTs = g.ts();
      g.touch();
      log(`${me} gives control of ${g.r(o)} to ${g.pn(op.controller)}.`);
      break;
    }
    case 'addMana': {
      const p = g.player(actor);
      for (const sy of MANA_SYMBOLS) p.mana[sy] += Math.max(0, op.mana[sy] ?? 0);
      g.touch();
      log(`${me} adds mana to their pool.`);
      break;
    }
    case 'untapAll': {
      for (const o of g.battlefieldOf(actor)) o.tapped = false;
      g.touch();
      log(`${me} untaps all their permanents.`);
      break;
    }
    case 'note': log(`${me}: ${esc(op.text.slice(0, 300))}`); break;
    case 'roll': {
      const n = Math.max(2, Math.min(op.sides, 1000));
      const r = g.int(n) + 1;
      log(n === 2 ? `${me} flips a coin: ${r === 1 ? 'heads' : 'tails'}.` : `${me} rolls a d${n}: ${r}.`);
      break;
    }
    case 'randomPlayer': {
      const alive = s.players.filter((p) => p.status === 'playing');
      if (!alive.length) return;
      const p = alive[g.int(alive.length)]!;
      log(`${me} picks a random player: ${g.pn(p.id)}.`);
      break;
    }
    case 'revealTop': {
      const lib = s.lists[actor].library;
      const top = lib.at(-1);
      if (!top) { log(`${me}'s library is empty.`); return; }
      s.revealed.push({ id: ++s.nextReveal, cards: [top], by: actor, to: 'all', reason: 'top of library' });
      g.touch();
      log(`${me} reveals the top card of their library: ${g.r(top)}.`);
      break;
    }
  }
  void newObject; void chars; void ({} as ZoneName);
}
