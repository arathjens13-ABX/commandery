// The looks that take the stage. Each says, in its own way, the same few things: who blocks whom, who takes how much, who dies,
// what a spell took, and what each trigger of a chain did.
import type { CardView } from '@commandery/shared';
import type { FightResult } from '../scenes';
import { whyText } from '../scenes';
import { bare } from '../stackGroups';
import { nameOf, names, type Look, type Stage } from './set';
import { did, outcome, removed } from './words';
import { EASE } from './show';

const FIRE = '#ffb057';

// ------------------------------------------------------------------ living art ----
const bloom = (s: Stage, o: CardView | undefined, css: Record<string, string>, up: boolean) => {
  const e = s.art(o, 'liv-art', css);
  void s.show.play(e, [{ transform: `translateY(${up ? 12 : -12}%) scale(.7)`, opacity: 0 }, { transform: 'none', opacity: 1 }], 560);
  void s.show.play(e, [{ scale: '1' }, { scale: '1.05' }, { scale: '1' }], 3200, { easing: 'ease-in-out' });
  return e;
};
/** A stream of sparks from one place to another. */
const breath = (s: Stage, from: HTMLElement, to: HTMLElement, color: string, n = 34): Promise<unknown> => {
  const a = s.at(from, 0.5, 0.4);
  const b = s.at(to, 0.5, 0.5);
  return Promise.all(Array.from({ length: s.show.over ? 0 : n }, async (_, i) => {
    await s.show.wait(i * 14);
    const p = s.show.add('liv-flame', a);
    p.style.setProperty('--c', color);
    const wide = (Math.random() - 0.5) * to.offsetWidth * 0.7;
    await s.show.flash(p, [{ transform: 'scale(.4)', opacity: 0 }, { opacity: 0.95, offset: 0.2 }, { transform: `translate(${b.x - a.x + wide}px, ${b.y - a.y + (Math.random() - 0.5) * 50}px) scale(${1.6 + Math.random()})`, opacity: 0 }], 480 + Math.random() * 200, { easing: 'ease-in' });
  }));
};
const MINE = { left: '18%', top: '46%', width: '64%', height: '56%' };
export const living: Look = {
  cls: 'living',
  async block(s, f, fast) {
    const mine = f.attacker.controller === s.d.view.you || !f.blockers.some((o) => o.controller === s.d.view.you);
    const low = (l: number, w: number) => ({ left: `${l}%`, top: '45%', width: `${w}%`, height: '56%' });
    const high = (l: number, w: number) => ({ left: `${l}%`, top: '-1%', width: `${w}%`, height: '50%' });
    s.parts.a = bloom(s, f.attacker, mine ? low(16, 68) : high(16, 68), mine);
    s.put('liv-name', mine ? { bottom: '4%' } : { top: '3%' }, `${nameOf(f.attacker)} attacks`);
    await s.show.wait(fast ? 200 : 420);
    const bs = f.blockers.slice(0, 3);
    const w = Math.min(60, 104 / bs.length);
    bs.forEach((o, i) => (s.parts[`b${i}`] = bloom(s, o, (mine ? high : low)(50 - (w * bs.length) / 2 + i * w, w), !mine)));
    s.put('liv-name', mine ? { top: '3%' } : { bottom: '4%' }, `${names(f.blockers)} ${f.blockers.length > 1 ? 'block' : 'blocks'}`);
    await s.show.wait(fast ? 260 : 650);
  },
  async hit(s, f) {
    const bs = f.blockers.slice(0, 3);
    await Promise.all(bs.filter((o) => f.took[o.id]).map((_, i) => breath(s, s.parts.a!, s.parts[`b${i}`]!, '#ff7a2f')));
    s.shake(4);
    bs.forEach((o, i) => { if (f.took[o.id]) s.show.number(s.at(s.parts[`b${i}`]!), `−${f.took[o.id]}`, 'hit-num-huge'); });
    if (f.took[f.attacker.id]) {
      await breath(s, s.parts.b0!, s.parts.a!, '#6cb6ff', 18);
      s.show.number(s.at(s.parts.a!), `−${f.took[f.attacker.id]}`, 'hit-num-huge');
    }
    await s.show.wait(260);
  },
  async end(s, f) {
    [s.parts.a!, ...f.blockers.slice(0, 3).map((_, i) => s.parts[`b${i}`]!)].forEach((e, i) => {
      if (f.dead.includes([f.attacker, ...f.blockers][i]!.id)) void s.move(e, { filter: 'none', opacity: 1 }, { filter: 'grayscale(1) brightness(.4) blur(6px)', opacity: 0 }, 900, 'ease-in');
    });
    s.el.querySelectorAll('.liv-name').forEach((e) => e.remove());
    s.put('liv-name liv-mid', {}, outcome(f));
    await s.show.wait(1050);
  },
  async removal(s, b) {
    const v = bloom(s, b.victims[0], MINE, true);
    const c = bloom(s, b.card, { left: '24%', top: '-1%', width: '52%', height: '48%' }, false);
    await s.show.wait(520);
    await breath(s, c, v, b.verb === 'Exiled' ? '#fff2b8' : '#ff7a2f', 26);
    s.put('liv-name liv-mid', {}, removed(b));
    await s.move(v, { filter: 'none', opacity: 1 }, { filter: b.verb === 'Exiled' ? 'brightness(4) saturate(0) blur(8px)' : 'grayscale(1) brightness(.3) blur(6px)', opacity: 0 }, 800, 'ease-in');
    await s.show.wait(500);
  },
  async step(s, b) {
    const old = [...s.el.children] as HTMLElement[];
    const a = bloom(s, b.step.card, { left: '14%', top: '16%', width: '72%', height: '76%' }, true);
    s.put('liv-name', { bottom: '5%' }, `${b.step.name}: ${did(b)}`);
    old.forEach((e) => s.d.remove(e));
    await s.show.wait(420);
    s.show.sparks(s.at(a), '#ff8a3c', 20, s.w * 0.3);
    await s.show.wait(560);
  },
};

