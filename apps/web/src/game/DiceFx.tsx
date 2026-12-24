// Dice rolls and coin flips, front and centre: the die spins in the middle of the table, then the number slams
// down big in the roller's colour, with who rolled and for which card above it and what it does below (the line
// of the card's results table that came up). A natural 20 gets gold rays, a natural 1 cracks. Then a small chip
// by the roller's seat keeps the last roll for a few seconds. Bots get the short version so they never slow the
// game; with reduced motion the result just fades in, already settled. Turned off with the animations setting.
import { useEffect, useLayoutEffect, useRef } from 'react';
import { create } from 'zustand';
import type { GameView, PlayerId } from '@commandery/shared';
import { bandFor, rollsBetween, type Roll } from './dice';
import { hitsBusy } from './HitFx';
import { seatColor } from './LaneTable';

const MAX_QUEUE = 4;

/** True while a roll is on screen: the turn banner waits for it instead of covering it. */
export const useDiceBusy = create<{ busy: boolean; set(b: boolean): void }>((set) => ({ busy: false, set: (busy) => set({ busy }) }));


const esc = (s: string) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(s) : s);
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const html = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

/** The die's outline for its number of sides (d20 and anything unusual: a hexagon with its front face). */
export function dieShape(sides: number): string {
  const poly = (n: number, rot = -90, r = 46) =>
    Array.from({ length: n }, (_, i) => {
      const a = ((rot + (i * 360) / n) * Math.PI) / 180;
      return `${(50 + r * Math.cos(a)).toFixed(1)},${(50 + r * Math.sin(a)).toFixed(1)}`;
    }).join(' ');
  if (sides === 6) return '<rect x="8" y="8" width="84" height="84" rx="16"/>';
  if (sides === 4) return `<polygon points="${poly(3, -90, 48)}"/>`;
  if (sides === 8) return `<polygon points="${poly(4, -90, 48)}"/><line class="in" x1="4" y1="50" x2="96" y2="50"/>`;
  if (sides === 12) return `<polygon points="${poly(5)}"/><polygon class="in" points="${poly(5, 90, 24)}"/>`;
  return `<polygon points="${poly(6, -90, 48)}"/><polygon class="in" points="${poly(3, -90, 30)}"/>`;
}

function rollWords(r: Roll, you: boolean): string {
  if (r.kind === 'coin') return r.coin?.forName ? `flip${you ? '' : 's'} a coin for ${r.coin.forName}` : `flip${you ? '' : 's'} a coin`;
  const n = r.dice.length + r.dropped.length;
  return `roll${you ? '' : 's'} ${n > 1 ? `${n}d${r.sides}` : `a d${r.sides}`}${r.mod ? ` ${r.mod > 0 ? '+' : '−'} ${Math.abs(r.mod)}` : ''}`;
}

