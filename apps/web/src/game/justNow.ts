import { useEffect, useRef, useState } from 'react';
import type { GameView, PlayerId } from '@commandery/shared';
import { whyLeft } from './scenes';
import { bare, nameList, who } from './stackGroups';

export interface News {
  key: string;
  player?: PlayerId;
  /** What it counts, by name. */
  n: Record<string, number>;
  names: string[];
}

const DAMAGE = /^(?:First-strike combat damage|Combat damage): (.*?)\.(?: Life: .*)?$/;
const sum = (n: Record<string, number>) => Object.values(n).reduce((a, x) => a + x, 0);

export function newsBetween(v: GameView, after: number, prev?: GameView): News[] {
  const out = new Map<string, News>();
  const add = (key: string, player: PlayerId | undefined, count: string, by = 1, name?: string) => {
    const x = out.get(key) ?? { key, player, n: {}, names: [] };
    x.n[count] = (x.n[count] ?? 0) + by;
    if (name) x.names.push(name);
    out.set(key, x);
  };
  const playerOf = (name: string) => v.players.find((p) => p.name === name)?.id;
  for (const e of v.log) {
    if (e.seq <= after || e.kind === 'chat' || e.kind === 'private') continue;
    const id = (s: string) => /^\[\[(o\d+)\]\]$/.exec(s.trim())?.[1];
    const nameOf = (s: string) => { const o = id(s); return bare(o ? (e.refs?.[o]?.name ?? v.objects[o]?.name ?? 'a card') : s.trim()); };
    let m: RegExpExecArray | null;
    if ((m = /^(\[\[o\d+\]\]) explores and reveals (.+)\.$/.exec(e.text))) {
      const card = v.objects[id(m[2]!) ?? ''];
      add(`explore:${v.objects[id(m[1]!)!]?.controller ?? v.activePlayer}`, v.objects[id(m[1]!)!]?.controller ?? v.activePlayer, card?.types ? (card.types.includes('land') ? 'land' : 'other') : 'unknown');
    } else if ((m = /^(\[\[o\d+\]\]) triggers: /.exec(e.text))) {
      add(`trigger:${id(m[1]!)}`, undefined, 'times', 1, nameOf(m[1]!));
    } else if ((m = DAMAGE.exec(e.text))) {
      add('combat', undefined, 'steps', 0);
      for (const part of m[1]!.split('; ')) {
        const d = /^(.+) deals (\d+) to (.+)$/.exec(part);
        const p = d && playerOf(d[3]!);
        if (d && p) add('combat', undefined, p, Number(d[2]));
      }
    } else if ((m = /^(\[\[o\d+\]\]) dies\.?$/.exec(e.text))) {
      add('died', undefined, 'cards', 1, nameOf(m[1]!));
    } else if ((m = /^Survived, indestructible(?: from (.+?))?: (.+)\.$/.exec(e.text))) {
      const from = m[1] ? nameList(m[1].split(' and ').map(nameOf)) : '';
      for (const x of m[2]!.matchAll(/(\[\[o\d+\]\])(?: ×(\d+))?/g)) for (let i = 0; i < Number(x[2] ?? 1); i++) add(`survived:${from}`, undefined, 'cards', 1, nameOf(x[1]!));
    } else if ((m = /^Nothing can attack: (.+)\.$/.exec(e.text))) {
      add(`noattack:${e.seq}`, undefined, 'times', 1, m[1]!.replace(/\[\[o\d+\]\]/g, nameOf));
    } else if ((m = /^(\[\[o\d+\]\]) deals no damage( with its second strike)?: it was blocked/.exec(e.text))) {
      add(`nohit:${m[2] ? 'second' : ''}:${id(m[1]!)}`, undefined, 'times', 1, nameOf(m[1]!));
    } else if ((m = /^(.+?) deals (\d+) damage to (.+?)\.$/.exec(e.text))) {
      add(`hit:${nameOf(m[1]!)}`, undefined, playerOf(m[3]!) ?? nameOf(m[3]!), Number(m[2]), nameOf(m[1]!));
    } else if ((m = /^(.+?) puts (\[\[o\d+\]\]) onto the battlefield\b/.exec(e.text)) && playerOf(m[1]!)) {
      add(`put:${playerOf(m[1]!)}`, playerOf(m[1]!), 'cards');
    } else if ((m = /^(.+?) draws (\d+) cards?\b/.exec(e.text)) && playerOf(m[1]!)) {
      add(`draw:${playerOf(m[1]!)}`, playerOf(m[1]!), 'cards', Number(m[2]));
    }
  }
  if (prev) {
    const died = out.get('died');
    for (const [oid, w] of whyLeft(prev, v)) {
      const name = bare(prev.objects[oid]?.name ?? 'a card');
      if (!w.item || w.verb === 'Sacrificed') continue;
      add(`gone:${w.verb}:${w.by}`, undefined, 'cards', 1, name);
      const i = died?.names.indexOf(name) ?? -1;
      if (died && i >= 0) { died.names.splice(i, 1); died.n.cards!--; if (!died.n.cards) out.delete('died'); }
    }
  }
  if (out.has('died') && !sum(out.get('combat')?.n ?? { x: 1 })) out.delete('combat');
  return [...out.values()];
}

const LEAST: Record<string, number> = { trigger: 2, put: 2, draw: 3 };
export const worthSaying = (x: News): boolean => sum(x.n) >= (LEAST[x.key.split(':')[0]!] ?? 0);

