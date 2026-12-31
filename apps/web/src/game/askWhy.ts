// Reason for a choice, in words
import type { AskWhy, Decision, GameView } from '@commandery/shared';

export interface WhyLine {
  before: string;
  name: string;
  after: string;
  because?: string;
  /** What the card says */
  text?: string;
}

const letters = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export function whyText(why: AskWhy, title: string): string | undefined {
  // Rite of Replication
  const lines = why.text?.replace(/\s*\([^()]*\)/g, '').split('\n').map((l) => l.trim()).filter(Boolean) ?? [];
  const does = (l: string): boolean => l.endsWith('.');
  const text = [...lines.filter(does), ...lines.filter((l) => !does(l))].join('\n').replace(/^(Equip|Fortify|Reconfigure|Scavenge) ([\dWUBRGCX ]+)$/, (_m, k: string, c: string) => `${k} ${c.trim().split(' ').map((s) => `{${s}}`).join('')}`).trim();
  if (!text) return undefined;
  return letters(title).includes(letters(text)) ? undefined : text;
}

export function whyLine(v: GameView, d: Decision, title: string): WhyLine | null {
  const w = d.why;
  if (!w) return null;
  if ((d.kind === 'payMana' && title.includes(w.name) && !w.because) || (d.kind === 'chooseOption' && d.purpose === 'storeCounter')) return null;
  const mine = !w.by || w.by === v.you;
  const theirs = mine ? '' : `${v.players.find((p) => p.id === w.by)?.name ?? 'Your opponent'}'s `;
  const say = ((): [string, string] => {
    switch (w.stage) {
      case 'casting': return [mine ? "You're casting " : `For ${theirs}`, ''];
      case 'using': return [mine ? "You're using " : `For ${theirs}`, ''];
      case 'trigger': return [theirs, ' triggered'];
      case 'entering': return [theirs, ' is entering the battlefield'];
      case 'resolving': return [theirs, w.kind === 'spell' ? ' is resolving' : w.kind === 'triggered' ? "'s trigger is resolving" : "'s ability is resolving"];
      default: return [`For ${theirs}`, ''];
    }
  })();
  const plain = d.kind === 'payMana' || (d.kind === 'chooseOption' && d.purpose === 'commanderZone');
  const text = plain ? undefined : whyText(w, title);
  return { before: say[0], name: w.name, after: say[1], ...(w.because ? { because: w.because } : {}), ...(text ? { text } : {}) };
}
