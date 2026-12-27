// Pure helpers: group identical permanents into one tile and disambiguate duplicate names in lists.
import type { CardView, ObjectId } from '@commandery/shared';

export interface PermGroup {
  key: string;
  /** Members in battlefield order; ids[0] is the one a click acts on. */
  ids: ObjectId[];
}

type PermObj = Pick<CardView, 'id' | 'tapped' | 'summoningSick' | 'faceDown' | 'damage' | 'counters' | 'attachments' | 'isToken' | 'isCommander'> &
  Partial<Pick<CardView, 'name' | 'cardId' | 'tokenScript' | 'power' | 'toughness' | 'phasedOut' | 'attacking' | 'blocking' | 'blockedBy' | 'typeLine' | 'loyalty' | 'faceIndex' | 'colors' | 'chosenTypes' | 'prepared'>>;

/**
 * Group interchangeable permanents. Two permanents share a group when everything a player can see or act on is equal:
 * same card/token, tapped state, P/T, damage, counters, combat role and interaction highlight (`extra`).
 * Anything with attachments, or a commander, always stands alone.
 */
export function groupPermanents<T extends PermObj>(ids: ObjectId[], objs: Record<string, T | undefined>, extra?: (id: ObjectId) => string, attachedCount?: (o: T) => number): PermGroup[] {
  const groups: PermGroup[] = [];
  const index = new Map<string, PermGroup>();
  for (const id of ids) {
    const o = objs[id];
    if (!o) continue;
    const natt = attachedCount ? attachedCount(o) : o.attachments.length;
    let key: string;
    if (natt > 0 || o.isCommander) key = 'u:' + id;
    else {
      const counters = Object.entries(o.counters)
        .filter(([, n]) => n)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, n]) => `${k}=${n}`)
        .join(',');
      key = [
        o.name ?? (o.faceDown ? 'fd' : '?'),
        o.cardId ?? '',
        o.tokenScript ?? '',
        o.faceIndex ?? 0,
        o.tapped ? 'T' : 'u',
        o.summoningSick ? 's' : '-',
        o.phasedOut ? 'p' : '-',
        o.faceDown ? 'fd' : '-',
        `${o.power ?? ''}/${o.toughness ?? ''}`,
        o.damage || 0,
        counters,
        o.attacking ? `${o.attacking.kind}:${o.attacking.id}` : '',
        (o.blocking ?? []).join('+'),
        (o.chosenTypes ?? []).join('+'),
        o.prepared?.name ?? '',
        extra ? extra(id) : '',
      ].join('|');
    }
    const g = index.get(key);
    if (g) g.ids.push(id);
    else {
      const ng = { key, ids: [id] };
      index.set(key, ng);
      groups.push(ng);
    }
  }
  return groups;
}

/** "Goblin Token" x3 -> {a: "Goblin Token #1", b: "Goblin Token #2", c: "Goblin Token #3"}; unique names are left alone. */
export function labelDuplicates(items: { id: string; name: string }[]): Record<string, string> {
  const total: Record<string, number> = {};
  for (const it of items) total[it.name] = (total[it.name] ?? 0) + 1;
  const seen: Record<string, number> = {};
  const out: Record<string, string> = {};
  for (const it of items) {
    if ((total[it.name] ?? 0) > 1) {
      seen[it.name] = (seen[it.name] ?? 0) + 1;
      out[it.id] = `${it.name} #${seen[it.name]}`;
    } else out[it.id] = it.name;
  }
  return out;
}

/** Short state suffix for list rows: "2/2 tapped". */
export function describePerm(o: Pick<CardView, 'power' | 'toughness' | 'tapped' | 'damage' | 'summoningSick'> | undefined): string {
  if (!o) return '';
  const bits: string[] = [];
  if (o.power != null && o.toughness != null) bits.push(`${o.power}/${o.toughness}`);
  if (o.tapped) bits.push('tapped');
  if (o.damage > 0) bits.push(`${o.damage} dmg`);
  return bits.join(' ');
}

/** Compact "×N" label and tapped tally for a group. */
export function groupSummary(g: PermGroup, objs: Record<string, Pick<CardView, 'tapped'> | undefined>): { count: number; tapped: number } {
  return { count: g.ids.length, tapped: g.ids.filter((id) => objs[id]?.tapped).length };
}
