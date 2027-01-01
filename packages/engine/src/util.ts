import type { Decision, DecisionResponse } from '@commandery/shared';

/** Decision without the engine-assigned id. */
export type DecisionReq = (Decision extends infer D ? (D extends unknown ? Omit<D, 'id'> : never) : never) & {
  aux?: unknown;
};

/** Between two items of the stack: other games may go first */
export const BREATHE = { kind: 'breathe' } as unknown as DecisionReq;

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
    if ((c === '>' || c === ')') && depth > 0) depth--;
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

export const topSlice = <T>(lib: readonly T[], n: number): T[] => (n > 0 ? lib.slice(-n) : []);

/** CR 727: Karn Liberated. Thrown out of the running turn; gameLoop starts the new game. */
export class RestartSignal extends Error {}