// ------------------------------------------------------------------ standing battlefield ----
const stand = (s: Stage, o: CardView, x: number, z: number, side: number) => {
  // the ground lies flat; a standing card has its foot on it at (x, z)
  const c = s.card(o, 'fld-card', { '--x': `${x}px`, '--z': `${z}px` }, s.parts.ground!);
  void s.show.play(c, [{ transform: `translate3d(${x}px, 0, ${z}px) rotateX(${side * 88}deg)`, opacity: 0 }, { transform: `translate3d(${x}px, 0, ${z}px) rotateX(0deg)`, opacity: 1 }], 420, { easing: EASE.back });
  return c;
};
const field = (s: Stage) => {
  s.put('fld-sky');
  const g = (s.parts.ground = s.put('fld-world'));
  s.put('fld-floor', {}, '', g);
};
const jump = (s: Stage, c: HTMLElement, x0: number, z0: number, x: number, z: number, up: number, ms: number, back = true) =>
  s.show.play(c, [
    { transform: `translate3d(${x0}px, 0, ${z0}px)` },
    { transform: `translate3d(${(x0 + x) / 2}px, ${-up}px, ${(z0 + z) / 2}px) rotateZ(-6deg)`, offset: 0.35, easing: 'ease-in' },
    { transform: `translate3d(${x}px, 0, ${z}px)`, offset: 0.55 },
    { transform: back ? `translate3d(${x0}px, 0, ${z0}px)` : `translate3d(${x}px, 0, ${z}px)` },
  ], ms, { easing: 'ease-out' });
