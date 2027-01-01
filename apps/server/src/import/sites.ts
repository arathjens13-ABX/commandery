export type Site = 'archidekt' | 'moxfield';

export interface SiteCard {
  name: string;
  count: number;
  /** (cmm) 703 */
  printing?: string;
}

export interface SiteDeck {
  site: Site;
  id: string;
  name: string;
  commanders: SiteCard[];
  oathbreaker?: boolean;
  main: (SiteCard & { category?: string })[];
  side: { name: string; count: number }[];
  maybe: { name: string; count: number }[];
  companions: { name: string; count: number }[];
}

type Json = Record<string, any>;
const isObj = (v: unknown): v is Json => !!v && typeof v === 'object' && !Array.isArray(v);

export function parseDeckRef(input: string): { site: Site; id: string } | null {
  const raw = input.trim();
  if (!raw || raw.length > 300) return null;
  let m: RegExpExecArray | null;
  if (/^https?:\/\//i.test(raw) || /^(www\.)?(archidekt|moxfield)\.com\//i.test(raw)) {
    let u: URL;
    try {
      u = new URL(/^https?:/i.test(raw) ? raw : `https://${raw}`);
    } catch {
      return null;
    }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password) return null;
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'archidekt.com') {
      m = /^\/decks\/(\d{1,10})(?:[/#?]|$)/.exec(u.pathname + '/');
      return m ? { site: 'archidekt', id: m[1]! } : null;
    }
    if (host === 'moxfield.com') {
      m = /^\/decks\/([A-Za-z0-9_-]{4,40})(?:\/|$)/.exec(u.pathname);
      return m ? { site: 'moxfield', id: m[1]! } : null;
    }
    return null;
  }
  if (/^\d{1,10}$/.test(raw)) return { site: 'archidekt', id: raw };
  if (/^[A-Za-z0-9_-]{4,40}$/.test(raw)) return { site: 'moxfield', id: raw };
  return null;
}

export function apiUrl(site: Site, id: string): string {
  return site === 'archidekt' ? `https://archidekt.com/api/decks/${id}/` : `https://api2.moxfield.com/v3/decks/all/${id}`;
}

export const API_HOSTS = new Set(['archidekt.com', 'www.archidekt.com', 'api2.moxfield.com']);

const qty = (v: unknown): number => {
  const n = typeof v === 'number' ? v : parseInt(String(v ?? '1'), 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 999) : 1;
};

const printingOf = (set: unknown, num: unknown): { printing?: string } =>
  typeof set === 'string' && /^[A-Za-z0-9]{2,6}$/.test(set) && /^[A-Za-z0-9★☆†-]{1,14}$/.test(String(num ?? '')) ? { printing: `(${set}) ${num}` } : {};

const COMMAND_ZONE = new Set(['commander', 'oathbreaker', 'signature spell']);

export function parseArchidekt(json: unknown, id: string): SiteDeck {
  if (!isObj(json) || !Array.isArray(json.cards)) throw new Error('unrecognised Archidekt response');
  const excluded = new Set<string>(['maybeboard', 'sideboard', 'considering']);
  if (Array.isArray(json.categories)) {
    for (const c of json.categories) if (isObj(c) && typeof c.name === 'string' && c.includedInDeck === false) excluded.add(c.name.toLowerCase());
  }
  const out: SiteDeck = { site: 'archidekt', id, name: String(json.name ?? '').trim(), commanders: [], main: [], side: [], maybe: [], companions: [] };
  for (const e of json.cards) {
    if (!isObj(e)) continue;
    const card = isObj(e.card) ? e.card : {};
    const name = String((isObj(card.oracleCard) ? card.oracleCard.name : undefined) ?? card.name ?? '').trim();
    if (!name) continue;
    const cats: string[] = Array.isArray(e.categories) ? e.categories.filter((c: unknown): c is string => typeof c === 'string') : [];
    const lc = cats.map((c) => c.toLowerCase());
    const count = qty(e.quantity);
    const printing = printingOf(isObj(card.edition) ? card.edition.editioncode : undefined, card.collectorNumber);
    if (lc.some((c) => COMMAND_ZONE.has(c))) {
      out.commanders.push({ name, count: 1, ...printing });
      if (!lc.includes('commander')) out.oathbreaker = true;
    }
    else if (lc.includes('companion')) out.companions.push({ name, count });
    else if (lc.includes('sideboard')) out.side.push({ name, count });
    else if (lc.some((c) => excluded.has(c))) out.maybe.push({ name, count });
    else out.main.push({ name, count, category: cats.find((c) => !COMMAND_ZONE.has(c.toLowerCase())), ...printing });
  }
  return out;
}

function mxBoard(b: unknown): SiteCard[] {
  const res: SiteCard[] = [];
  if (!isObj(b)) return res;
  const cards = isObj(b.cards) ? b.cards : b;
  for (const e of Object.values(cards)) {
    if (!isObj(e) || !isObj(e.card)) continue;
    const name = String(e.card.name ?? '').trim();
    if (name) res.push({ name, count: qty(e.quantity), ...printingOf(e.card.set, e.card.cn) });
  }
  return res;
}

export function parseMoxfield(json: unknown, id: string): SiteDeck {
  if (!isObj(json)) throw new Error('unrecognised Moxfield response');
  const boards = isObj(json.boards) ? json.boards : json;
  if (!isObj(boards.mainboard) && !isObj(boards.commanders)) throw new Error('unrecognised Moxfield response');
  return {
    site: 'moxfield',
    id,
    name: String(json.name ?? '').trim(),
    commanders: [...mxBoard(boards.commanders), ...mxBoard(boards.signatureSpells)].map((c) => ({ ...c, count: 1 })),
    oathbreaker: mxBoard(boards.signatureSpells).length > 0,
    main: mxBoard(boards.mainboard),
    side: mxBoard(boards.sideboard),
    maybe: mxBoard(boards.maybeboard),
    companions: mxBoard(boards.companions),
  };
}

export function deckToText(d: SiteDeck): string {
  const lines: string[] = [];
  const at = (c: SiteCard) => (c.printing ? ` ${c.printing}` : '');
  if (d.name) lines.push(`Name: ${d.name.replace(/[\r\n]+/g, ' ')}`);
  if (d.commanders.length) {
    lines.push(d.oathbreaker ? 'Oathbreaker' : 'Commander');
    for (const c of d.commanders) lines.push(`1 ${c.name}${at(c)}`);
    lines.push('');
  }
  lines.push('Deck');
  const clean = (s: string) => s.replace(/[\[\]\r\n]/g, ' ').trim();
  for (const c of d.main) lines.push(`${c.count} ${c.name}${at(c)}${c.category && clean(c.category) ? ` [${clean(c.category)}]` : ''}`);
  const sec = (title: string, xs: { name: string; count: number }[]) => {
    if (!xs.length) return;
    lines.push('', title);
    for (const c of xs) lines.push(`${c.count} ${c.name}`);
  };
  sec('Sideboard', d.side);
  sec('Maybeboard', d.maybe);
  sec('Companion', d.companions);
  return lines.join('\n') + '\n';
}
