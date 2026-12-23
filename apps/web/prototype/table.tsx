// Plays recorded engine games through the real GameTable, with today's layout or the proposed one.
// Everything is set in the hash: #scene=4p&ui=next&i=8 ; the viewer page drives it with postMessage, tests with window.__proto.
import { useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { CardView, GameView, LogEntry } from '@commandery/shared';
import '../src/styles/fonts.css';
import '../src/styles/themes.css';
import '../src/styles/global.css';
import '../src/styles/skin.css';
import '../src/styles/table.css';
import '../src/styles/wartable.css';
import '../src/styles/nexttable.css';
import { LocalService, setCardService } from '../src/cards/service';
import { useCardCache } from '../src/cards/store';
import { GameTable } from '../src/game/GameTable';
import { PreviewHost } from '../src/components/Preview';
import { DialogHost, MenuHost } from '../src/components/Dialogs';
import { useSettings } from '../src/lib/settings';
import { installOffline } from './art';
import { talkUpTo } from './scenes';

interface Scene { name: string; pool: CardView[]; log: LogEntry[]; frames: { src: number; last: number; v: GameView & { objects: unknown } }[] }
const q = new URLSearchParams(location.hash.slice(1));
const get = async <T,>(f: string): Promise<T> => (await fetch(new URL(`data/${f}`, document.baseURI))).json() as Promise<T>;

function Player({ scene }: { scene: Scene }) {
  const [i, setI] = useState(Math.min(Number(q.get('i') ?? 0), scene.frames.length - 1));
  const [said, setSaid] = useState<{ from: string; text: string; ts: number }[]>([]);
  useEffect(() => {
    const api = { count: scene.frames.length, set: setI, srcs: scene.frames.map((f) => f.src) };
    (window as never as { __proto: unknown }).__proto = api;
    const h = (e: MessageEvent) => { if (e.source === parent && typeof e.data?.frame === 'number') setI(Math.max(0, Math.min(scene.frames.length - 1, e.data.frame))); };
    addEventListener('message', h);
    if (parent !== window) parent.postMessage({ ready: scene.name, srcs: api.srcs }, '*');
    return () => removeEventListener('message', h);
  }, [scene]);
  useEffect(() => { if (parent !== window) parent.postMessage({ at: i }, '*'); }, [i]);
  const f = scene.frames[i]!;
  const view = useMemo(() => {
    const objects: Record<string, CardView> = {};
    for (const [id, k] of Object.entries(f.v.objects as never as Record<string, number>)) objects[id] = scene.pool[k]!;
    return { ...f.v, objects, log: scene.log.filter((e) => e.seq <= f.last).slice(-200) } as GameView;
  }, [f, scene]);
  const chat = useMemo(() => [...talkUpTo(scene.name, f.src).map((l) => ({ ...l, seq: scene.frames.find((x) => x.src >= l.src)?.last ?? 0 })), ...said], [f, scene, said]);
  const ui = q.get('ui') ?? 'today';
  useEffect(() => {
    // "Let all N resolve": skip to the frame where that many items have left the stack
    const h = (e: Event) => setI((n) => { const want = scene.frames[n]!.v.stack.length - (e as CustomEvent<number>).detail; for (let k = n + 1; k < scene.frames.length; k++) if (scene.frames[k]!.v.stack.length <= want) return k; return n; });
    addEventListener('nx-resolve', h);
    return () => removeEventListener('nx-resolve', h);
  }, [scene]);
  return <GameTable layout={ui === 'next' ? 'next' : ui === 'center' ? 'next-center' : 'classic'} view={view} log={view.log} rated={false} onInput={() => setI((n) => Math.min(n + 1, scene.frames.length - 1))} chatLines={chat} onChat={(text) => setSaid((s) => [...s, { from: 'Avery', text, ts: Date.now() }])} />;
}

void (async () => {
  const [scene, cards, tokens] = await Promise.all([get<Scene>(`scene-${q.get('scene') ?? '4p'}.json`), get<never[]>('cards.json'), get<never[]>('tokens.json')]);
  installOffline(cards, tokens);
  setCardService(new LocalService(cards, 'prototype'));
  useCardCache.getState().put(cards);
  try { if (q.get('drawer')) localStorage.setItem('wt-drawer', q.get('drawer')!); } catch { /* no storage */ }
  useSettings.setState({ tableTheme: (q.get('theme') as never) ?? 'starfall' });
  createRoot(document.getElementById('root')!).render(<><Player scene={scene} /><PreviewHost /><MenuHost /><DialogHost /></>);
})();
