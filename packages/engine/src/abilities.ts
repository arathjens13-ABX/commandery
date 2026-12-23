// Ability parsing helpers: SVar sub-ability chains, Forge cost param splitting, target specs.
import type { ScriptAbility } from '@commandery/shared';
import { parseInlineScript } from './characteristics.js';

const parseCache = new Map<string, ScriptAbility | null>();

/** Resolve an SVar holding an ability script ("DB$ Draw | ...") into a ScriptAbility. */
export function svarAbility(svars: Record<string, string>, name: string | undefined): ScriptAbility | undefined {
  if (!name) return undefined;
  // "DBDraw~2": the second time the same mode was chosen (Charm CanRepeatModes$), with targets of its own
  const line = svars[name.trim().split('~')[0]];
  if (!line) return undefined;
  let r = parseCache.get(line);
  if (r === undefined) {
    r = /^(DB|AB|SP)\$/.test(line) ? parseInlineScript(line, 'DB') : null;
    parseCache.set(line, r);
  }
  return r ?? undefined;
}

export function subAbility(svars: Record<string, string>, ab: ScriptAbility, key = 'SubAbility'): { name: string; ab: ScriptAbility } | undefined {
  const name = ab.params[key];
  if (!name) return undefined;
  const sub = svarAbility(svars, name);
  return sub ? { name: name.trim(), ab: sub } : undefined;
}

/** The ability's whole chain (root + SubAbility links), cycle-safe. Charm choices are NOT expanded. */
export function chainOf(svars: Record<string, string>, root: ScriptAbility): { key: string; ab: ScriptAbility }[] {
  const out: { key: string; ab: ScriptAbility }[] = [{ key: '', ab: root }];
  const seen = new Set<string>();
  let cur = root;
  for (let i = 0; i < 40; i++) {
    const s = subAbility(svars, cur);
    if (!s || seen.has(s.name)) break;
    seen.add(s.name);
    out.push({ key: s.name, ab: s.ab });
    cur = s.ab;
  }
  return out;
}

/** Parse the activation `Cost$` string into tokens. Tokens in <> may contain spaces ("Sac<1/Creature.Other/another creature>"). */
export function splitCost(cost: string): string[] {
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  for (const ch of cost) {
    if (ch === '<') depth++;
    if (ch === '>') depth--;
    if (ch === ' ' && depth === 0) {
      if (cur) out.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) out.push(cur);
  return out;
}
