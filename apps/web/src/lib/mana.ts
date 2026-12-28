export interface ParsedSymbol {
  raw: string;
  inner: string;
  kind: 'color' | 'generic' | 'colorless' | 'snow' | 'x' | 'hybrid' | 'phyrexian' | 'twobrid' | 'other';
  colors: string[]; // WUBRG letters involved
  value?: number;
}

const COLOR_SET = new Set(['W', 'U', 'B', 'R', 'G']);

export function parseSymbol(inner: string): ParsedSymbol {
  const raw = `{${inner}}`;
  const up = inner.toUpperCase();
  if (/^\d+$/.test(up)) return { raw, inner: up, kind: 'generic', colors: [], value: Number(up) };
  if (up === 'X' || up === 'Y' || up === 'Z') return { raw, inner: up, kind: 'x', colors: [] };
  if (up === 'C') return { raw, inner: up, kind: 'colorless', colors: [] };
  if (up === 'S') return { raw, inner: up, kind: 'snow', colors: [] };
  if (COLOR_SET.has(up)) return { raw, inner: up, kind: 'color', colors: [up] };
  const parts = up.split('/');
  if (parts.includes('P') || up === 'H') return { raw, inner: up, kind: 'phyrexian', colors: parts.filter((p) => COLOR_SET.has(p)) };
  if (parts.length === 2 && /^\d+$/.test(parts[0]!)) return { raw, inner: up, kind: 'twobrid', colors: parts.filter((p) => COLOR_SET.has(p)) };
  if (parts.length >= 2 && parts.every((p) => COLOR_SET.has(p) || p === 'C')) return { raw, inner: up, kind: 'hybrid', colors: parts.filter((p) => COLOR_SET.has(p)) };
  return { raw, inner: up, kind: 'other', colors: [] };
}

export function parseManaCost(cost: string | null | undefined): ParsedSymbol[] {
  if (!cost) return [];
  const out: ParsedSymbol[] = [];
  const re = /\{([^}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cost))) out.push(parseSymbol(m[1]!));
  return out;
}

const KNOWN_SYMBOL = /^(?:\d+|[WUBRGCSXYZTQEPH]|TK|CHAOS|(?:[WUBRGC]|\d+)\/[WUBRGC]|[WUBRG](?:\/[WUBRG])?\/P)$/i;

const SYMBOL_WORD: Record<string, string> = {
  W: 'white mana', U: 'blue mana', B: 'black mana', R: 'red mana', G: 'green mana', C: 'colorless mana', S: 'snow mana',
  T: 'tap', Q: 'untap', E: 'energy', TK: 'ticket', CHAOS: 'chaos',
};
const COLOR_WORD: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green', C: 'colorless' };

export function symbolName(s: ParsedSymbol): string {
  if (s.kind === 'generic' || s.kind === 'x') return `${s.inner} mana`;
  const parts = s.inner.split('/');
  if (s.kind === 'phyrexian') return `${s.colors.length ? `${s.colors.map((c) => COLOR_WORD[c]).join(' or ')} ` : ''}Phyrexian mana`;
  if (parts.length > 1) return `${parts.map((p) => COLOR_WORD[p] ?? p).join(' or ')} mana`;
  return SYMBOL_WORD[s.inner] ?? s.inner;
}

export function symbolWords(text: string): string {
  const out: { word: string; n: number; sym: boolean }[] = [];
  for (const seg of splitSymbols(text)) {
    const word = 'text' in seg ? seg.text : symbolName(seg.sym);
    const last = out.at(-1);
    if ('sym' in seg && last?.sym && last.word === word) last.n++;
    else out.push({ word, n: 1, sym: 'sym' in seg });
  }
  return out.map((x, i) => (x.sym && out[i - 1]?.sym ? ', ' : '') + (x.n > 1 ? (/^\d/.test(x.word) ? Array(x.n).fill(x.word).join(', ') : `${x.n} ${x.word}`) : x.word)).join('');
}

export function splitSymbols(text: string): ({ text: string } | { sym: ParsedSymbol })[] {
  const out: ({ text: string } | { sym: ParsedSymbol })[] = [];
  const re = /\{([^}]+)\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (!KNOWN_SYMBOL.test(m[1]!)) continue;
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ sym: parseSymbol(m[1]!) });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

export function costValue(cost: string | null | undefined): number {
  let n = 0;
  for (const s of parseManaCost(cost)) {
    if (s.kind === 'generic') n += s.value ?? 0;
    else if (s.kind === 'twobrid') n += 2;
    else if (s.kind !== 'x') n += 1;
  }
  return n;
}
