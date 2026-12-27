// The looks that take the stage. Each says, in its own way, the same few things: who blocks whom, who takes how much, who dies,
// what a spell took, and what each trigger of a chain did.
import type { CardView } from '@commandery/shared';
import type { FightResult } from '../scenes';
import { whyText } from '../scenes';
import { bare } from '../stackGroups';
import { nameOf, names, type Look, type Stage } from './set';
import { EASE } from './show';

const alive = (f: FightResult) => [f.attacker, ...f.blockers].filter((o) => !f.dead.includes(o.id));
const deadOf = (f: FightResult) => [f.attacker, ...f.blockers].filter((o) => f.dead.includes(o.id));
const lives = (o: CardView) => Math.max(1, (o.toughness ?? 1) - o.damage);
const outcome = (f: FightResult): string => {
  const dead = deadOf(f);
  if (!dead.length) return 'Nobody dies.';
  if (!alive(f).length) return 'Nobody survives.';
  return `${names(dead)} ${dead.length > 1 ? 'die' : 'dies'}.`;
};
const removed = (b: Parameters<Look['removal']>[1]) => whyText({ verb: b.verb, by: bare(b.spell.name) });
const did = (b: Parameters<Look['step']>[1]) => (b.step.dealt && Object.keys(b.step.dealt).length ? b.step.says : b.step.n > 1 ? `${b.step.done} of ${b.step.n}` : 'Triggers');
const FIRE = '#ffb057';

// ------------------------------------------------------------------ film ----
const subtitle = (s: Stage, text: string) => {
  s.parts.sub?.remove();
  s.parts.sub = s.put('film-sub', {}, text);
};
const shot = (s: Stage, o: CardView | undefined, css = {}, from = 'scale(1.12)', to = 'scale(1.02)', ms = 2600) => {
  const e = s.art(o, 'film-shot', css);
  void s.show.play(e, [{ transform: from }, { transform: to }], ms, { easing: 'linear', fill: 'forwards' });
  return e;
};
export const film: Look = {
  cls: 'film',
  async block(s, f, fast) {
    shot(s, f.attacker);
    subtitle(s, `${nameOf(f.attacker)} attacks.`);
    await s.show.wait(fast ? 380 : 700);
    s.clear();
    const n = Math.min(3, f.blockers.length);
    f.blockers.slice(0, n).forEach((o, i) => shot(s, o, { left: `${(100 / n) * i}%`, width: `${100 / n}%` }, `scale(1.2) translateX(${i % 2 ? -3 : 3}%)`, 'scale(1.06)'));
    subtitle(s, `${names(f.blockers)} ${f.blockers.length > 1 ? 'stand' : 'stands'} in the way.`);
    await s.show.wait(fast ? 380 : 700);
  },
  async hit(s, f) {
    s.clear();
    const a = shot(s, f.attacker, { top: '50%', height: '50%' }, 'translateY(18%) scale(1.1)', 'translateY(0) scale(1.1)', 380);
    const bs = f.blockers.slice(0, 3).map((o, i, l) => shot(s, o, { left: `${(100 / l.length) * i}%`, width: `${100 / l.length}%`, height: '50%' }, 'translateY(-18%) scale(1.1)', 'translateY(0) scale(1.1)', 380));
    subtitle(s, f.blockers.filter((o) => f.took[o.id]).slice(0, 3).map((o) => `${f.took[o.id]} to ${nameOf(o)}`).join('. ') + '.');
    await s.show.wait(360);
    const white = s.put('film-white');
    void s.show.flash(white, [{ opacity: 1 }, { opacity: 0 }], 520);
    s.shake(5);
    s.show.sparks(s.at(s.el, 0.5, 0.5), FIRE, 30, s.w * 0.3);
    [a, ...bs].forEach((e, i) => { const n = f.took[[f.attacker, ...f.blockers][i]!.id]; if (n) s.show.number(s.at(e, 0.5, i ? 0.62 : 0.4), `−${n}`, 'hit-num-huge'); });
    s.parts.a = a;
    bs.forEach((e, i) => (s.parts[`b${i}`] = e));
    await s.show.wait(900);
  },
  async end(s, f) {
    subtitle(s, outcome(f));
    const all = [s.parts.a!, ...f.blockers.slice(0, 3).map((_, i) => s.parts[`b${i}`]!)];
    all.forEach((e, i) => { if (e && f.dead.includes([f.attacker, ...f.blockers][i]!.id)) void s.move(e, { filter: 'none', opacity: 1 }, { filter: 'grayscale(1) brightness(.35)', opacity: 0.6 }, 700); });
    await s.show.wait(1050);
  },
  async removal(s, b) {
    shot(s, b.card);
    subtitle(s, `${bare(b.spell.name)}.`);
    await s.show.wait(700);
    s.clear();
    const v = shot(s, b.victims[0]);
    subtitle(s, `${names(b.victims)} ${b.victims.length > 1 ? 'are' : 'is'} ${b.verb.toLowerCase()}.`);
    await s.show.wait(350);
    await s.move(v, { filter: 'none', opacity: 1 }, b.verb === 'Exiled' ? { filter: 'brightness(4) saturate(0)', opacity: 0 } : { filter: 'grayscale(1) brightness(.2)', opacity: 0.7 }, 900, 'ease-in');
    await s.show.wait(200);
  },
  async step(s, b) {
    s.clear();
    shot(s, b.step.card, {}, b.step.done % 2 ? 'scale(1.16) translateX(2%)' : 'scale(1.16) translateX(-2%)', 'scale(1.03)');
    subtitle(s, `${b.step.name}. ${did(b)}.`);
    await s.show.wait(950);
  },
};