export function DiceFx({ view, on, calm }: { view: GameView; on: boolean; calm: boolean }) {
  const layer = useRef<HTMLDivElement>(null);
  const prev = useRef<GameView | null>(null);
  const lastSeq = useRef(0);
  const queue = useRef<Roll[]>([]);
  const running = useRef(false);
  const viewRef = useRef(view);
  viewRef.current = view;
  const calmRef = useRef(calm);
  calmRef.current = calm;

  useLayoutEffect(() => {
    const maxSeq = view.log.reduce((m, e) => Math.max(m, e.seq), 0);
    const before = prev.current;
    prev.current = view;
    if (!on || !before || before.gameId !== view.gameId) {
      lastSeq.current = maxSeq;
      return;
    }
    const rolls = rollsBetween(before, view, lastSeq.current);
    lastSeq.current = Math.max(lastSeq.current, maxSeq);
    queue.current.push(...rolls);
    while (queue.current.length > MAX_QUEUE) queue.current.shift(); // far behind: only the latest few play
    if (queue.current.length && !running.current) void pump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, on]);

  useEffect(() => {
    if (!on) queue.current = [];
  }, [on]);

  async function pump(): Promise<void> {
    running.current = true;
    useDiceBusy.getState().set(true);
    try {
      // let the blow that caused it land first (Ancient Silver Dragon's hit, then its roll), at most 3s
      for (let i = 0; i < 30 && hitsBusy(); i++) await sleep(100);
      while (queue.current.length) {
        const r = queue.current.shift()!;
        // several waiting: everything goes quick
        await play(r, queue.current.length > 0);
      }
    } finally {
      running.current = false;
      useDiceBusy.getState().set(false);
    }
  }

  async function play(r: Roll, hurry: boolean): Promise<void> {
    const L = layer.current;
    if (!L || typeof document === 'undefined' || document.hidden) return;
    const v = viewRef.current;
    const you = r.player !== null && r.player === v.you;
    const quick = hurry || !you;
    const still = calmRef.current;
    const color = r.player ? seatColor(v, r.player) : '#fff';
    const field = (document.querySelector('.nx-boards') ?? document.querySelector('.seats') ?? document.querySelector('.table-root'))?.getBoundingClientRect();
    const c = field && field.width ? { x: field.left + field.width / 2, y: field.top + field.height / 2 } : { x: innerWidth / 2, y: innerHeight / 2 };

    const stage = document.createElement('div');
    stage.className = 'dice-stage';
    stage.style.setProperty('--c', color);
    stage.style.setProperty('--cx', `${c.x}px`);
    stage.style.setProperty('--cy', `${c.y}px`);
    L.appendChild(stage);
    const add = (cls: string, inner = '', x?: number, y?: number) => {
      const d = document.createElement('div');
      d.className = cls;
      d.innerHTML = inner;
      if (x !== undefined) d.style.left = `${x}px`;
      if (y !== undefined) d.style.top = `${y}px`;
      stage.appendChild(d);
      return d;
    };
    const anim = (el: Element, kf: Keyframe[], o: KeyframeAnimationOptions) => (still ? Promise.resolve() : el.animate(kf, { fill: 'both', ...o }).finished.then(() => undefined, () => undefined));

    const dim = add('dice-dim');
    void anim(dim, [{ opacity: 0 }, { opacity: 1 }], { duration: 180 });
    if (still) stage.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 160 });
    const who = add('dice-who', `<i></i><b>${html(you ? 'You' : r.name)}</b> ${html(rollWords(r, you))}${r.source ? ` <span>· ${html(r.source)}</span>` : ''}`, c.x, c.y - 140);
    void anim(who, [{ opacity: 0, translate: '-50% 8px' }, { opacity: 1, translate: '-50% 0' }], { duration: 200 });

    let below = c.y + 86;
    if (r.kind === 'coin') {
      const face = r.coin?.face ? (r.coin.face === 'heads' ? 'Heads' : 'Tails') : r.coin?.won ? 'Won' : 'Lost';
      const coin = add('dice-coin', '', c.x, c.y);
      await anim(coin, [{ transform: 'translateY(50px) rotateX(0)' }, { transform: 'translateY(-70px) rotateX(1080deg)', offset: 0.5 }, { transform: 'translateY(0) rotateX(2160deg)' }], { duration: quick ? 560 : 900, easing: 'cubic-bezier(.3,.6,.4,1)' });
      coin.textContent = face;
      if (r.coin?.won === false) coin.classList.add('lost');
      if (!still) ring(stage, c, 220);
      if (r.coin?.won !== undefined) add('dice-result', html(`${you ? 'You' : r.name} ${r.coin.won ? (you ? 'win' : 'wins') : you ? 'lose' : 'loses'} the flip`), c.x, below);
    } else {
      const all = [...r.dice.map((n) => ({ n, kept: true })), ...r.dropped.map((n) => ({ n, kept: false }))];
      const shown = all.slice(0, 6);
      const size = shown.length > 3 ? 92 : shown.length > 1 ? 120 : 150;
      const gap = size + 24;
      const dice = shown.map((d, i) => {
        const x = c.x + (i - (shown.length - 1) / 2) * gap;
        const el = add('dice-die', `<svg viewBox="0 0 100 100" aria-hidden="true"><g>${dieShape(r.sides)}</g></svg><span>${d.n}</span>`, x, c.y);
        el.style.setProperty('--s', `${size}px`);
        return { el, x, ...d };
      });
      if (!still) {
        for (const d of dice) (d.el.querySelector('span') as HTMLElement).style.opacity = '0';
        await Promise.all(dice.map((d, i) => anim(d.el, [{ rotate: '0deg', scale: '.3', opacity: 0 }, { rotate: '200deg', scale: '.8', opacity: 1, offset: 0.3 }, { rotate: '720deg', scale: '.92', opacity: 1 }], { duration: quick ? 380 : 620, delay: i * 70, easing: 'cubic-bezier(.3,.7,.4,1)' })));
        await Promise.all(
          dice.map(async (d, i) => {
            await sleep(i * (quick ? 90 : 180));
            const num = d.el.querySelector('span') as HTMLElement;
            num.style.opacity = '1';
            void anim(num, [{ scale: '3', opacity: 0, filter: 'blur(4px)' }, { scale: '.9', opacity: 1, filter: 'none', offset: 0.55 }, { scale: '1.08', offset: 0.75 }, { scale: '1' }], { duration: 320, easing: 'ease-out' });
            await sleep(150);
            void anim(d.el, [{ scale: '1' }, { scale: '1.12' }, { scale: '1' }], { duration: 240 });
            document.querySelector('.table-root')?.animate([{ translate: '0 0' }, { translate: '-4px 2px' }, { translate: '3px -2px' }, { translate: '0 0' }], { duration: 220, composite: 'add' });
            if (d.kept) ring(stage, { x: d.x, y: c.y }, size * 1.8);
          }),
        );
      }
      for (const d of dice) if (!d.kept) d.el.classList.add('dropped');
      // natural 20 / natural 1 on a single d20
      if (r.sides === 20 && r.dice.length === 1 && (r.dice[0] === 20 || r.dice[0] === 1)) {
        const nat20 = r.dice[0] === 20;
        const tag = add(`dice-tag ${nat20 ? 'nat20' : 'nat1'}`, nat20 ? 'NATURAL 20' : 'NATURAL 1', c.x, c.y + size / 2 + 4);
        void anim(tag, [{ scale: '.4', opacity: 0 }, { scale: '1.15', opacity: 1, offset: 0.6 }, { scale: '1', opacity: 1 }], { duration: 300 });
        below += 22;
        if (nat20 && !still) {
          for (let i = 0; i < 14; i++) {
            const ray = add('dice-ray', '', c.x, c.y);
            ray.style.rotate = `${(i * 360) / 14}deg`;
            void anim(ray, [{ scale: '1 .2', opacity: 0 }, { scale: '1 1', opacity: 0.9, offset: 0.3 }, { scale: '1 1.3', opacity: 0 }], { duration: 900, delay: i * 15 });
          }
        } else if (!nat20) {
          dice[0]?.el.classList.add('cracked');
          if (!still) void anim(dice[0]!.el, [{ translate: '0 0' }, { translate: '-5px 2px' }, { translate: '5px -2px' }, { translate: '0 0' }], { duration: 260, composite: 'add' });
        }
      }
      const hit = bandFor(r.bands, r.total);
      if (r.bands && hit >= 0) {
        const rows = r.bands.slice(0, 6).map((b, i) => `<div class="${i === hit ? 'hit' : ''}"><b>${b.lo === b.hi ? b.lo : b.hi === Infinity ? `${b.lo}+` : `${b.lo}–${b.hi}`}</b>${html(b.text)}</div>`);
        add('dice-bands', rows.join(''), c.x, below - 4);
      } else if (all.length > 1 || r.mod) {
        add('dice-result', `${r.dropped.length ? 'Keeps ' : ''}${r.mod ? `${r.dice.join(' + ')} ${r.mod > 0 ? '+' : '−'} ${Math.abs(r.mod)} ` : ''}= ${r.total}`, c.x, below);
      }
    }

    await sleep(still ? (quick ? 1100 : 1900) : quick ? 700 : 1500);
    await (still ? Promise.resolve() : stage.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, fill: 'forwards' }).finished.catch(() => undefined));
    stage.remove();
    if (r.player) chip(L, r, color);
  }

  return <div className="dice-fx" ref={layer} aria-hidden="true" />;
}

