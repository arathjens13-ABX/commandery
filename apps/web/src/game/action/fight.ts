// "Cards that fight": copies of the real cards leave their places, meet around the middle bar, crash into each other and
// break apart or go home. My mix and the bigger styles build on these scenes too.
import type { CardView, ObjectId } from '@commandery/shared';
import { quake, shards, tileEl } from '../BoardMotion';
import { isBigFight, whyText, type Fight, type FightResult } from '../scenes';
import { bare } from '../stackGroups';
import { claims } from './claims';
import type { Director, StyleScenes } from './director';
import { EASE, mid, type Actor, type Pt } from './show';

const BLUE = '#7cc0ff';
const FIRE = '#ffb057';
/** More than this and the cards would be too small to read: the rest keep the board's own motion. */
const MOST_FIGHTS = () => (innerWidth < 700 ? 2 : 3);
const MOST_BLOCKERS = 4;

export const staged = <F extends Fight>(fights: F[]): F[] => [...fights].sort((a, b) => Number(isBigFight(b)) - Number(isBigFight(a))).slice(0, MOST_FIGHTS());
const cast = (f: Fight): CardView[] => [f.attacker, ...f.blockers.slice(0, MOST_BLOCKERS)];

export function claimFight(fights: Fight[], damage: boolean): void {
  for (const f of staged(fights)) {
    claims.blocks.add(f.attacker.id);
    if (!damage) continue;
    for (const o of cast(f)) {
      claims.blows.add(o.id);
      claims.exits.set(o.id, false);
    }
  }
}

export function label(a: Actor, text: string, cls = ''): void {
  a.el.querySelector('.ax-label')?.remove();
  if (!text) return;
  const l = document.createElement('span');
  l.className = `ax-label ${cls}`;
  l.textContent = text;
  a.el.appendChild(l);
}

interface Spot { attacker: Pt; blockers: Pt[]; up: number }
/** Attacker on one side of the middle bar, its blockers on the other; several fights stand next to each other. */
function spots(d: Director, fights: Fight[]): { w: number; at: Spot[] } {
  const { box, top, bottom, phone } = d.room();
  const wide = fights.map((f) => Math.max(1, Math.min(MOST_BLOCKERS, f.blockers.length)));
  const units = wide.reduce((a, b) => a + b, 0) + (fights.length - 1) * 0.5;
  const w = Math.min(phone ? 104 : 136, (box.w - 24) / units / 1.1, (Math.min(top - box.y, box.y + box.h - bottom) - 14) / 1.4 + 20);
  const h = w * 1.4;
  let x = box.x + box.w / 2 - (units * w * 1.1) / 2;
  const at = fights.map((f, i): Spot => {
    const span = wide[i]! * w * 1.1;
    // my creatures always fight from my side of the table
    const below = f.attacker.controller === d.view.you || !f.blockers.some((b) => b.controller === d.view.you);
    const ys = { up: top - h / 2 - 2, down: bottom + h / 2 + 2 };
    const cx = x + span / 2;
    const blockers = cast(f).slice(1).map((_, k): Pt => ({ x: x + w * 1.1 * (k + 0.5), y: below ? ys.up : ys.down }));
    x += span + w * 0.55;
    return { attacker: { x: cx, y: below ? ys.down : ys.up }, blockers, up: below ? -1 : 1 };
  });
  return { w, at };
}

/** The cards take their places. `fast` when the damage is already in. */
export async function enter(d: Director, fights: Fight[], fast = false): Promise<void> {
  const { w, at } = spots(d, fights);
  const { box, top, bottom } = d.room();
  const pad = d.show.add('ax-pad', { x: box.x, y: top - w * 1.8 });
  Object.assign(pad.style, { width: `${box.w}px`, height: `${bottom - top + w * 3.6}px` });
  // the middle bar says what is going on, so it stays bright
  pad.style.setProperty('--gap', `${w * 1.8}px`);
  void d.show.play(pad, [{ opacity: 0 }, { opacity: 1 }], 260);
  d.standing.extra.push(pad);
  const ms = fast ? 240 : 400;
  await Promise.all(fights.map(async (f, i) => {
    const s = at[i]!;
    const actors = cast(f).map((o) => d.card(o, w));
    for (const o of cast(f)) d.hide(o.id);
    d.standing.fights.set(f.attacker.id, actors);
    const [att, ...blk] = actors as [Actor, ...Actor[]];
    att.el.classList.add('ax-red');
    void att.to({ ...s.attacker, s: 1, rot: 0 }, ms, EASE.io);
    await d.show.wait(fast ? 60 : 200 + i * 80);
    await Promise.all(blk.map(async (b, k) => {
      await d.show.wait(k * (fast ? 40 : 150));
      b.el.classList.add('ax-blue');
      await b.to({ ...s.blockers[k]!, s: 1.12, rot: 0 }, ms - 40, EASE.io);
      label(b, 'Blocks');
      d.show.ring(b.at, BLUE, w * 1.6);
      void d.show.play(att.el, [{ translate: '0 0' }, { translate: `0 ${-s.up * 7}px` }, { translate: '0 0' }], 200);
      await b.to({ s: 1 }, 130);
    }));
    label(att, f.blockers.length > 1 ? `Blocked ×${f.blockers.length}` : 'Blocked');
  }));
}

