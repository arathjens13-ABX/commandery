// "Match broadcast": the cards fight on the table as in "Cards that fight", with a marker pen, captions and a replay of the big hit.
import { isBigFight, whyText } from '../scenes';
import { bare } from '../stackGroups';
import type { Director, StyleScenes } from './director';
import { after, blow, cards, clearPads, enter, lift, spellTakes, staged, standDown } from './fight';
import { nameOf, names } from './set';
import { EASE, type Pt } from './show';
import { tileEl } from '../BoardMotion';
import type { CardView } from '@commandery/shared';

const NS = 'http://www.w3.org/2000/svg';
/** A circle drawn by hand with a marker. */
function circle(d: Director, at: Pt, w: number, h: number): void {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('class', 'live-pen');
  s.setAttribute('viewBox', '0 0 100 100');
  s.setAttribute('preserveAspectRatio', 'none');
  s.innerHTML = '<path pathLength="100" d="M70 6 C30 -6 -2 22 3 55 C8 92 48 104 78 90 C106 74 104 22 62 7 C50 3 40 5 34 9"/>';
  Object.assign(s.style, { left: `${at.x - w / 2}px`, top: `${at.y - h / 2}px`, width: `${w}px`, height: `${h}px` });
  d.layer.appendChild(s);
  void d.show.play(s.firstElementChild!, [{ strokeDashoffset: 100 }, { strokeDashoffset: 0 }], 420, { easing: 'ease-in-out' }).then(() => d.show.wait(900)).then(() => d.show.play(s, [{ opacity: 1 }, { opacity: 0 }], 200)).then(() => s.remove());
}
let card: { el: HTMLElement; d: Director } | null = null;
function caption(d: Director, o: CardView | undefined, small: string, big: string, stay = 2600): void {
  if (card?.d === d) d.remove(card.el);
  const { box, phone } = d.room();
  const w = Math.min(phone ? 560 : box.w * 0.38, box.w - 24);
  const el = d.show.add('live-cap', { x: box.x + 12, y: phone ? box.y + 4 : box.y + box.h - 96 });
  el.style.width = `${w}px`;
  const art = document.createElement('div');
  art.className = 'live-cap-art';
  const text = document.createElement('div');
  text.className = 'live-cap-text';
  const line = (tag: string, t: string) => { const e = document.createElement(tag); e.textContent = t; text.appendChild(e); };
  line('small', small);
  line('b', big);
  el.append(art, text);
  d.hands.mountArt(o, art);
  card = { el, d };
  void d.show.play(el, [{ transform: 'translateX(-30px)', clipPath: 'inset(0 100% 0 0)' }, { transform: 'none', clipPath: 'inset(0 0 0 0)' }], 320);
  setTimeout(() => { if (card?.el === el) { card = null; d.remove(el); } }, stay);
}
async function wipe(d: Director, text: string): Promise<void> {
  const box = d.frame();
  // kept inside the boards: the hand and the buttons stay in sight
  const frame = d.show.add('live-frame', box);
  Object.assign(frame.style, { width: `${box.w}px`, height: `${box.h}px` });
  const w = d.show.add('live-wipe', { x: 0, y: 0 }, text, frame);
  await d.show.play(w, [{ transform: 'translateX(-105%)' }, { transform: 'none' }], 240, { easing: EASE.io });
  void d.show.wait(200).then(() => d.show.flash(w, [{ transform: 'none' }, { transform: 'translateX(105%)' }], 260, { easing: EASE.io })).then(() => frame.remove());
}

export const live: StyleScenes = {
  claim: cards.claim,
  async attack(d, b) {
    const top = [...b.attacks].sort((x, y) => (y.attacker.power ?? 0) - (x.attacker.power ?? 0))[0]!;
    const r = tileEl(top.attacker.id)?.getBoundingClientRect();
    caption(d, top.attacker, `Attacking ${top.to}`, `${names(b.attacks.map((a) => a.attacker))}, ${b.attacks.reduce((n, a) => n + Math.max(0, a.attacker.power ?? 0), 0)} power`);
    if (r?.width) circle(d, { x: r.left + r.width / 2, y: r.top + r.height / 2 }, r.width * 1.7, r.height * 1.7);
    await d.show.wait(700);
  },
  async block(d, b) {
    await cards.block(d, b);
    const f = staged(b.fights)[0]!;
    caption(d, f.blockers[0], f.blockers.length > 1 ? `${f.blockers.length} blockers` : 'The block', names(f.blockers));
    for (const a of (d.standing.fights.get(f.attacker.id) ?? []).slice(1)) circle(d, a.at, a.w * 1.35, a.h * 1.2);
  },
  async damage(d, b) {
    const fights = staged(b.fights);
    const f = fights[0]!;
    if (fights.length > 1 || !isBigFight(f)) return cards.damage(d, b);
    if (!d.standing.fights.has(f.attacker.id)) {
      if (d.isStanding) await standDown(d);
      await enter(d, fights, true);
    }
    const actors = d.standing.fights.get(f.attacker.id)!;
    const marks = actors.map((a) => ({ x: a.x, y: a.y, s: a.s, rot: 0, rx: 0, ry: 0, lift: 0 }));
    await blow(d, f, true);
    // with more waiting there is no time for a second look
    if (d.show.rate === 1 && !d.show.over) {
      await wipe(d, 'Replay');
      actors.forEach((a, i) => void a.to(marks[i]!, 1));
      caption(d, f.attacker, `${Object.values(f.took).reduce((x, y) => x + y, 0)} damage in all`, f.blockers.filter((o) => f.took[o.id]).slice(0, 2).map((o) => `${f.took[o.id]} to ${nameOf(o)}`).join(', '));
      await d.show.wait(220);
      d.show.speed(0.6);
      await blow(d, f, false);
      d.show.speed(1);
    }
    await Promise.all([clearPads(d), after(d, f)]);
    if (d.isStanding) await standDown(d);
  },
  async removal(d, b) {
    caption(d, b.card, whyText({ verb: b.verb, by: bare(b.spell.name) }), names(b.victims));
    await spellTakes(d, b);
  },
  async step(d, b) {
    const r = b.step.card && tileEl(b.step.card.id)?.getBoundingClientRect();
    caption(d, b.step.card, `Trigger ${b.step.n > 1 ? `${b.step.done} of ${b.step.n}` : ''}`.trim(), `${b.step.name}${Object.keys(b.step.dealt).length ? `: ${b.step.says}` : ''}`);
    if (r?.width) circle(d, { x: r.left + r.width / 2, y: r.top + r.height / 2 }, r.width * 1.7, r.height * 1.5);
    await lift(d, b.step.card?.id);
  },
  strike: cards.strike,
  rest: standDown,
};