// ------------------------------------------------------------------ arcade ----
const half = (s: Stage, o: CardView | undefined, side: 'l' | 'r', i = 0, n = 1) => {
  const e = s.art(o, `arc-half arc-${side}`, side === 'r' && n > 1 ? { '--i': i, '--n': n } : {});
  const far = side === 'l' ? '-100%' : '100%';
  void s.show.play(e, [{ transform: `translateX(${far})` }, { transform: 'none' }], 260, { easing: EASE.back });
  return e;
};
const bar = (s: Stage, o: CardView, side: 'l' | 'r', i = 0) => {
  const b = s.put(`arc-bar arc-bar-${side}`, { '--i': i });
  s.put('arc-name', {}, nameOf(o), b);
  s.put('arc-hp', {}, '', s.put('arc-track', {}, '', b));
  return b;
};
const drain = (s: Stage, b: HTMLElement | undefined, o: CardView, n: number) => {
  const hp = b?.querySelector<HTMLElement>('.arc-hp');
  if (!hp) return;
  const to = `scaleX(${Math.max(0, 1 - n / lives(o))})`;
  void s.move(hp, { transform: 'scaleX(1)' }, { transform: to }, 420, EASE.out);
};
const word = (s: Stage, text: string, cls = '') => {
  const w = s.put(`arc-word ${cls}`, {}, text);
  void s.show.play(w, [{ transform: 'rotate(-5deg) scale(2.6)', opacity: 0 }, { transform: 'rotate(-5deg) scale(1)', opacity: 1 }], 170, { easing: EASE.in }).then(() => s.shake(4));
  return w;
};
const band = (s: Stage, o: CardView | undefined, big: string, small: string, dir = 1) => {
  const b = s.put('arc-band');
  s.art(o, 'arc-band-art', {}, b);
  const t = s.put('arc-band-text', {}, '', b);
  s.put('arc-band-big', {}, big, t);
  s.put('arc-band-small', {}, small, t);
  void s.show.play(b, [{ transform: `rotate(-4deg) translateX(${-110 * dir}%)` }, { transform: 'rotate(-4deg) translateX(0)' }], 220, { easing: EASE.out });
  return b;
};
export const arcade: Look = {
  cls: 'arcade',
  async block(s, f, fast) {
    half(s, f.attacker, 'l');
    s.parts.lb = bar(s, f.attacker, 'l');
    await s.show.wait(fast ? 160 : 380);
    const bs = f.blockers.slice(0, 3);
    bs.forEach((o, i) => { s.parts[`r${i}`] = half(s, o, 'r', i, bs.length); s.parts[`rb${i}`] = bar(s, o, 'r', i); });
    await s.show.wait(260);
    s.parts.vs = word(s, bs.length > 1 ? `${f.blockers.length} on 1` : 'Versus', 'arc-blue');
    await s.show.wait(fast ? 320 : 700);
  },
  async hit(s, f) {
    s.parts.vs?.remove();
    const l = s.el.querySelector<HTMLElement>('.arc-l')!;
    await s.show.play(l, [{ translate: '0 0' }, { translate: '-6% 0', offset: 0.6 }, { translate: '9% 0' }, { translate: '0 0' }], 420);
    void s.show.flash(s.put('film-white'), [{ opacity: 0.7 }, { opacity: 0 }], 240);
    s.shake(6);
    f.blockers.slice(0, 3).forEach((o, i) => {
      const n = f.took[o.id];
      const e = s.parts[`r${i}`]!;
      if (!n) return;
      drain(s, s.parts[`rb${i}`], o, n);
      s.show.sparks(s.at(e), FIRE, 22, 150);
      s.show.number(s.at(e, 0.5, 0.45), `−${n}`, 'hit-num-huge');
    });
    const back = f.took[f.attacker.id];
    if (back) {
      await s.show.wait(260);
      drain(s, s.parts.lb, f.attacker, back);
      s.show.sparks(s.at(l), '#7cc0ff', 16, 120);
      s.show.number(s.at(l, 0.5, 0.45), `−${back}`, 'hit-num-huge');
    }
    await s.show.wait(560);
  },
  async end(s, f) {
    const n = f.dead.length;
    [...f.blockers.slice(0, 3).entries()].forEach(([i, o]) => { if (f.dead.includes(o.id)) s.parts[`r${i}`]!.classList.add('arc-out'); });
    if (f.dead.includes(f.attacker.id)) s.el.querySelector('.arc-l')?.classList.add('arc-out');
    word(s, n > 2 ? `${n}× K.O.` : n === 2 ? 'Double K.O.' : n ? 'K.O.' : 'Draw', n ? 'arc-red' : 'arc-blue');
    s.put('arc-line', {}, outcome(f));
    await s.show.wait(1100);
  },
  async removal(s, b) {
    band(s, b.card, bare(b.spell.name), 'Counterattack', -1);
    await s.show.wait(700);
    s.clear();
    const v = band(s, b.victims[0], names(b.victims), removed(b));
    await s.show.wait(420);
    await s.show.play(v, [{ filter: 'none' }, { filter: 'brightness(3) saturate(0)', offset: 0.4 }, { filter: 'grayscale(1) brightness(.4)' }], 420, { fill: 'forwards' });
    await s.show.wait(550);
  },
  async step(s, b) {
    const old = s.parts.band;
    s.parts.band = band(s, b.step.card, b.step.name, did(b), b.step.done % 2 ? 1 : -1);
    const n = b.past.reduce((k, x) => k + x.done, 0) + b.step.done;
    if (n > 1) {
      s.parts.combo?.remove();
      s.parts.combo = s.put('arc-combo', {}, `${n} hits`);
      void s.show.play(s.parts.combo, [{ transform: 'scale(2)' }, { transform: 'none' }], 160);
    }
    await s.show.wait(230);
    s.shake(3);
    if (old) s.d.remove(old);
    await s.show.wait(680);
  },
};

