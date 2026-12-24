import type { Decision, DecisionResponse } from '@commandery/shared';

/** Decision without the engine-assigned id. */
export type DecisionReq = (Decision extends infer D ? (D extends unknown ? Omit<D, 'id'> : never) : never) & {
  /** Engine-private data kept next to the pending decision for response validation (never sent to clients). */
  aux?: unknown;
};

/** Every piece of rules code that may need player input is a generator: it yields a DecisionReq and is resumed
 *  with the (already validated) response. The game pump drives the single root generator. */
export type Gen<T = void> = Generator<DecisionReq, T, DecisionResponse>;

export function clone<T>(x: T): T {
  return structuredClone(x);
}

export function unique<T>(a: T[]): T[] {
  return [...new Set(a)];
}

export function sum(a: number[]): number {
  let t = 0;
  for (const x of a) t += x;
  return t;
}

export function pluralize(n: number, w: string): string {
  return `${n} ${w}${n === 1 ? '' : 's'}`;
}

/** Split on a separator but not inside <...> or (...) pairs. */
export function splitTop(s: string, sep: string | RegExp): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  const isSepAt = (i: number): number => {
    if (typeof sep === 'string') return s.startsWith(sep, i) ? sep.length : 0;
    const m = new RegExp(sep.source, 'y');
    m.lastIndex = i;
    const r = m.exec(s);
    return r ? r[0].length : 0;
  };
  for (let i = 0; i < s.length; ) {
    const c = s[i];
    if (c === '<' || c === '(') depth++;
    if ((c === '>' || c === ')') && depth > 0) depth--; // a lone '>' ("Spawner>TriggeredCard") closes nothing
    if (depth === 0) {
      const l = isSepAt(i);
      if (l > 0) {
        out.push(cur);
        cur = '';
        i += l;
        continue;
      }
    }
    cur += c;
    i++;
  }
  out.push(cur);
  return out;
}

/** The top `n` cards of a library (top = end of the array), bottom-most first. Zero means none: `slice(-0)` is the whole library. */
export const topSlice = <T>(lib: readonly T[], n: number): T[] => (n > 0 ? lib.slice(-n) : []);
