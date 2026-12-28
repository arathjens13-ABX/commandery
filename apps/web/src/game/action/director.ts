import type { CardView, GameView, ObjectId } from '@commandery/shared';
import { findEl, pileSelector, rectOf, tileEl } from '../BoardMotion';
import type { Exit } from '../boardFlow';
import type { Scene, Step } from '../scenes';
import { Fx } from './fx';
import { land, landAll } from './claims';
import { Actor, mid, Show, type Box, type Pt } from './show';
import type { LaneState } from './LaneStrip';

type Places = ReadonlyMap<ObjectId, Box & { chip?: boolean }>;
export type Beat = Scene | { kind: 'attack'; attacks: { attacker: CardView; to: string; card?: CardView; life?: number; color: string }[] } | { kind: 'step'; step: Step; total: number; past: Step[]; view: GameView };
interface Job { beat: Beat; before: Places; view: GameView }

export interface StyleScenes {
  attack?(d: Director, b: Extract<Beat, { kind: 'attack' }>): Promise<void>;
  block?(d: Director, b: Extract<Beat, { kind: 'block' }>): Promise<void>;
  damage?(d: Director, b: Extract<Beat, { kind: 'damage' }>): Promise<void>;
  strike?(d: Director, b: Extract<Beat, { kind: 'strike' }>): Promise<void>;
  removal?(d: Director, b: Extract<Beat, { kind: 'removal' }>): Promise<void>;
  step?(d: Director, b: Extract<Beat, { kind: 'step' }>): Promise<void>;
  claim?(b: Beat): void;
  rest?(d: Director): Promise<void>;
  hold?: number;
}

export interface Hands {
  mountCard(o: CardView, el: HTMLElement): void;
  mountArt(o: CardView | undefined, el: HTMLElement): void;
  unmount(el: HTMLElement): void;
  lane(s: LaneState | null): void;
}

const MOST_WAITING = 4;
const QUICK = 350;

export class Director {
  show: Show;
  readonly fx: Fx;
  view!: GameView;
  before: Places = new Map();
  standing: { fights: Map<ObjectId, Actor[]>; extra: HTMLElement[] } = { fights: new Map(), extra: [] };
  stage: { el: HTMLElement; close(): Promise<void> } | null = null;
  private queue: Job[] = [];
  private busy = false;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  private hiding = new Set<ObjectId>();
  private hideStyle = document.createElement('style');
  private life = 0;

  constructor(readonly layer: HTMLElement, readonly hands: Hands, public style: StyleScenes) {
    this.show = new Show(layer);
    this.fx = new Fx(layer, () => this.show.pace);
    layer.appendChild(this.hideStyle);
  }

  push(beats: Beat[], view: GameView, before: Places): void {
    this.view = view;
    for (const beat of beats) {
      const same = beat.kind === 'step' ? this.queue.findIndex((j) => j.beat.kind === 'step' && j.beat.step.key === beat.step.key) : -1;
      if (same >= 0) this.queue[same] = { beat, before, view };
      else this.queue.push({ beat, before, view });
    }
    while (this.queue.length > MOST_WAITING) {
      const late = this.queue.shift()!.beat;
      if (late.kind === 'strike') for (const s of late.strikes) for (const h of s.hits) land(h.attacker.id);
    }
    this.show.speed(this.pace());
    if (this.queue.length) void this.run();
    else if (this.isStanding && !this.busy && (!view.combat || this.covers())) this.settle(view.combat ? QUICK : 0);
  }
  private pace(): number {
    return Math.min(2.5, 1 + this.queue.length * 0.5);
  }
  get isStanding(): boolean { return this.standing.fights.size > 0 || !!this.stage; }
  get playing(): boolean { return this.busy; }