// ------------------------------------------------------------------ comic ----
const panel = (s: Stage, o: CardView | undefined, css: Record<string, string>, cls = '', still = false) => {
  const p = s.put(`com-panel ${cls}`, css);
  s.art(o, 'com-art', {}, p);
  if (!still) void s.show.play(p, [{ transform: 'scale(1.5) rotate(3deg)', opacity: 0 }, { transform: 'none', opacity: 1 }], 180, { easing: EASE.in }).then(() => s.shake(2));
  return p;
};
const caption = (s: Stage, p: HTMLElement, text: string, cls = '') => s.put(`com-cap ${cls}`, {}, text, p);
const pow = (s: Stage, p: HTMLElement, text: string) => {
  const w = s.put('com-pow', {}, '', p);
  s.put('com-pow-in', {}, text, w);
  void s.show.play(w, [{ transform: 'scale(.2) rotate(20deg)' }, { transform: 'scale(1.15) rotate(-9deg)', offset: 0.7 }, { transform: 'rotate(-6deg)' }], 260);
};
const at = (l: number, t: number, w: number, h: number) => ({ left: `${l}%`, top: `${t}%`, width: `${w}%`, height: `${h}%` });
export const comic: Look = {
  cls: 'comic',
  async block(s, f, fast) {
    const p = s.phone;
    caption(s, panel(s, f.attacker, p ? at(2, 2, 96, 30) : at(1.5, 2.5, 44, 46)), `${nameOf(f.attacker)} attacks!`);
    await s.show.wait(fast ? 260 : 480);
    const bs = f.blockers.slice(0, 2);
    for (const [i, o] of bs.entries()) {
      const w = (p ? 96 : 52) / bs.length;
      const q = panel(s, o, p ? at(2 + i * w, 34, w - (bs.length > 1 ? 1 : 0), 24) : at(46.8 + i * w, 2.5, w - (bs.length > 1 ? 0.8 : 0), 46));
      s.put('com-bubble', {}, i ? 'Me too!' : 'Not so fast.', q);
      await s.show.wait(fast ? 160 : 320);
    }
  },
  async hit(s, f) {
    const p = panel(s, f.attacker, s.phone ? at(2, 60, 56, 38) : at(1.5, 51, 60, 46.5), 'com-rays');
    pow(s, p, 'Krakoom!');
    s.shake(5);
    caption(s, p, f.blockers.filter((o) => f.took[o.id]).slice(0, 3).map((o) => `${f.took[o.id]} to ${nameOf(o)}`).join(', '), 'com-low');
    await s.show.wait(850);
  },
  async end(s, f) {
    const o = deadOf(f)[0] ?? f.attacker;
    const p = panel(s, o, s.phone ? at(59.5, 60, 38.5, 38) : at(62.8, 51, 35.7, 46.5), f.dead.length ? 'com-dead' : '');
    caption(s, p, outcome(f), 'com-low');
    await s.show.wait(1250);
  },
  async removal(s, b) {
    caption(s, panel(s, b.card, s.phone ? at(2, 2, 96, 47) : at(1.5, 2.5, 47, 95)), `Meanwhile: ${bare(b.spell.name)}!`);
    await s.show.wait(600);
    const p = panel(s, b.victims[0], s.phone ? at(2, 51, 96, 47) : at(50, 2.5, 48.5, 95), 'com-rays');
    pow(s, p, b.verb === 'Exiled' ? 'Poof!' : b.verb === 'Returned' ? 'Whoosh!' : 'Crash!');
    caption(s, p, `${names(b.victims)} ${b.victims.length > 1 ? 'are' : 'is'} ${b.verb.toLowerCase()}.`, 'com-low');
    await s.show.wait(1350);
  },
  async step(s, b) {
    // the page fills up as the chain goes on; what came before is drawn in again when the page was closed in between
    const i = b.past.length % 3;
    s.clear();
    [...b.past.slice(b.past.length - i), b.step].forEach((x, k) => {
      const p = panel(s, x.card, s.phone ? at(2, 2 + k * 32.4, 96, 31) : at(1.5 + k * 32.6, 2.5, 31.8, 95), k % 2 ? 'com-rays' : '', k < i);
      caption(s, p, k ? `Then ${x.name}!` : `${x.name}!`);
      if (k === i) pow(s, p, ['Boom', 'Fwoosh', 'Zap'][k]!);
      caption(s, p, did({ ...b, step: x }), 'com-low');
    });
    await s.show.wait(900);
  },
};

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
