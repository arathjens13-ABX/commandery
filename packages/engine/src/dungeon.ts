// Dungeons (309), venture into the dungeon (701.49) and the initiative (725).
// A dungeon is a token-like object in its owner's command zone; `chosen.room` is the SVar name of the room its venture marker is on.
// Entering a room puts that room's ability on the stack (a triggered ability whose source is the dungeon). When the marker is on the
// last room and that room's ability has left the stack, the dungeon is completed and removed (704.5t).
import type { PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject } from './state.js';
import type { Gen } from './util.js';
import { newObject } from './ops.js';
import { parseInlineScript } from './characteristics.js';
import { queryStatic } from './statics.js';
import { emit } from './events.js';

const NORMAL_DUNGEONS = ['lost_mine_of_phandelver', 'dungeon_of_the_mad_mage', 'tomb_of_annihilation'];

export function dungeonOf(g: G, player: PlayerId): GameObject | undefined {
  for (const id of g.s.lists[player].command) {
    const o = g.s.objects[id];
    if (o && isDungeon(o)) return o;
  }
  return undefined;
}

export function isDungeon(o: GameObject): boolean {
  return !!o.token?.face.types.cardTypes.includes('Dungeon');
}

function rooms(o: GameObject): string[] {
  const kw = o.token?.face.keywords.find((k) => k.startsWith('Dungeon:'));
  return kw ? kw.slice('Dungeon:'.length).split(',').map((x) => x.trim()) : [];
}
function roomAbility(o: GameObject, room: string) {
  const sv = o.token?.face.svars[room];
  return sv ? parseInlineScript(sv, 'DB') : null;
}
function roomName(o: GameObject, room: string): string {
  return roomAbility(o, room)?.params.RoomName ?? room;
}
function nextRooms(o: GameObject, room: string): string[] {
  const nr = roomAbility(o, room)?.params.NextRoom;
  return nr ? nr.split(',').map((x) => x.trim()).filter(Boolean) : [];
}

/** 701.49: venture into the dungeon (or into Undercity when `undercity`). */
export function* venture(g: G, player: PlayerId, undercity = false): Gen<void> {
  if (g.player(player).status !== 'playing') return;
  if (queryStatic(g, 'CantVenture', player)) { g.log(`${g.pn(player)} can't venture into the dungeon again this turn.`); return; }
  { const t = (g.s.turnInfo.tally ??= {}); t[`venture:${player}`] = 1; }
  let d = dungeonOf(g, player);
  let room: string | undefined;
  if (d && !nextRooms(d, d.chosen.room ?? '').length) {
    // marker already on the last room (its ability still pending): complete it now, then start a new one
    completeDungeon(g, d);
    d = undefined;
  }
  if (!d) {
    let script = 'undercity';
    if (!undercity) {
      const opts = NORMAL_DUNGEONS.filter((id) => g.db.tokens.has(id));
      if (!opts.length) { g.log(`${g.pn(player)} would venture into the dungeon, but no dungeon cards are loaded.`); return; }
      const resp = yield {
        kind: 'chooseOption', purpose: 'other', player, prompt: 'Choose a dungeon to venture into',
        options: opts.map((id) => ({ id, label: g.db.tokens.get(id)!.face.name })), min: 1, max: 1, cancellable: false,
      };
      script = resp.kind === 'options' && opts.includes(resp.ids[0]) ? resp.ids[0] : opts[0];
    }
    const td = g.db.tokens.get(script);
    if (!td) { g.log(`${g.pn(player)} would venture into ${script}, but it isn't loaded.`); return; }
    d = newObject(g, { owner: player, controller: player, zone: 'command', isToken: true, token: { script, face: structuredClone(td.face) } });
    g.s.lists[player].command.push(d.id);
    room = rooms(d)[0];
  } else {
    const nexts = nextRooms(d, d.chosen.room ?? '');
    if (nexts.length === 1) room = nexts[0];
    else {
      const dd = d;
      const resp = yield {
        kind: 'chooseOption', purpose: 'other', player, prompt: `${g.nameOf(d)}: choose the next room`, sourceId: d.id,
        options: nexts.map((id) => ({ id, label: `${roomName(dd, id)}: ${roomAbility(dd, id)?.params.SpellDescription ?? ''}` })), min: 1, max: 1, cancellable: false,
      };
      room = resp.kind === 'options' && nexts.includes(resp.ids[0]) ? resp.ids[0] : nexts[0];
    }
  }
  if (!room) return;
  d.chosen = { ...d.chosen, room };
  const ab = roomAbility(d, room);
  g.log(`${g.pn(player)} ventures into ${g.nameOf(d)}: ${roomName(d, room)}.`);
  g.touch();
  const ev = { type: 'RoomEntered', card: d.id, player };
  emit(g, ev);
  if (ab) {
    g.s.pending.push({
      id: ++g.s.nextMisc, source: d.id, controller: player, ability: ab, trigger: { kind: 'T', api: 'RoomEntered', params: {}, raw: '' },
      svars: d.token!.face.svars, event: ev, desc: `${roomName(d, room)} — ${ab.params.SpellDescription ?? ''}`,
    });
  }
}

function completeDungeon(g: G, d: GameObject): void {
  const p = g.player(d.owner);
  p.dungeonsCompleted = [...(p.dungeonsCompleted ?? []), g.nameOf(d)];
  const l = g.s.lists[d.owner].command;
  const i = l.indexOf(d.id);
  if (i >= 0) l.splice(i, 1);
  delete g.s.objects[d.id];
  g.log(`${g.pn(d.owner)} completes ${g.nameOf(d)}.`);
  g.touch();
  emit(g, { type: 'DungeonCompleted', player: d.owner, extra: { name: g.nameOf(d) } });
}

/** 704.5t: a dungeon whose marker is on its last room, with no room ability from it pending or on the stack, is completed. */
export function dungeonSBA(g: G): boolean {
  let changed = false;
  for (const pl of g.s.players) {
    const d = dungeonOf(g, pl.id);
    if (!d || !d.chosen.room || nextRooms(d, d.chosen.room).length) continue;
    if (g.s.stack.some((it) => it.sourceId === d.id) || g.s.pending.some((t) => t.source === d.id)) continue;
    completeDungeon(g, d);
    changed = true;
  }
  return changed;
}

/** 725: take the initiative (venture into Undercity). */
export function* takeInitiative(g: G, player: PlayerId): Gen<void> {
  if (g.player(player).status !== 'playing') return;
  const had = g.s.initiative === player;
  g.s.initiative = player;
  if (!had) g.log(`${g.pn(player)} takes the initiative.`);
  g.touch();
  emit(g, { type: 'TakeInitiative', player });
  yield* venture(g, player, true);
}