const spread = (n: number, i: number, w: number) => (i - (n - 1) / 2) * w;
const FRONT = 190;
const BACK = -260;
export const battlefield: Look = {
  cls: 'field',
  async block(s, f, fast) {
    field(s);
    s.parts.a = stand(s, f.attacker, 0, FRONT, -1);
    s.put('liv-name', { top: '3%' }, `${names(f.blockers)} ${f.blockers.length > 1 ? 'block' : 'blocks'} ${nameOf(f.attacker)}`);
    await s.show.wait(fast ? 160 : 380);
    const bs = f.blockers.slice(0, 4);
    for (const [i, o] of bs.entries()) { s.parts[`b${i}`] = stand(s, o, spread(bs.length, i, 270), BACK, 1); await s.show.wait(fast ? 60 : 160); }
    void s.show.play(s.parts.ground!, [{ rotate: 'y -7deg' }, { rotate: 'y 6deg' }], 4200, { easing: 'ease-in-out', fill: 'forwards' });
    await s.show.wait(fast ? 260 : 400);
  },
  async hit(s, f) {
    const bs = f.blockers.slice(0, 4);
    const go = jump(s, s.parts.a!, 0, FRONT, 0, BACK + 60, s.h * 0.3, 900);
    await s.show.wait(480);
    s.shake(5);
    bs.forEach((o, i) => {
      const e = s.parts[`b${i}`]!;
      if (!f.took[o.id]) return;
      s.show.sparks(s.at(e, 0.5, 0.6), FIRE, 18, 130);
      s.show.number(s.at(e, 0.5, 0.35), `−${f.took[o.id]}`, 'hit-num-huge');
    });
    await go;
    if (f.took[f.attacker.id]) s.show.number(s.at(s.parts.a!, 0.5, 0.35), `−${f.took[f.attacker.id]}`, 'hit-num-huge');
    await s.show.wait(260);
  },
  async end(s, f) {
    const bs = f.blockers.slice(0, 4);
    const fall = (e: HTMLElement, x: number, z: number, side: number) => {
      e.classList.add('ax-dead');
      return s.move(e, { transform: `translate3d(${x}px, 0, ${z}px)` }, { transform: `translate3d(${x}px, 0, ${z}px) rotateX(${side * 88}deg)` }, 520, 'cubic-bezier(.6,0,.8,.5)');
    };
    bs.forEach((o, i) => { if (f.dead.includes(o.id)) void fall(s.parts[`b${i}`]!, spread(bs.length, i, 270), BACK, 1); });
    if (f.dead.includes(f.attacker.id)) void fall(s.parts.a!, 0, FRONT, -1);
    s.el.querySelector('.liv-name')?.remove();
    s.put('liv-name', { top: '3%' }, outcome(f));
    await s.show.wait(1250);
  },
  async removal(s, b) {
    field(s);
    const v = stand(s, b.victims[0]!, 0, 40, -1);
    s.put('liv-name', { top: '3%' }, `${bare(b.spell.name)} strikes`);
    await s.show.wait(560);
    const beam = s.put('fld-beam');
    void s.show.flash(beam, [{ transform: 'scaleX(0)', opacity: 1 }, { transform: 'scaleX(1)', opacity: 1, offset: 0.3 }, { transform: 'scaleX(1.3)', opacity: 0 }], 900);
    s.el.querySelector('.liv-name')!.textContent = removed(b);
    await s.show.wait(200);
    await s.move(v, { transform: 'translate3d(0, 0, 40px)', opacity: 1 }, b.verb === 'Exiled' ? { transform: 'translate3d(0, -160px, 40px)', opacity: 0 } : { transform: 'translate3d(0, 0, 40px) rotateX(-88deg)', opacity: 0.6 }, 800, 'ease-in');
    await s.show.wait(500);
  },
  async step(s, b) {
    if (!s.parts.ground) field(s);
    s.el.querySelector('.liv-name')?.remove();
    s.parts.ground!.querySelectorAll<HTMLElement>('.fld-card').forEach((e) => s.d.remove(e));
    const i = b.past.length % 3;
    b.past.slice(b.past.length - i).forEach((p, k) => p.card && s.card(p.card, 'fld-card', { '--x': `${spread(3, k, 230)}px`, '--z': '-40px' }, s.parts.ground!));
    const x = spread(3, i, 230);
    if (b.step.card) {
      const c = stand(s, b.step.card, x, 60, -1);
      await s.show.wait(320);
      void jump(s, c, x, 60, x, 60, 60, 420);
      s.show.sparks(s.at(c, 0.5, 0.4), FIRE, 14, 110);
    }
    s.put('liv-name', { top: '3%' }, `${b.step.name}: ${did(b)}`);
    await s.show.wait(720);
  },
};
