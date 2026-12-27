// "Middle lane": the board stays where it is, and a strip over the middle bar shows each fight as attacker, arrow, blockers,
// with toughness breaking away as damage lands.
import type { CardView } from '@commandery/shared';
import { isBigFight, whyText, type Fight, type FightResult } from '../scenes';
import { bare } from '../stackGroups';
import { claims } from './claims';
import type { Director, StyleScenes } from './director';
import { FLIGHT, lift } from './fight';
import type { LaneState, LaneTile } from './LaneStrip';

const MOST_ROWS = 2;
const MOST_BLOCKERS = 3;
const pick = <F extends Fight>(fs: F[]): F[] => [...fs].sort((a, b) => Number(isBigFight(b)) - Number(isBigFight(a))).slice(0, MOST_ROWS);
const name = (o: CardView) => bare(o.name ?? 'Face-down creature');
const left = (o: CardView) => Math.max(0, (o.toughness ?? 0) - o.damage);
const RED = '#ff7a5c';
const BLUE = '#7cc0ff';
const GOLD = '#ffd257';

const row = (f: Fight, sign: string, l: Partial<LaneTile>, r: (o: CardView) => Partial<LaneTile>): LaneState['rows'][number] => ({
  key: f.attacker.id,
  sign,
  left: { card: f.attacker, name: name(f.attacker), says: `${f.attacker.power ?? 0} power`, tough: left(f.attacker), color: RED, ...l },
  right: f.blockers.slice(0, MOST_BLOCKERS).map((o) => ({ card: o, name: name(o), says: 'Blocks', tough: left(o), color: BLUE, ...r(o) })),
  more: f.blockers.length - Math.min(MOST_BLOCKERS, f.blockers.length),
});
const blocked = (f: Fight) => row(f, 'blocked by', {}, () => ({}));
const hit = (f: FightResult, end: boolean) => {
  const t = (o: CardView): Partial<LaneTile> => {
    const n = f.took[o.id] ?? 0;
    const dead = f.dead.includes(o.id);
    return { hurt: n, says: end && dead ? 'Dies' : n ? `Takes ${n}${end ? ', survives' : ''}` : 'Unhurt', state: end && dead ? 'dead' : n ? 'hit' : undefined };
  };
  return row(f, 'hits', t(f.attacker), t);
};

/** The strip stands open between blocks and damage; `open` marks that for the director. */
const open = (d: Director, s: LaneState | null) => {
  d.hands.lane(s);
  if (s) d.standing.fights.set('lane', []);
  else d.standing.fights.clear();
};
async function close(d: Director): Promise<void> { open(d, null); }

/** The board waits this long before the dead fall, so the strip has said why. */
const READ = 750;

export const lane: StyleScenes = {
  claim(b) {
    if (b.kind === 'block') for (const f of pick(b.fights)) claims.blocks.add(f.attacker.id);
    if (b.kind === 'damage') for (const f of pick(b.fights)) for (const o of [f.attacker, ...f.blockers]) {
      claims.blows.add(o.id);
      if (f.dead.includes(o.id)) claims.exits.set(o.id, READ);
    }
    if (b.kind === 'removal') for (const e of b.exits) claims.exits.set(e.id, FLIGHT);
  },
  async attack(d, b) {
    const by = new Map<string, typeof b.attacks>();
    for (const a of b.attacks) by.set(a.to, [...(by.get(a.to) ?? []), a]);
    open(d, { rows: [...by].slice(0, MOST_ROWS).map(([to, as]) => {
      const n = as.reduce((s, a) => s + Math.max(0, a.attacker.power ?? 0), 0);
      const lead = [...as].sort((x, y) => (y.attacker.power ?? 0) - (x.attacker.power ?? 0))[0]!.attacker;
      return { key: to, left: { card: lead, name: as.length > 1 ? `${name(lead)} and ${as.length - 1} more` : name(lead), says: `${n} damage coming`, color: RED }, sign: as.length > 1 ? 'attack' : 'attacks', right: [{ name: to, says: as[0]!.life === undefined ? '' : `${as[0]!.life} life`, color: as[0]!.color }] };
    }) });
    await d.show.wait(1500);
  },
  async block(d, b) {
    open(d, { rows: pick(b.fights).map(blocked) });
    await d.show.wait(900);
  },
  async damage(d, b) {
    const fights = pick(b.fights);
    if (!d.isStanding) {
      open(d, { rows: fights.map(blocked) });
      await d.show.wait(300);
    }
    open(d, { rows: fights.map((f) => hit(f, false)) });
    await d.show.wait(READ);
    open(d, { rows: fights.map((f) => hit(f, true)) });
    await d.show.wait(1300);
    await close(d);
  },
  async removal(d, b) {
    const spell: LaneTile = { card: b.card, name: bare(b.spell.name), says: b.spell.kind === 'spell' ? 'Spell' : 'Ability', color: GOLD };
    const verb = b.verb === 'Exiled' ? 'exiles' : b.verb === 'Destroyed' ? 'destroys' : b.verb === 'Killed' ? 'kills' : b.verb === 'Returned' ? 'returns' : 'removes';
    const rows = (state?: LaneTile['state']) => ({ rows: [{ key: b.spell.id, left: spell, sign: verb, right: b.victims.map((o): LaneTile => ({ card: o, name: name(o), says: state ? whyText({ verb: b.verb, by: bare(b.spell.name) }).split(' by ')[0]! : '', color: BLUE, state })) }] });
    open(d, rows());
    await d.show.wait(FLIGHT);
    open(d, rows(b.verb === 'Exiled' || b.verb === 'Returned' ? 'gone' : 'dead'));
    await d.show.wait(1400);
    await close(d);
  },
  step: (d, b) => lift(d, b.step.card?.id),
  rest: close,
  hold: 1200,
};