export async function blow(d: Director, f: FightResult, big: boolean): Promise<void> {
  const actors = d.standing.fights.get(f.attacker.id);
  if (!actors) return;
  const [att, ...blk] = actors as [Actor, ...Actor[]];
  const { show } = d;
  const home = att.at;
  const front = blk.map((b) => b.at);
  const mean = d.middle(front);
  const up = Math.sign(mean.y - home.y) || -1;
  for (const a of actors) label(a, '');
  // back, then in
  await Promise.all([att.to({ y: home.y - up * 22, s: 1.08, rot: -4 }, big ? 300 : 200), ...blk.map((b) => b.to({ y: b.y + up * 8 }, big ? 300 : 200))]);
  await Promise.all([att.to({ x: mean.x, y: mean.y - up * att.h * 0.62, s: 1.12, rot: 0 }, 120, EASE.in), ...blk.map((b) => b.to({ y: b.y - up * 14 }, 120, EASE.in))]);
  const point = { x: mean.x, y: mean.y - up * att.h * 0.32 };
  show.sparks(point, FIRE, big ? 26 : 14, big ? 150 : 90);
  show.ring(point, FIRE, big ? 300 : 170, big ? 560 : 420);
  if (big && !show.over) quake(5, FIRE);
  const all = [f.attacker, ...f.blockers];
  actors.forEach((a, i) => {
    const n = f.took[all[i]!.id];
    if (!n) return;
    void show.play(a.el, [{ filter: 'brightness(2.6) saturate(.2)' }, { filter: 'none' }], 260);
    if (!show.over) show.number({ x: a.x, y: a.y - (i ? up * -8 : up * 8) }, `−${n}`, n >= 5 ? 'hit-num-huge' : '');
  });
  await Promise.all([att.to({ y: mean.y - up * att.h * 0.85, s: 1 }, 220), ...blk.map((b, k) => b.to({ y: b.y + up * 20, rot: (k - (blk.length - 1) / 2) * 7 || 3 }, 200))]);
  await show.wait(big ? 480 : 260);
}

/** The dead break and drop into the graveyard, the others go home. */
export async function after(d: Director, f: FightResult): Promise<void> {
  const actors = d.standing.fights.get(f.attacker.id);
  if (!actors) return;
  const all = [f.attacker, ...f.blockers];
  const dead = actors.filter((_, i) => f.dead.includes(all[i]!.id));
  await Promise.all(actors.map(async (a, i) => {
    const o = all[i]!;
    if (!dead.includes(a)) {
      if (dead.length) await d.show.wait(260);
      return goHome(d, a, o);
    }
    a.el.classList.add('ax-dead');
    if (!d.show.over) shards(d.layer, { x: a.x - a.w / 2, y: a.y - a.h / 2, w: a.w, h: a.h }, 9);
    void d.show.play(a.el, [{ translate: '0 0' }, { translate: '-4px 2px' }, { translate: '4px -2px' }, { translate: '0 0' }], 220);
    await d.show.wait(340 + (dead.indexOf(a)) * 90);
    const pile = o.isToken ? null : d.pile({ owner: o.owner, dest: 'graveyard' });
    if (pile) await a.to({ ...mid(pile), s: Math.max(0.12, Math.min(0.5, pile.h / a.h)), rot: -14, op: 0.2 }, 460, EASE.io);
    else await a.to({ s: 0.75, rot: -8, op: 0 }, 360, EASE.in);
    d.hide(o.id, false);
    d.remove(a.el);
  }));
  d.standing.fights.delete(f.attacker.id);
}