  private async run(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    const life = this.life;
    while (this.queue.length && life === this.life) {
      const job = this.queue.shift()!;
      this.unhold();
      this.before = job.before;
      this.show.over = false;
      this.show.speed(this.pace());
      try {
        await (this.style[job.beat.kind] as ((d: Director, b: Beat) => Promise<void>) | undefined)?.(this, job.beat);
      } catch (e) {
        console.error('action style', e);
        this.clear();
      }
      if (life !== this.life) return;
      if (this.isStanding && !this.queue.length) this.settle(!this.view.combat ? 0 : this.covers() ? QUICK : this.style.hold ?? 1500);
    }
    this.busy = false;
  }
  private covers(): boolean {
    const p = this.view.pending;
    return !!p?.mine && p.decision.kind !== 'priority' && this.room().phone;
  }
  private unhold(): void {
    if (this.holdTimer) clearTimeout(this.holdTimer);
    this.holdTimer = null;
  }
  private settle(ms: number): void {
    this.unhold();
    this.holdTimer = setTimeout(() => {
      this.holdTimer = null;
      if (!this.busy) void this.style.rest?.(this).catch(() => this.clear());
    }, ms);
  }
  skip(): void {
    this.queue = [];
    this.show.skip();
    this.fx.clear();
    landAll();
    if (this.isStanding && !this.busy) this.settle(0);
  }
  /** Everything off the layer at once */
  clear(): void {
    this.life++;
    this.busy = false;
    this.unhold();
    this.queue = [];
    this.show.skip();
    this.show = new Show(this.layer);
    this.fx.clear();
    landAll();
    for (const el of [...this.layer.children]) if (el !== this.hideStyle) this.remove(el as HTMLElement);
    this.standing = { fights: new Map(), extra: [] };
    this.stage = null;
    this.layer.style.transform = '';
    this.hiding.clear();
    this.drawHidden();
    this.hands.lane(null);
  }

  // ---------------------------------------------------------------- things on the layer ----
  room(): { box: Box; top: number; bottom: number; phone: boolean } {
    const phone = !!document.querySelector('.table-phone');
    const bar = rectOf(document.querySelector('.nx-now'));
    const board = rectOf(document.querySelector('.nx-boards'));
    if (!phone && bar && board) return { box: board, top: bar.y - 4, bottom: bar.y + bar.h + 4, phone };
    const head = rectOf(document.querySelector('.nx-bar'));
    const y = head ? head.y + head.h : innerHeight * 0.2;
    const c = y + (innerHeight - y) * 0.43;
    return { box: { x: 6, y, w: innerWidth - 12, h: innerHeight - y }, top: c - 10, bottom: c + 10, phone };
  }
  frame(): Box {
    const { box, phone } = this.room();
    return phone ? { ...box, h: Math.min(box.h * 0.55, 390) } : box;
  }
  place(o: CardView): Box {
    return rectOf(tileEl(o.id)) ?? this.before.get(o.id) ?? this.seat(o.controller);
  }
  seat(pid: string): Box {
    return rectOf(findEl(`[data-player="${CSS.escape(pid)}"]`)) ?? { x: innerWidth / 2 - 30, y: innerHeight / 2 - 40, w: 60, h: 80 };
  }
  pile(e: Pick<Exit, 'owner' | 'dest'>): Box | null {
    return rectOf(findEl(pileSelector(e.owner, e.dest, this.view.you)));
  }
  card(o: CardView, w: number, from: Box = this.place(o)): Actor {
    const el = this.show.add('ax-card', { x: 0, y: 0 });
    this.hands.mountCard(o, el);
    const turned = o.tapped && from.w > from.h;
    const m = mid(from);
    return new Actor(this.show, el, w, w * 1.4, { ...m, s: Math.max(0.2, (turned ? from.h : from.w) / w), rot: turned ? 90 : 0 });
  }
  remove(el: HTMLElement): void {
    this.hands.unmount(el); // with every card and picture inside it
    el.remove();
  }
  hide(id: ObjectId, on = true): void {
    if (on) this.hiding.add(id);
    else this.hiding.delete(id);
    this.drawHidden();
  }
  private drawHidden(): void {
    const lines = this.hiding.size ? '.combat-arrows{opacity:0}' : '';
    this.hideStyle.textContent = lines + [...this.hiding].filter((id) => /^[\w:.-]+$/.test(id)).map((id) => `.tile[data-id="${id}"]:not([data-members]){opacity:0 !important}`).join('');
  }
  middle(boxes: Pt[]): Pt {
    return { x: boxes.reduce((n, b) => n + b.x, 0) / boxes.length, y: boxes.reduce((n, b) => n + b.y, 0) / boxes.length };
  }
}
