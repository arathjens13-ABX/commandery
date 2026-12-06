// Deterministic PRNG: sfc32 seeded from a cyrb128-style hash of the hex seed string.
// State is four uint32 values stored inside GameState (plain data, clone-safe).

export type RngState = [number, number, number, number];

/** cyrb128 hash -> 4 x uint32. */
export function seedFromString(str: string): RngState {
  let h1 = 1779033703, h2 = 3144134277, h3 = 1013904242, h4 = 2773480762;
  for (let i = 0; i < str.length; i++) {
    const k = str.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  const s: RngState = [(h1 ^ h2 ^ h3 ^ h4) >>> 0, (h2 ^ h1) >>> 0, (h3 ^ h1) >>> 0, (h4 ^ h1) >>> 0];
  // warm up
  for (let i = 0; i < 12; i++) nextU32(s);
  return s;
}

/** sfc32 step; mutates the state array. */
export function nextU32(s: RngState): number {
  const t = (((s[0] + s[1]) | 0) + s[3]) | 0;
  s[3] = (s[3] + 1) | 0;
  s[0] = s[1] ^ (s[1] >>> 9);
  s[1] = (s[2] + (s[2] << 3)) | 0;
  s[2] = (s[2] << 21) | (s[2] >>> 11);
  s[2] = (s[2] + t) | 0;
  return t >>> 0;
}

/** Uniform integer in [0, n). */
export function rngInt(s: RngState, n: number): number {
  if (n <= 1) return 0;
  // rejection sampling to avoid modulo bias
  const limit = Math.floor(0x100000000 / n) * n;
  let v = nextU32(s);
  while (v >= limit) v = nextU32(s);
  return v % n;
}

export function rngCoin(s: RngState): boolean {
  return (nextU32(s) & 1) === 1;
}

/** Fisher-Yates in place. */
export function rngShuffle<T>(s: RngState, arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rngInt(s, i + 1);
    const t = arr[i];
    arr[i] = arr[j];
    arr[j] = t;
  }
  return arr;
}
