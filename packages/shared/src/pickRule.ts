import type { ObjectId } from './game.js';

export interface PickRule {
  text: string;
  distinct?: { what: string; key: Record<ObjectId, string> };
  share?: { what: string; keys: Record<ObjectId, string[]> };
  total?: { what: string; max: number; value: Record<ObjectId, number> };
  slots?: { labels: string[]; of: Record<ObjectId, number[]>; cover?: boolean };
}

function matchSlots(of: Record<ObjectId, number[]>, ids: ObjectId[]): number {
  const owner = new Map<number, ObjectId>();
  const place = (id: ObjectId, seen: Set<number>): boolean => {
    for (const s of of[id] ?? []) {
      if (seen.has(s)) continue;
      seen.add(s);
      const cur = owner.get(s);
      if (cur === undefined || place(cur, seen)) { owner.set(s, id); return true; }
    }
    return false;
  };
  return ids.filter((id) => place(id, new Set())).length;
}

export function pickProblem(rule: PickRule | undefined, ids: ObjectId[]): string | null {
  if (!rule) return null;
  if (rule.distinct) {
    const keys = ids.map((id) => rule.distinct!.key[id]);
    if (new Set(keys).size !== keys.length) return `same ${rule.distinct.what}`;
  }
  if (rule.share && ids.length > 1) {
    const [first, ...rest] = ids.map((id) => rule.share!.keys[id] ?? []);
    if (!first.some((k) => rest.every((r) => r.includes(k)))) return `no ${rule.share.what} in common`;
  }
  if (rule.total) {
    const sum = pickTotal(rule, ids);
    if (sum > rule.total.max) return `total ${rule.total.what} over ${rule.total.max}`;
  }
  if (rule.slots && matchSlots(rule.slots.of, ids) < ids.length) return 'one of each kind only';
  return null;
}

export function pickMissing(rule: PickRule | undefined, from: ObjectId[], ids: ObjectId[]): string | null {
  const sl = rule?.slots;
  if (!sl?.cover) return null;
  const open = sl.labels.filter((_, s) => from.some((id) => sl.of[id]?.includes(s)) && !ids.some((id) => sl.of[id]?.includes(s)));
  return open.length ? `still to choose: ${open.join(', ')}` : null;
}

export function pickTotal(rule: PickRule, ids: ObjectId[]): number {
  return ids.reduce((a, id) => a + (rule.total?.value[id] ?? 0), 0);
}

export function fitPicks(rule: PickRule | undefined, wish: ObjectId[], n: number): ObjectId[] {
  if (!rule) return wish.slice(0, n);
  const out: ObjectId[] = [];
  const open = () => pickMissing(rule, wish, out);
  for (const id of wish) {
    const cover = rule.slots?.cover;
    if (cover ? !open() : out.length >= n) break;
    if (cover && !rule.slots!.of[id]?.some((s) => !out.some((o) => rule.slots!.of[o]?.includes(s)))) continue;
    if (!pickProblem(rule, [...out, id])) out.push(id);
  }
  return out;
}

export function mostPicks(rule: PickRule, from: ObjectId[]): number {
  if (rule.distinct) return new Set(from.map((id) => rule.distinct!.key[id])).size;
  if (rule.slots) return matchSlots(rule.slots.of, from);
  return from.length;
}
