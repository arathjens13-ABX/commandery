// The tools every action style is made of: a clock that can run faster or be skipped, things that move, and the sparks,
// numbers and rings around them. Everything is drawn on one layer over the table and never holds up the game.

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
export interface Pt { x: number; y: number }
export interface Box extends Pt { w: number; h: number }
export const mid = (r: Box): Pt => ({ x: r.x + r.w / 2, y: r.y + r.h / 2 });

export const EASE = { out: 'cubic-bezier(.2,.8,.2,1)', in: 'cubic-bezier(.6,0,.9,.4)', io: 'cubic-bezier(.5,0,.2,1)', back: 'cubic-bezier(.3,1.5,.5,1)', lin: 'linear' };

/** One run of a scene. Its clock can be sped up, and skipping it ends everything on it at once. */
export class Show {
  rate = 1;
  over = false;
  private anims = new Set<Animation>();
  private waits = new Set<() => void>();
  constructor(readonly layer: HTMLElement) {}

  wait(ms: number): Promise<void> {
    if (this.over) return Promise.resolve();
    return new Promise((done) => {
      const end = () => { clearTimeout(t); this.waits.delete(end); done(); };
      const t = setTimeout(end, ms / this.rate);
      this.waits.add(end);
    });
  }
  /** Plays keyframes; resolves when they are done, or right away once the scene is skipped. */
  play(el: Element, frames: Keyframe[], ms: number, opts: KeyframeAnimationOptions = {}): Promise<void> {
    if (this.over) return Promise.resolve();
    const a = el.animate(frames, { duration: ms, easing: EASE.out, ...opts });
    a.playbackRate = this.rate;
    this.anims.add(a);
    const end = () => void this.anims.delete(a);
    return a.finished.then(end, end);
  }
  skip(): void {
    this.over = true;
    for (const a of [...this.anims]) a.finish();
    for (const w of [...this.waits]) w();
  }
  speed(rate: number): void {
    this.rate = rate;
    for (const a of this.anims) a.playbackRate = rate;
  }

  add(cls: string, at: Pt, text = '', parent: Element = this.layer): HTMLDivElement {
    const d = document.createElement('div');
    d.className = cls;
    d.style.left = `${at.x}px`;
    d.style.top = `${at.y}px`;
    d.textContent = text;
    parent.appendChild(d);
    return d;
  }
  /** Something short that removes itself. Not waited for by most scenes. */
  async flash(d: HTMLElement, frames: Keyframe[], ms: number, opts?: KeyframeAnimationOptions): Promise<void> {
    await this.play(d, frames, ms, opts);
    d.remove();
  }
  ring(at: Pt, color: string, size = 150, ms = 460): void {
    const r = this.add('ax-ring', at);
    r.style.borderColor = color;
    void this.flash(r, [{ width: '10px', height: '10px', opacity: 1 }, { width: `${size}px`, height: `${size}px`, opacity: 0 }], ms);
  }
  sparks(at: Pt, color: string, n = 16, reach = 90): void {
    for (let i = 0; i < n; i++) {
      const s = this.add('ax-spark', at);
      s.style.setProperty('--c', color);
      const an = (i / n) * Math.PI * 2 + Math.random() * 0.5;
      const d = reach * (0.5 + Math.random() * 0.6);
      void this.flash(s, [{ transform: 'none', opacity: 1 }, { transform: `translate(${Math.cos(an) * d}px, ${Math.sin(an) * d}px) scale(.3)`, opacity: 0 }], 420 + Math.random() * 200, { easing: 'cubic-bezier(.1,.8,.3,1)' });
    }
  }
  number(at: Pt, text: string, cls = ''): void {
    const f = this.add(`hit-num hit-num-big ax-num ${cls}`, at, text);
    void this.flash(f, [
      { opacity: 0, transform: 'scale(2.2)' }, { opacity: 1, transform: 'scale(.92)', offset: 0.12 }, { opacity: 1, transform: 'none', offset: 0.22 },
      { opacity: 1, transform: 'translateY(-10px)', offset: 0.78 }, { opacity: 0, transform: 'translateY(-26px)' },
    ], 1150);
  }
  /** A short line under or over a card, such as "Exiled by Swords to Plowshares". */
  tag(at: Pt, text: string, ms = 2200): void {
    const t = this.add('ax-why', at, text);
    // kept inside the window: long names near the edge
    const half = t.offsetWidth / 2 + 8;
    t.style.left = `${Math.min(Math.max(at.x, half), innerWidth - half)}px`;
    void this.flash(t, [{ opacity: 0, transform: 'translateY(6px)' }, { opacity: 1, transform: 'none', offset: 0.08 }, { opacity: 1, offset: 0.85 }, { opacity: 0 }], ms);
  }
}

interface Pose { x: number; y: number; s: number; rot: number; op: number }
/** Something with a place on the layer that moves from pose to pose. (x, y) is its middle. */
export class Actor implements Pose {
  x = 0; y = 0; s = 1; rot = 0; op = 1;
  constructor(readonly show: Show, readonly el: HTMLElement, readonly w: number, readonly h: number, pose: Partial<Pose> = {}) {
    el.style.width = `${w}px`;
    el.style.height = `${h}px`;
    Object.assign(this, pose);
    this.put();
  }
  private css(): Keyframe {
    return { transform: `translate(${this.x - this.w / 2}px, ${this.y - this.h / 2}px) rotate(${this.rot}deg) scale(${this.s})`, opacity: this.op };
  }
  private put(): void {
    Object.assign(this.el.style, this.css());
  }
  get at(): Pt { return { x: this.x, y: this.y }; }
  to(pose: Partial<Pose>, ms: number, easing: string = EASE.out, show = this.show): Promise<void> {
    const from = this.css();
    Object.assign(this, pose);
    this.put();
    return show.play(this.el, [from, this.css()], ms, { easing });
  }
}