async function goHome(d: Director, a: Actor, o: CardView): Promise<void> {
  label(a, '');
  const el = tileEl(o.id);
  const now = d.view.objects[o.id];
  if (el && now?.zone === 'battlefield') {
    const r = el.getBoundingClientRect();
    const turned = r.width > r.height;
    await a.to({ x: r.left + r.width / 2, y: r.top + r.height / 2, s: (turned ? r.height : r.width) / a.w, rot: turned ? 90 : 0 }, 380, EASE.io);
  } else await a.to({ s: 0.7, op: 0 }, 260);
  d.hide(o.id, false);
  d.remove(a.el);
}

/** No damage came: everyone goes home. */
export async function standDown(d: Director): Promise<void> {
  const cards = [...d.standing.fights.values()].flat();
  d.standing.fights.clear();
  const ids = new Map(cards.map((a) => [a, a.el.dataset.card as ObjectId]));
  await Promise.all([clearPads(d), ...cards.map((a) => goHome(d, a, d.view.objects[ids.get(a)!] ?? ({ id: ids.get(a)! } as CardView)))]);
}
export async function clearPads(d: Director): Promise<void> {
  const pads = d.standing.extra;
  d.standing.extra = [];
  await Promise.all(pads.map(async (p) => { await d.show.play(p, [{ opacity: 1 }, { opacity: 0 }], 260); d.remove(p); }));
}

/** The spell itself flies to its target. The board then burns or drops the card as it always does; a tag says why. */
export const FLIGHT = 560;
export async function spellTakes(d: Director, b: Parameters<NonNullable<StyleScenes['removal']>>[1]): Promise<void> {
  const from = d.before.get(`stack:${b.spell.id}`) ?? d.seat(b.spell.controller);
  const w = d.room().phone ? 92 : 112;
  const to = b.victims.map((o) => d.before.get(o.id) ?? d.seat(o.controller));
  const goal = d.middle(to.map(mid));
  if (b.card && !b.card.faceDown) {
    const s = d.card({ ...b.card, tapped: false }, w, from);
    s.el.classList.add('ax-gold');
    await s.to({ x: (s.x * 2 + goal.x) / 3, y: (s.y + goal.y) / 2 - 30, s: 1.1 }, 230);
    await s.to({ ...goal, s: 0.7, rot: 8 }, FLIGHT - 230, EASE.in);
    void s.to({ s: 0.3, op: 0 }, 160).then(() => d.remove(s.el));
  } else await d.show.wait(FLIGHT);
  if (d.show.over) return;
  b.victims.forEach((o, i) => {
    const r = to[i]!;
    d.show.ring(mid(r), '#fff2b8', 170);
    if (i === 0) d.show.tag({ x: goal.x, y: Math.max(...to.map((t) => t.y + t.h)) + 6 }, whyText({ verb: b.verb, by: bare(b.spell.name) }));
  });
  await d.show.wait(500);
}

/** The card whose trigger resolves steps up for a moment, where it is. */
export async function lift(d: Director, id: ObjectId | undefined): Promise<void> {
  const el = id ? tileEl(id) : null;
  if (!el) return;
  await d.show.play(el, [{ scale: '1', filter: 'none' }, { scale: '1.5', filter: 'drop-shadow(0 0 14px #ffd257) brightness(1.15)', offset: 0.35 }, { scale: '1.5', filter: 'drop-shadow(0 0 14px #ffd257)', offset: 0.6 }, { scale: '1', filter: 'none' }], 620, { composite: 'add' });
}

export const cards: Required<Pick<StyleScenes, 'claim' | 'block' | 'damage' | 'removal' | 'step' | 'rest'>> = {
  claim(b) {
    if (b.kind === 'block' || b.kind === 'damage') claimFight(b.fights, b.kind === 'damage');
    if (b.kind === 'removal') for (const e of b.exits) claims.exits.set(e.id, FLIGHT);
  },
  async block(d, b) {
    if (d.isStanding) await standDown(d);
    await enter(d, staged(b.fights));
  },
  async damage(d, b) {
    const fights = staged(b.fights);
    if (!fights.every((f) => d.standing.fights.has(f.attacker.id))) {
      if (d.isStanding) await standDown(d);
      await enter(d, fights, true);
    }
    await Promise.all(fights.map(async (f, i) => { await d.show.wait(i * 160); await blow(d, f, isBigFight(f)); }));
    await Promise.all([clearPads(d), ...fights.map((f) => after(d, f))]);
    if (d.isStanding) await standDown(d);
  },
  removal: spellTakes,
  step: (d, b) => lift(d, b.step.card?.id),
  rest: standDown,
};