function ring(stage: HTMLElement, at: { x: number; y: number }, size: number): void {
  const g = document.createElement('div');
  g.className = 'dice-ring';
  g.style.left = `${at.x}px`;
  g.style.top = `${at.y}px`;
  stage.appendChild(g);
  g.animate([{ width: '20px', height: '20px', opacity: 1 }, { width: `${size}px`, height: `${size}px`, opacity: 0 }], { duration: 520, easing: 'ease-out' }).finished.then(() => g.remove(), () => g.remove());
}

/** The last roll, kept for a few seconds by the roller's seat. */
function chip(L: HTMLElement, r: Roll, color: string): void {
  const seat = document.querySelector(`[data-player="${esc(r.player as PlayerId)}"]`);
  const box = seat?.getBoundingClientRect();
  if (!box || !box.width) return;
  L.querySelectorAll(`.dice-chip[data-p="${esc(r.player as PlayerId)}"]`).forEach((e) => e.remove());
  const d = document.createElement('div');
  d.className = 'dice-chip';
  d.dataset.p = r.player as string;
  d.style.setProperty('--c', color);
  d.style.left = `${box.left + box.width / 2}px`;
  d.style.top = `${box.top + 8}px`;
  const face = r.coin?.face ? (r.coin.face === 'heads' ? 'Heads' : 'Tails') : r.coin?.won !== undefined ? (r.coin.won ? 'Won flip' : 'Lost flip') : '';
  d.innerHTML = r.kind === 'coin' ? `<i></i>${face}` : `<svg viewBox="0 0 100 100" aria-hidden="true"><g>${dieShape(r.sides)}</g></svg>${r.total}`;
  d.title = r.kind === 'coin' ? 'Last coin flip' : `Last roll: d${r.sides}`;
  L.appendChild(d);
  d.animate([{ scale: '1.6', opacity: 0 }, { scale: '1', opacity: 1 }], { duration: 240, easing: 'ease-out' });
  setTimeout(() => {
    d.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 400, fill: 'forwards' }).finished.then(() => d.remove(), () => d.remove());
  }, 7000);
}
