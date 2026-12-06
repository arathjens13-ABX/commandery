// Mana cost parsing helpers (symbols are rendered with CSS, never images).
export interface ParsedSymbol {
  raw: string; // "{W/U}"
  inner: string; // "W/U"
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
  if (parts.includes('P')) return { raw, inner: up, kind: 'phyrexian', colors: parts.filter((p) => COLOR_SET.has(p)) };
  if (parts.length === 2 && /^\d+$/.test(parts[0]!)) return { raw, inner: up, kind: 'twobrid', colors: parts.filter((p) => COLOR_SET.has(p)) };
  if (parts.length >= 2 && parts.every((p) => COLOR_SET.has(p) || p === 'C')) return { raw, inner: up, kind: 'hybrid', colors: parts.filter((p) => COLOR_SET.has(p)) };
  return { raw, inner: up, kind: 'other', colors: [] };
}

/** "{2}{G}{W/U}" -> symbols. Non-symbol text is dropped. */
export function parseManaCost(cost: string | null | undefined): ParsedSymbol[] {
  if (!cost) return [];
  const out: ParsedSymbol[] = [];
  const re = /\{([^}]+)\}/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cost))) out.push(parseSymbol(m[1]!));
  return out;
}

/** Split text with embedded symbols into text / symbol segments. */
export function splitSymbols(text: string): ({ text: string } | { sym: ParsedSymbol })[] {
  const out: ({ text: string } | { sym: ParsedSymbol })[] = [];
  const re = /\{([^}]+)\}/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) });
    out.push({ sym: parseSymbol(m[1]!) });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Total mana value of a cost string (X counts 0). */
export function costValue(cost: string | null | undefined): number {
  let n = 0;
  for (const s of parseManaCost(cost)) {
    if (s.kind === 'generic') n += s.value ?? 0;
    else if (s.kind === 'twobrid') n += 2;
    else if (s.kind !== 'x') n += 1;
  }
  return n;
}
