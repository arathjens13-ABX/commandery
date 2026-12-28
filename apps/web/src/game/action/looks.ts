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
