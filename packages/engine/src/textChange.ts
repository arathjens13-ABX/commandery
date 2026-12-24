// Text-changing effects (612, layer 3): "replace all instances of one color word / basic land type / creature type with another"
// (Sleight of Mind, Magical Hack, Artificial Evolution, New Blood) and exchanged text boxes (Exchange of Words).
// The change is kept on the object and applied whenever its face is read (core.ts face); copies read the unchanged face, because
// text changes aren't copiable values.
import type { CardFace } from '@commandery/shared';
import type { GameObject, GameState } from './state.js';

export interface TextMod { from: string; to: string; eot?: boolean }

/** Params whose value names something in the card database rather than rules text. */
const FIXED = new Set(['TokenScript', 'NewName', 'Name', 'Names', 'Image', 'Execute', 'SubAbility', 'ReplaceWith']);

function swapWord(text: string, mod: TextMod, svars: Record<string, string>): string {
  // "nonBlack", "BlackSource", "black"; never part of a longer name (TrigBlack, b_1_1_black_rat)
  const re = new RegExp(`(?<![A-Za-z0-9_$])(non)?(${mod.from}|${mod.from.toLowerCase()})(?=Source\\b|(?![A-Za-z0-9_]))`, 'g');
  return text.replace(re, (all: string, non: string | undefined, word: string) => {
    if (svars[word] !== undefined) return all; // a reference to a script variable that happens to have this name
    return (non ?? '') + (word === mod.from ? mod.to : mod.to.toLowerCase());
  });
}

function deep<T>(v: T, mod: TextMod, svars: Record<string, string>, key?: string): T {
  if (typeof v === 'string') return (key && FIXED.has(key) ? v : swapWord(v, mod, svars)) as T;
  if (Array.isArray(v)) return v.map((x) => deep(x, mod, svars)) as T;
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x, mod, svars, k)])) as T;
  return v;
}

function applyMod(face: CardFace, mod: TextMod): CardFace {
  const d = <T>(v: T): T => deep(v, mod, face.svars);
  const svars = Object.fromEntries(Object.entries(face.svars).map(([k, v]) => [k, v.includes('TokenScript$')
    ? v.split(' | ').map((p) => (/^TokenScript\$/.test(p.trim()) ? p : swapWord(p, mod, face.svars))).join(' | ') : swapWord(v, mod, face.svars)]));
  return {
    ...face, types: { ...face.types, subtypes: face.types.subtypes.map((t) => (t === mod.from ? mod.to : t)) }, keywords: d(face.keywords),
    abilities: d(face.abilities), triggers: d(face.triggers), statics: d(face.statics), replacements: d(face.replacements), svars, oracle: d(face.oracle),
  };
}

// a changed face must stay the same object between reads: other caches are keyed by it
const cache = new WeakMap<CardFace, Map<string, CardFace>>();
function memo(face: CardFace, key: string, make: () => CardFace): CardFace {
  let m = cache.get(face);
  if (!m) cache.set(face, (m = new Map()));
  let r = m.get(key);
  if (!r) m.set(key, (r = make()));
  return r;
}

/** `face` with the text changes this object has. */
export function changedFace(s: GameState, o: GameObject, face: CardFace): CardFace {
  let f = face;
  const box = o.textBox;
  if (box && s.objects[box.source]?.zone === 'battlefield') {
    const from = box.face;
    f = memo(f, `box:${box.source}:${from.name}`, () => ({ ...face, keywords: from.keywords, abilities: from.abilities, triggers: from.triggers, statics: from.statics, replacements: from.replacements, svars: from.svars, oracle: from.oracle }));
  }
  for (const m of o.textMods ?? []) { const base = f; f = memo(base, `${m.from}>${m.to}`, () => applyMod(base, m)); }
  return f;
}