function counted(all: string[]): string {
  const by = new Map<string, number>();
  for (const n of all) by.set(n, (by.get(n) ?? 0) + 1);
  const names = [...by].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n));
  return names.length > 3 ? `${names.slice(0, 2).join(', ')} and ${all.length - names.slice(0, 2).reduce((a, _, i) => a + [...by.values()][i]!, 0)} more` : nameList(names);
}

/** The line for it */
export function newsText(v: GameView, x: News): { subject: string; rest: string } {
  const [kind] = x.key.split(':');
  const total = sum(x.n);
  const subject = x.player ? who(v, x.player) : '';
  const cards = (n: number) => `${n} card${n === 1 ? '' : 's'}`;
  switch (kind) {
    case 'explore': {
      const { land = 0, other = 0, unknown = 0 } = x.n;
      const parts = [land && `${land} land${land === 1 ? '' : 's'}`, other && cards(other).replace('card', 'nonland card')].filter(Boolean) as string[];
      return { subject, rest: `explored ${total === 1 ? 'once' : `${total} times`}${unknown || !parts.length ? '' : `: ${parts.join(', ')}`}` };
    }
    case 'trigger':
      return { subject: '', rest: `${x.names[0]} triggered ${total} times` };
    case 'combat': {
      const hit = v.players.filter((p) => x.n[p.id]);
      return { subject: '', rest: hit.length ? `${nameList(hit.map((p) => `${who(v, p.id)} took ${x.n[p.id]}`))} combat damage` : 'No player took combat damage' };
    }
    case 'died':
      return { subject: '', rest: `${counted(x.names)} died` };
    case 'gone': {
      const [, verb, ...by] = x.key.split(':');
      return { subject: '', rest: `${by.join(':')} ${verb!.toLowerCase()} ${counted(x.names)}` };
    }
    case 'survived': {
      const from = x.key.slice('survived:'.length);
      return { subject: '', rest: `${new Set(x.names).size > 1 ? cards(total) : counted(x.names)} survived: indestructible${from && ` from ${from}`}` };
    }
    case 'noattack':
      return { subject: '', rest: `Nothing can attack: ${x.names[0]}` };
    case 'nohit':
      return { subject: '', rest: `${x.names[0]}${x.key.startsWith('nohit:second') ? '’s second strike' : ''} hit nothing: blocked, no blocker left, no trample` };
    case 'hit': {
      const to = Object.keys(x.n);
      const name = (k: string) => (v.players.some((p) => p.id === k) ? (k === v.you ? 'you' : who(v, k)) : k);
      return { subject: '', rest: `${x.names[0]} dealt ${total} damage${to.length === 1 ? ` to ${name(to[0]!)}` : ` across ${to.length} targets`}` };
    }
    case 'put':
      return { subject, rest: `put ${cards(total)} onto the battlefield` };
    default:
      return { subject, rest: `drew ${cards(total)}` };
  }
}

export function foldNews(list: News[], more: News[]): News[] {
  const out = [...list];
  for (const x of more) {
    const i = out.findIndex((y) => y.key === x.key);
    if (i < 0) out.push(x);
    else {
      const n = { ...out[i]!.n };
      for (const [k, c] of Object.entries(x.n)) n[k] = (n[k] ?? 0) + c;
      out[i] = { ...out[i]!, n, names: [...out[i]!.names, ...x.names] };
    }
  }
  return out;
}

export const EACH_MS = 1900;
const LAST_MS = 5000;
const MAX_WAITING = 4;

export function useJustNow(v: GameView): News | null {
  const seen = useRef<{ game: string; seq: number; step: string; view: GameView } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = useRef<{ x: News; at: number; grew: number } | null>(null);
  const waiting = useRef<News[]>([]);
  const [now, setNow] = useState<News | null>(null);
  useEffect(() => {
    const before = seen.current;
    const step = `${v.turn}:${v.step}`;
    seen.current = { game: v.gameId, seq: v.log.at(-1)?.seq ?? 0, step, view: v };
    if (!before || before.game !== v.gameId || v.status !== 'playing') return;
    if (before.step !== step) waiting.current = waiting.current.filter(worthSaying);
    const fresh = newsBetween(v, before.seq, before.view).filter((x) => !v.stack.some((it) => x.key === `trigger:${it.sourceId}`));
    if (!fresh.length) return;
    const on = shown.current;
    if (on && fresh.some((x) => x.key === on.x.key)) {
      on.x = foldNews([on.x], fresh.filter((x) => x.key === on.x.key))[0]!;
      on.grew = Date.now();
      setNow(on.x);
    }
    waiting.current = foldNews(waiting.current, fresh.filter((x) => x.key !== on?.x.key));
    const loud = waiting.current.filter(worthSaying);
    if (loud.length > MAX_WAITING) waiting.current = waiting.current.filter((x) => !loud.slice(0, -MAX_WAITING).includes(x));
    const go = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      const next = waiting.current.find(worthSaying);
      const t = Date.now();
      const until = !shown.current ? 0 : next ? shown.current.at + EACH_MS : shown.current.grew + LAST_MS;
      if (t >= until) {
        shown.current = next ? { x: next, at: t, grew: t } : null;
        waiting.current = waiting.current.filter((x) => x !== next);
        setNow(next ?? null);
        if (next) timer.current = setTimeout(go, waiting.current.some(worthSaying) ? EACH_MS : LAST_MS);
      } else timer.current = setTimeout(go, until - t);
    };
    go();
  }, [v]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return now;
}
