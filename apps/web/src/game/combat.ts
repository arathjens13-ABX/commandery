// Combat model: who attacks whom (including opponent vs opponent), derived from GameView.combat (falls back to object flags).
import type { GameView, ObjectId, PlayerId, TargetRef } from '@commandery/shared';

export interface AttackLine {
  attacker: ObjectId;
  attackerName: string;
  /** Controller of the attacker. */
  from: PlayerId | null;
  /** The defending player (the controller of a planeswalker / battle when that is the target). */
  to: PlayerId | null;
  target: TargetRef;
  /** "Bot 2" or "Teferi (Bot 2)". */
  targetLabel: string;
  blockedBy: ObjectId[];
}

export function buildCombatLines(view: GameView): AttackLine[] {
  const raw: { id: ObjectId; target: TargetRef; blockedBy: ObjectId[] }[] = view.combat?.attackers?.length
    ? view.combat.attackers
    : Object.values(view.objects)
        .filter((o) => o.attacking && o.zone === 'battlefield')
        .map((o) => ({ id: o.id, target: o.attacking!, blockedBy: o.blockedBy ?? [] }));
  const nameOfPlayer = (id: PlayerId) => view.players.find((p) => p.id === id)?.name ?? id;
  return raw.map((a) => {
    const o = view.objects[a.id];
    let to: PlayerId | null = null;
    let label: string;
    if (a.target.kind === 'player') {
      to = a.target.id;
      label = nameOfPlayer(a.target.id);
    } else {
      const t = view.objects[a.target.id];
      to = t?.controller ?? null;
      label = `${t?.name ?? 'permanent'}${to ? ` (${nameOfPlayer(to)})` : ''}`;
    }
    return { attacker: a.id, attackerName: o?.name ?? a.id, from: o?.controller ?? null, to, target: a.target, targetLabel: label, blockedBy: a.blockedBy };
  });
}

export interface AttackedBy {
  count: number;
  by: { pid: PlayerId; count: number }[];
}

/** For each defending player: how many creatures attack them (or their permanents) and from which seats. */
export function attackedBy(lines: AttackLine[]): Record<PlayerId, AttackedBy> {
  const out: Record<PlayerId, AttackedBy> = {};
  for (const l of lines) {
    if (!l.to) continue;
    const e = (out[l.to] ??= { count: 0, by: [] });
    e.count++;
    if (l.from) {
      const b = e.by.find((x) => x.pid === l.from);
      if (b) b.count++;
      else e.by.push({ pid: l.from, count: 1 });
    }
  }
  return out;
}

export function attackedByText(a: AttackedBy, nameOf: (id: PlayerId) => string): string {
  const who = a.by.map((b) => nameOf(b.pid)).join(', ');
  return `Attacked by ${a.count}${who ? ` (${who})` : ''}`;
}
