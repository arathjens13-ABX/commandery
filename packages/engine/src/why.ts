// Reason for a choice
import type { AskStage, AskWhy, Decision, ObjectId, PlayerId } from '@commandery/shared';
import type { G } from './core.js';
import type { GameObject, StackItem } from './state.js';
import type { Gen } from './util.js';
import { chars } from './characteristics.js';

export interface AskFrame {
  /** 'table': manual tools */
  stage: AskStage | 'table';
  id?: ObjectId;
  name: string;
  by?: PlayerId;
  text?: string;
  item?: StackItem;
}

export function* during<T>(g: G, frame: AskFrame, gen: Gen<T>): Gen<T> {
  g.asking.push(frame);
  try {
    return yield* gen;
  } finally {
    const i = g.asking.lastIndexOf(frame);
    if (i >= 0) g.asking.splice(i);
  }
}

const SELF_EVIDENT = new Set<Decision['kind']>(['priority', 'mulligan', 'declareAttackers', 'declareBlockers']);

const lastOf = (list: AskFrame[], ok: (f: AskFrame) => boolean): AskFrame | undefined => [...list].reverse().find(ok);
const find = (g: G, id: ObjectId | undefined): GameObject | undefined => (id ? g.obj(id) ?? g.s.lki[id]?.obj : undefined);

function nameFor(g: G, o: GameObject, viewer: PlayerId): string {
  if (o.faceDown && o.controller !== viewer) return 'a face-down card';
  try { return (o.faceDown ? g.def(o)?.faces[0]?.name : undefined) ?? g.nameOf(o); } catch { return ''; }
}

function printed(g: G, o: GameObject | undefined): string {
  if (!o || o.faceDown) return '';
  try { return chars(g, o).text; } catch { return ''; } finally { if (!g.obj(o.id)) g.charCache.delete(o.id); }
}

export function resolvingItem(g: G): StackItem | undefined {
  return lastOf(g.asking, (f) => f.stage === 'resolving')?.item;
}

export function whyAsked(g: G, d: Decision, viewer: PlayerId): { why: AskWhy; card?: GameObject } | null {
  if (SELF_EVIDENT.has(d.kind) || d.combatCost) return null;
  const top = g.asking.at(-1);
  if (top?.stage === 'table') return null;
  const src = find(g, d.sourceId);
  const srcName = src ? nameFor(g, src, viewer) : '';
  const own = top && (!src || src.id === top.id || srcName === top.name) ? top : undefined;
  const card = own ? src ?? find(g, own.id) : src;
  const name = own ? (card && card.faceDown ? nameFor(g, card, viewer) : own.name) : srcName;
  if (!name) return null;
  const why: AskWhy = { name, stage: own ? (own.stage as AskStage) : 'other' };
  const text = own?.text || printed(g, card);
  if (text) why.text = text;
  const by = own?.by ?? card?.controller;
  if (by) why.by = by;
  if (own?.item) why.kind = own.item.kind;
  const below = lastOf(g.asking.slice(0, own ? -1 : undefined), (f) => f.stage !== 'table' && f.name !== name);
  if (below) why.because = below.name;
  return { why, card };
}
