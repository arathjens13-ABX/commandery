// "Match broadcast" on the table: captions and a marker pen for attacks and triggers. What is worth more goes to the pitch (broadcast.ts).
import type { Director, StyleScenes } from './director';
import { broadcast } from './broadcast';
import { lift } from './fight';
import { names, onStage } from './set';
import type { Pt } from './show';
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
/** The caption of the last moment would hang over the next one. */
function putAway(d: Director): void {
  if (card?.d === d) d.remove(card.el);
  card = null;
}
function caption(d: Director, o: CardView | undefined, small: string, big: string, stay = 2600): void {
  putAway(d);
  const { box, top, bottom, phone } = d.room();
  const w = Math.min(phone ? 560 : box.w * 0.38, box.w - 24);
  const el = d.show.add('live-cap', { x: box.x + (phone ? 12 : (box.w - w) / 2), y: phone ? box.y + 4 : (top + bottom) / 2 - 32 });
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
const stage = onStage(broadcast);

export const live: StyleScenes = {
  ...stage,
  block: (d, b) => { putAway(d); return stage.block!(d, b); },
  damage: (d, b) => { putAway(d); return stage.damage!(d, b); },
  strike: (d, b) => { putAway(d); return stage.strike!(d, b); },
  removal: (d, b) => { putAway(d); return stage.removal!(d, b); },
  async attack(d, b) {
    const top = [...b.attacks].sort((x, y) => (y.attacker.power ?? 0) - (x.attacker.power ?? 0))[0]!;
    const r = tileEl(top.attacker.id)?.getBoundingClientRect();
    caption(d, top.attacker, `Attacking ${top.to === 'You' ? 'you' : top.to}`, `${names(b.attacks.map((a) => a.attacker))}, ${b.attacks.reduce((n, a) => n + Math.max(0, a.attacker.power ?? 0), 0)} power`);
    if (r?.width) circle(d, { x: r.left + r.width / 2, y: r.top + r.height / 2 }, r.width * 1.7, r.height * 1.7);
    await d.show.wait(700);
  },
  async step(d, b) {
    await stage.rest!(d);
    const r = b.step.card && tileEl(b.step.card.id)?.getBoundingClientRect();
    // a chain already has its row of steps in the middle of the table
    if (b.total < 2) caption(d, b.step.card, `Trigger ${b.step.n > 1 ? `${b.step.done} of ${b.step.n}` : ''}`.trim(), `${b.step.name}${Object.keys(b.step.dealt).length ? `: ${b.step.says}` : ''}`);
    if (r?.width) circle(d, { x: r.left + r.width / 2, y: r.top + r.height / 2 }, r.width * 1.7, r.height * 1.5);
    await lift(d, b.step.card?.id);
  },
};
