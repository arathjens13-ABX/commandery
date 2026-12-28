// Plays what happens in the game in the action style the player picked (Settings, "Action style"). It turns each update into
// scenes (scenes.ts), tells the board's own motion what to leave out (action/claims.ts) and lets the style play them.
// Drawn before BoardMotion and HitFx, because they read those claims in the same update.
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { CardView, GameView } from '@commandery/shared';
import type { CardDisplay } from '../components/CardFrame';
import { useSettings } from '../lib/settings';
import { placesBefore } from './BoardMotion';
import { seatColor } from './LaneTable';
import { chargesBetween } from './boardFlow';
import { clearClaims } from './action/claims';
import { Director, type Beat } from './action/director';
import { Art, ChainStrip, LaneStrip, type LaneState } from './action/LaneStrip';
import { NEEDS_ART, SHOWS_CHAIN, STYLES } from './action/styles';
import { chainLength, chainNext, chainOver, scenesBetween, type Chain } from './scenes';
import { who } from './stackGroups';

/** How long a finished chain stays readable. */
const CHAIN_STAYS = 2200;

/** The cards whose large picture or art may be needed next: those fighting or able to block, what is on the stack and what it is aimed at. */
function soon(v: GameView): CardView[] {
  const ids = new Set<string>();
  for (const a of v.combat?.attackers ?? []) {
    ids.add(a.id);
    const side = a.target.kind === 'player' ? a.target.id : v.objects[a.target.id]?.controller;
    for (const o of Object.values(v.objects)) if (o.zone === 'battlefield' && o.controller === side && !o.tapped && o.types?.includes('creature')) ids.add(o.id);
  }
  for (const s of v.stack) for (const id of [s.sourceId, ...s.targets.map((t) => t.id)]) if (id) ids.add(id);
  return [...ids].slice(0, 16).flatMap((id) => v.objects[id] ?? []);
}

interface Mount { key: number; el: HTMLElement; o?: CardView; art?: boolean }
let mounted = 0;

export function ActionFx({ view, on, render, cardOf }: { view: GameView; on: boolean; render(o: CardView): ReactNode; cardOf(o: CardView): CardDisplay }) {
  const saved = useSettings((s) => s.actionStyle);
  const name = STYLES[saved] ? saved : 'mix';
  const layer = useRef<HTMLDivElement>(null);
  const dir = useRef<Director | null>(null);
  const prev = useRef<GameView | null>(null);
  const [mounts, setMounts] = useState<Mount[]>([]);
  const [lane, setLane] = useState<LaneState | null>(null);
  const [chain, setChain] = useState<Chain | null>(null);
  const chainNow = useRef<Chain | null>(null);

  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = view;
    clearClaims();
    if (!on || !layer.current) {
      dir.current?.clear();
      chainNow.current = null;
      setChain(null);
      return;
    }
    dir.current ??= new Director(layer.current, {
      mountCard: (o, el) => { el.dataset.card = o.id; setMounts((m) => [...m, { key: ++mounted, o, el }]); },
      mountArt: (o, el) => setMounts((m) => [...m, { key: ++mounted, o, el, art: true }]),
      unmount: (el) => setMounts((m) => (m.some((x) => el.contains(x.el)) ? m.filter((x) => !el.contains(x.el)) : m)),
      lane: setLane,
    }, STYLES[name]);
    const d = dir.current;
    if (d.style !== STYLES[name]) { d.clear(); d.style = STYLES[name]; }
    if (!before || before.gameId !== view.gameId) { d.clear(); chainNow.current = null; setChain(null); return; }
    if (before === view) return;

    const was = chainNow.current;
    const next = chainNext(was, before, view);
    chainNow.current = next;
    if (next && chainLength(next) > 1) setChain(next);
    else setChain((c) => (c && !chainOver(c) ? null : c));

    const beats: Beat[] = [...scenesBetween(before, view)];
    const charges = chargesBetween(before, view);
    if (charges.length) {
      const attacks = charges.map((c) => {
        const p = c.target.kind === 'player' ? view.players.find((x) => x.id === c.target.id) : undefined;
        const o = view.objects[c.target.id];
        return { attacker: view.objects[c.id]!, to: p ? who(view, p.id) : (o?.name ?? 'a permanent'), card: p ? Object.values(view.objects).find((x) => x.isCommander && x.owner === p.id) : o, life: p?.life, color: seatColor(view, p?.id ?? o?.controller) };
      });
      beats.push({ kind: 'attack', attacks });
    }
    for (const s of next?.steps ?? []) {
      const old = was?.steps.find((x) => x.key === s.key);
      if (s.done > (old?.done ?? 0)) beats.push({ kind: 'step', step: s, total: chainLength(next!), past: next!.steps.filter((x) => x !== s && x.done > 0).reverse(), view });
    }
    const plays = beats.filter((b) => d.style[b.kind]);
    for (const b of plays) d.style.claim?.(b);
    d.push(plays, view, placesBefore());
  }, [view, on, name]);

  // a finished chain stays for a moment, then goes
  useEffect(() => {
    if (!chain || !chainOver(chain)) return;
    const t = setTimeout(() => setChain(null), CHAIN_STAYS);
    return () => clearTimeout(t);
  }, [chain]);

  // a tap or a key means the player has seen enough. It is never swallowed: the table under it still gets it.
  useEffect(() => {
    if (!on) return;
    const skip = () => { if (dir.current && (dir.current.playing || dir.current.isStanding)) dir.current.skip(); };
    window.addEventListener('pointerdown', skip, true);
    window.addEventListener('keydown', skip, true);
    return () => { window.removeEventListener('pointerdown', skip, true); window.removeEventListener('keydown', skip, true); };
  }, [on]);
  useEffect(() => () => { dir.current?.clear(); dir.current = null; clearClaims(); }, []);

  // the strip would cover cards the player is asked to pick
  const asks = view.pending?.mine ? view.pending.decision.kind : null;
  const inTheWay = asks === 'chooseTargets' || asks === 'declareAttackers' || asks === 'declareBlockers' || asks === 'chooseCards';
  const strip = !on ? null : lane ? <LaneStrip s={lane} cardOf={cardOf} /> : chain && SHOWS_CHAIN[name] && !inTheWay ? <ChainStrip c={chain} v={view} cardOf={cardOf} /> : null;
  // it opens out of the middle bar; on a phone, out of the bar at the top
  const bar = strip && document.querySelector('.nx-now, .ph-head');
  return (
    <>
      <div className="ax-layer" ref={layer} data-style={on ? name : 'none'} aria-hidden />
      {on && <div className="ax-soon" aria-hidden>{soon(view).map((o) => <Fragment key={o.id}>{NEEDS_ART.has(name) && <Art o={o} cardOf={cardOf} />}{render(o)}</Fragment>)}</div>}
      {strip && bar && createPortal(strip, bar)}
      {mounts.map((m) => createPortal(m.art || !m.o ? <Art o={m.o} cardOf={cardOf} /> : <>{render(m.o)}<svg className="bm-crack" viewBox="0 0 50 70" preserveAspectRatio="none"><path d="M8 4 L22 26 L16 38 L30 52 L26 66 M22 26 L40 20 M30 52 L44 58 M16 38 L5 44" /></svg></>, m.el, m.key))}
    </>
  );
}
