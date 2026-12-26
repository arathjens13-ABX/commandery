// Deck parsing, export, validation and bracket estimation — shared by client and server.
// Implemented by the card-DB workstream (see PLAN.md §5.1).
import type { CardSwap, ClientCard, BracketData, Color, Legality, PreconDeck } from './cards.js';
import type { DeckList, DeckValidation, BracketEstimate, FormatId } from './game.js';
import { BRACKET_LABELS, FORMATS } from './game.js';

/** Minimal lookup the validator needs; both ClientCard and CardDef satisfy it. */
export type CardLookup = (name: string) => ClientCard | undefined;

const WUBRG: Color[] = ['W', 'U', 'B', 'R', 'G'];

// ------------------------------------------------------------------ names ----

/** Normalise a card name for matching: case/accents/quotes/whitespace-insensitive; Æ -> ae; "A / B" and "A/B" -> "a // b". */
export function normalizeName(name: string): string {
  return name
    .replace(/Æ/g, 'AE')
    .replace(/æ/g, 'ae')
    .replace(/Œ/g, 'OE')
    .replace(/œ/g, 'oe')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[‘’ʼ`]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s*\/{1,2}\s*/g, ' // ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

type NamedCard = Pick<ClientCard, 'name' | 'faces'> & { id?: string };

/** Every name a card can be looked up by: canonical name, "A // B", and each face name. */
export function searchableNames(card: NamedCard): string[] {
  const out = new Set<string>([card.name]);
  for (const f of card.faces) out.add(f.name);
  if (card.faces.length > 1 && card.name.indexOf('//') < 0) {
    // split-like composite for non-split multi-face cards ("Delver of Secrets // Insectile Aberration")
    out.add(card.faces.map((f) => f.name).join(' // '));
  }
  return [...out];
}

/**
 * Build a case-insensitive CardLookup over a card list. Accepts canonical names, face names and
 * "A // B" composites (also just "A"). Canonical names win over face names on collision.
 */
export function createCardLookup<T extends ClientCard>(cards: Iterable<T>): (name: string) => T | undefined {
  const primary = new Map<string, T>();
  const secondary = new Map<string, T>();
  for (const c of cards) {
    primary.set(normalizeName(c.name), c);
    for (const n of searchableNames(c)) {
      const k = normalizeName(n);
      if (!secondary.has(k)) secondary.set(k, c);
    }
    if (c.id) primary.set(normalizeName(c.id), primary.get(normalizeName(c.id)) ?? c);
  }
  return (name: string) => {
    const k = normalizeName(name);
    return primary.get(k) ?? secondary.get(k);
  };
}

function resolve(lookup: CardLookup, name: string): ClientCard | undefined {
  const tries = [name, name.trim()];
  const k = normalizeName(name);
  const slash = k.indexOf(' // ');
  if (slash > 0) tries.push(k.slice(0, slash).trim()); // front face only
  tries.push(name.trim().toLowerCase());
  for (const t of tries) {
    const c = lookup(t);
    if (c) return c;
  }
  return undefined;
}

/** Resolve a (possibly sloppy) name to a card through `lookup`: tries the full name, then the front face. */
export function resolveCardName(lookup: CardLookup, name: string): ClientCard | undefined {
  return resolve(lookup, name);
}

// ------------------------------------------------------------------ parse ----

/** A line that was understood but deliberately not added to the deck. */
export interface IgnoredLine {
  line: string;
  name?: string;
  count?: number;
  reason: string;
  section: 'sideboard' | 'maybeboard' | 'companion' | 'tokens' | 'extra-commander';
}

export interface ParseResult {
  deck: DeckList;
  /** Lines that could not be read at all. */
  unknownLines: string[];
  /** Understood-but-skipped lines: sideboard, maybeboard, companion, tokens, a 3rd+ commander. */
  ignored: IgnoredLine[];
  /** normalized card name -> category (from "Ramp (3)" headers, `[Ramp]` tags or CSV columns). Commander/ignored sections are not categories. */
  categories: Record<string, string>;
  /** Names of a bare leading block of 1-2 cards followed by a blank line (MTGA/Moxfield-plain convention); candidate commanders. */
  firstBlock: string[];
  /** Name found in the text ("Name: X"), else null. */
  detectedName: string | null;
  /** How the commander(s) were found. */
  commanderSource: 'header' | 'marker' | 'tag' | 'none';
  inputFormat: 'text' | 'csv' | 'dek';
}

type Sec = 'commander' | 'main' | 'sideboard' | 'maybeboard' | 'companion' | 'tokens' | 'about';

const SECTION_ALIASES: Record<string, Sec> = {
  commander: 'commander',
  commanders: 'commander',
  'command zone': 'commander',
  deck: 'main',
  main: 'main',
  mainboard: 'main',
  'main board': 'main',
  maindeck: 'main',
  'main deck': 'main',
  library: 'main',
  sideboard: 'sideboard',
  'side board': 'sideboard',
  side: 'sideboard',
  sb: 'sideboard',
  maybeboard: 'maybeboard',
  'maybe board': 'maybeboard',
  maybe: 'maybeboard',
  considering: 'maybeboard',
  wishlist: 'maybeboard',
  acquire: 'maybeboard',
  companion: 'companion',
  companions: 'companion',
  tokens: 'tokens',
  token: 'tokens',
  about: 'about',
};

/** Common Archidekt / Moxfield / EDHREC category headers that never carry a count (and are never card names). */
const KNOWN_CATEGORIES = new Set(
  (
    'ramp,removal,draw,card draw,lands,land,creatures,creature,artifacts,artifact,enchantments,enchantment,instants,instant,sorceries,sorcery,' +
    'planeswalkers,planeswalker,battles,battle,protection,counterspells,board wipes,wipes,sweepers,tutors,win conditions,wincons,utility,mana,mana rocks,' +
    'mana ramp,combo,synergy,interaction,recursion,graveyard,tokens,theme,finishers,engines,card advantage,stax,other,uncategorized,mdfc,mana fixing,fixing,' +
    'threats,support,staples,sacrifice,etb,blink,lifegain,tribal,equipment,auras,vehicles,spot removal,mass removal,anthems,pings,fast mana,rocks,dorks'
  ).split(','),
);

const MAYBE_TAGS = new Set(['maybeboard', 'considering', 'maybe', 'wishlist', 'acquire']);
const SIDE_TAGS = new Set(['sideboard']);

function sectionOf(key: string): Sec | undefined {
  return SECTION_ALIASES[key];
}

const titleCase = (s: string) => s.replace(/\s+/g, ' ').trim().replace(/^[a-z]/, (c) => c.toUpperCase());

/** Strip counts, markers, set codes, collector numbers, foil/etched flags and trailing tags from a card line remainder. */
export function cleanCardName(rest: string): { name: string; cmdr: boolean; cmp: boolean; tags: string[]; set?: string } {
  let t = rest.trim();
  let cmdr = false;
  let cmp = false;
  const tags: string[] = [];
  let set: string | undefined;
  t = t.replace(/\*([A-Za-z]+)\*/g, (_m, f: string) => {
    const u = f.toUpperCase();
    if (u === 'CMDR' || u === 'COMMANDER') cmdr = true;
    if (u === 'CMP' || u === 'COMPANION') cmp = true;
    return ' ';
  }); // *F* *E* *CMDR* *CMP*
  t = t.replace(/\^[^^]*\^/g, ' '); // ^Have,#37d67a^ (Archidekt)
  t = t.trim();
  for (let i = 0; i < 8; i++) {
    let m: RegExpExecArray | null;
    if ((m = /\s*\[([^\]]*)\]\s*$/.exec(t))) {
      const inner = m[1]!.trim();
      if (/^[A-Z0-9]{2,6}(?::\S+)?$/.test(inner)) set = inner.split(':')[0];
      else for (const g of inner.split(',')) { const x = g.replace(/\{[^}]*\}/g, '').trim(); if (x) tags.push(x); }
      t = t.slice(0, m.index).trim();
    } else if ((m = /\s+\((foil|etched(?: foil)?|nonfoil|non-foil)\)\s*$/i.exec(t))) {
      t = t.slice(0, m.index).trim();
    } else if ((m = /\s+\(([A-Za-z0-9]{2,6})\)(?:\s+[A-Za-z0-9★☆\-]+)?(?:\s+(?:foil|etched))?\s*$/i.exec(t))) {
      set = m[1];
      t = t.slice(0, m.index).trim();
    } else if ((m = /\s+#\S.*$/.exec(t))) {
      t = t.slice(0, m.index).trim();
    } else break;
  }
  return { name: t.replace(/\s+/g, ' ').trim(), cmdr, cmp, tags, set };
}

// -- structured formats -> text lines ---------------------------------------

function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (q) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === delim) { out.push(cur); cur = ''; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim());
}

function xmlDecode(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_m, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n: string) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

/** MTGO .dek XML (`<Cards Quantity="1" Sideboard="false" Name="Sol Ring"/>`) -> text lines (`SB: ` for sideboard). */
function dekToLines(xml: string): string[] {
  const lines: string[] = [];
  const re = /<Cards\b([^>]*?)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const attrs = new Map<string, string>();
    for (const a of m[1]!.matchAll(/([A-Za-z_:][\w:.-]*)\s*=\s*("([^"]*)"|'([^']*)')/g)) attrs.set(a[1]!.toLowerCase(), xmlDecode(a[3] ?? a[4] ?? ''));
    const name = attrs.get('name');
    if (!name) continue;
    const qty = parseInt(attrs.get('quantity') ?? '1', 10) || 1;
    lines.push(`${attrs.get('sideboard') === 'true' ? 'SB: ' : ''}${qty} ${name}`);
  }
  const nm = /<Name>([^<]+)<\/Name>/i.exec(xml);
  if (nm) lines.unshift(`Name: ${xmlDecode(nm[1]!.trim())}`);
  return lines;
}

/** CSV/TSV with a header row (Moxfield "Count,Name,Edition,...", Archidekt "Quantity,Name,...,Category") -> text lines, or null. */
function csvToLines(text: string): string[] | null {
  const raw = text.split(/\r?\n/).filter((l) => l.trim());
  if (raw.length < 1) return null;
  const delim = raw[0]!.includes('\t') && !raw[0]!.includes(',') ? '\t' : ',';
  const head = splitCsvLine(raw[0]!, delim).map((h) => h.toLowerCase().replace(/^﻿/, ''));
  const qi = head.findIndex((h) => ['count', 'quantity', 'qty', 'amount', 'q'].includes(h));
  const ni = head.findIndex((h) => ['name', 'card name', 'card', 'cardname'].includes(h));
  if (qi < 0 || ni < 0) return null;
  const ci = head.findIndex((h) => ['category', 'categories', 'board', 'section', 'zone'].includes(h));
  const lines: string[] = [];
  for (const l of raw.slice(1)) {
    const f = splitCsvLine(l, delim);
    const name = f[ni];
    if (!name) continue;
    const cnt = parseInt(f[qi] ?? '1', 10) || 1;
    const cat = ci >= 0 ? (f[ci] ?? '').trim() : '';
    const catKey = cat.toLowerCase();
    let prefix = '';
    let suffix = '';
    if (catKey && /sideboard/.test(catKey)) prefix = 'SB: ';
    else if (catKey && cat) suffix = ' ' + cat.split(/[,;|]/).map((c) => `[${c.trim()}]`).join('');
    lines.push(`${prefix}${cnt} ${name}${suffix}`);
  }
  return lines;
}

function toLines(text: string): { lines: string[]; fmt: ParseResult['inputFormat'] } {
  const t = text.replace(/^﻿/, '');
  if (/^\s*(<\?xml|<Deck\b)/i.test(t) || /<Cards\b[^>]*\bName\s*=/i.test(t)) return { lines: dekToLines(t), fmt: 'dek' };
  const first = t.split(/\r?\n/).find((l) => l.trim()) ?? '';
  if (/[,\t]/.test(first) && /^\s*"?(count|quantity|qty|amount|q)"?\s*[,\t]/i.test(first)) {
    const l = csvToLines(t);
    if (l) return { lines: l, fmt: 'csv' };
  }
  return { lines: t.split(/\r?\n/), fmt: 'text' };
}

/**
 * Parse Moxfield / Archidekt / MTGO / MTGA / CSV / .dek / plain "1 Sol Ring" text.
 *
 * Sections: only `Commander` and `Companion` are special. `Deck`/`Mainboard` are the 99; `Sideboard`, `Maybeboard`, `Considering`,
 * `Tokens` and `SB:` lines are *ignored* (reported in `ignored`). Every other header ("Ramp (3)", "// Lands", "Creatures") is a
 * category: it resets the section to the main deck and tags the following cards. Commanders come from a Commander section,
 * `*CMDR*`, or a `[Commander{top}]` tag; at most 2 are kept. A bare first block of 1-2 cards is reported in `firstBlock` so the
 * caller can resolve it against the card DB (see `inferCommanders`).
 */
export function parseDeckText(text: string, format: FormatId = 'commander'): ParseResult {
  const { lines: srcLines, fmt } = toLines(text);
  const commanders: string[] = [];
  let cmdrSource: ParseResult['commanderSource'] = 'none';
  const counts = new Map<string, { name: string; count: number }>();
  const categories: Record<string, string> = {};
  const unknownLines: string[] = [];
  const ignored: IgnoredLine[] = [];
  let name: string | null = null;

  // Pre-scan: is this a "counted" list (most lines start with a quantity)? Used to recognise bare category headers like "Ramp".
  const nonEmpty = srcLines.map((l) => l.trim()).filter(Boolean);
  const countedLines = nonEmpty.filter((l) => /^(?:SB:\s*)?\d+\s*[xX]?\s+\S/.test(l)).length;
  const countedMode = countedLines >= Math.max(2, nonEmpty.length * 0.5);

  let section: Sec = 'main';
  let category = '';
  let aboutMode = false;
  let prevBlank = true; // previous non-skipped line was blank / header / start
  let sawHeaderBeforeCards = false;
  let sawAnyCard = false;
  let block = 0;
  const mainBlocks: { name: string; block: number }[] = [];

  const addCard = (n: string, count: number, cat: string, blockNo: number) => {
    const key = normalizeName(n);
    const cur = counts.get(key);
    if (cur) cur.count += count;
    else {
      counts.set(key, { name: n, count });
      mainBlocks.push({ name: n, block: blockNo });
    }
    if (cat && !categories[key]) categories[key] = cat;
  };

  const nextCounted = (i: number): boolean => {
    for (let j = i + 1; j < srcLines.length; j++) {
      const l = srcLines[j]!.trim();
      if (!l) continue;
      return /^(?:SB:\s*)?\d+\s*[xX]?\s+\S/.test(l);
    }
    return false;
  };

  for (let i = 0; i < srcLines.length; i++) {
    const rawLine = srcLines[i]!;
    let line = rawLine.trim();
    if (!line) {
      if (aboutMode) aboutMode = false;
      prevBlank = true;
      block++;
      continue;
    }
    let commentForm = false;
    const cm = /^(?:\/\/+|#+)\s*(.*)$/.exec(line);
    if (cm) {
      commentForm = true;
      line = cm[1]!.trim();
      if (!line) continue;
    }
    // metadata
    const nameM = /^(?:deck\s+)?name\s*[:=]\s*(.+)$/i.exec(line) ?? (!commentForm && !sawAnyCard ? /^name\s+(\D.*)$/i.exec(line) : null);
    if (nameM) {
      name = nameM[1]!.trim();
      continue;
    }
    if (aboutMode) continue;
    const aboutM = /^about\b\s*:?\s*(.*)$/i.exec(line);
    if (aboutM && !/^\d/.test(line) && (aboutM[1] === '' || /^about\s*:/i.test(line))) {
      aboutMode = aboutM[1] === '';
      continue;
    }

    // header?
    let isHeader = false;
    let hdrKey = '';
    let hdrLabel = '';
    if (!/^\d/.test(line) && !/^SB:/i.test(line)) {
      const hm = /^([A-Za-z][A-Za-z0-9 &/'’-]{0,38}?)\s*(\(\d+\))?\s*(:)?$/.exec(line.replace(/^\s*(?:\[[^\]]*\]\s*)+$/, ''));
      if (hm) {
        const label = hm[1]!.replace(/\s+/g, ' ').trim();
        const key = label.toLowerCase();
        const hasCount = !!hm[2];
        const hasColon = !!hm[3];
        const words = label.split(' ').length;
        if (sectionOf(key)) isHeader = true;
        else if (KNOWN_CATEGORIES.has(key)) isHeader = true;
        else if (hasCount || hasColon) isHeader = true;
        else if (commentForm && words <= 4) isHeader = true;
        else if (countedMode && prevBlank && nextCounted(i)) isHeader = true;
        if (isHeader) {
          hdrKey = key;
          hdrLabel = label;
        }
      }
    }
    if (isHeader) {
      const sec = sectionOf(hdrKey);
      if (sec) {
        section = sec;
        category = '';
      } else {
        section = 'main';
        category = titleCase(hdrLabel);
      }
      if (!sawAnyCard) sawHeaderBeforeCards = true;
      prevBlank = true;
      block++;
      continue;
    }
    if (commentForm) continue; // ordinary comment

    // card line
    let sec: Sec = section;
    let work = line;
    const sb = /^SB:\s*(.*)$/i.exec(work);
    if (sb) {
      sec = 'sideboard';
      work = sb[1]!.trim();
    }
    let count = 1;
    let rest = work;
    let hasCount = false;
    if (work.includes('\t')) {
      const parts = work.split('\t').map((x) => x.trim());
      if (/^\d+$/.test(parts[0]!) && parts[1]) {
        count = parseInt(parts[0]!, 10);
        rest = parts[1]!;
        hasCount = true;
      } else rest = parts[0]!;
    }
    if (!hasCount) {
      const m = /^(\d+)\s*[xX]?\s+(.+)$/.exec(work);
      if (m) {
        count = parseInt(m[1]!, 10);
        rest = m[2]!;
        hasCount = true;
      } else if (/^\d+$/.test(work)) {
        unknownLines.push(rawLine);
        continue;
      } else {
        const t = /^(.*\S)\s+[xX](\d+)$/.exec(work);
        if (t) {
          rest = t[1]!;
          count = parseInt(t[2]!, 10);
          hasCount = true;
        }
      }
    }
    const cl = cleanCardName(rest);
    const cardName = cl.name;
    if (!cardName || count <= 0) {
      unknownLines.push(rawLine);
      continue;
    }
    if (!hasCount && !/^[\p{L}\p{N}"'’\-, .!&:/?]+$/u.test(cardName)) {
      unknownLines.push(rawLine);
      continue;
    }
    prevBlank = false;
    sawAnyCard = true;
    const tagKeys = cl.tags.map((t) => t.toLowerCase());
    const ign = (s: IgnoredLine['section'], reason: string) => ignored.push({ line: rawLine.trim(), name: cardName, count, reason, section: s });
    if (cl.cmp || sec === 'companion') {
      ign('companion', 'Companion (not part of the 99)');
      continue;
    }
    if (sec === 'sideboard' || tagKeys.some((t) => SIDE_TAGS.has(t))) {
      ign('sideboard', 'Sideboard');
      continue;
    }
    if (sec === 'maybeboard' || tagKeys.some((t) => MAYBE_TAGS.has(t))) {
      ign('maybeboard', 'Maybeboard');
      continue;
    }
    if (sec === 'tokens') {
      ign('tokens', 'Token');
      continue;
    }
    const tagCmdr = tagKeys.includes('commander');
    if (sec === 'commander' || cl.cmdr || tagCmdr) {
      if (commanders.some((c) => normalizeName(c) === normalizeName(cardName))) continue;
      if (commanders.length >= 2) {
        ign('extra-commander', 'More than 2 commanders');
        continue;
      }
      commanders.push(cardName);
      if (cmdrSource === 'none') cmdrSource = sec === 'commander' ? 'header' : cl.cmdr ? 'marker' : 'tag';
      continue;
    }
    const tagCat = cl.tags.find((t) => !['commander'].includes(t.toLowerCase()));
    addCard(cardName, count, tagCat ? titleCase(tagCat) : category, block);
  }

  // A commander listed in both sections: remove from main
  const cmdKeys = new Set(commanders.map(normalizeName));
  const cards = [...counts.entries()].filter(([k]) => !cmdKeys.has(k)).map(([, v]) => v);

  // MTGA / Moxfield-plain: a bare first block of 1-2 single cards followed by more cards
  let firstBlock: string[] = [];
  if (commanders.length === 0 && !sawHeaderBeforeCards && mainBlocks.length > 1) {
    const b0 = mainBlocks[0]!.block;
    const inFirst = mainBlocks.filter((x) => x.block === b0);
    if (inFirst.length >= 1 && inFirst.length <= 2 && mainBlocks.some((x) => x.block !== b0) && inFirst.every((x) => counts.get(normalizeName(x.name))?.count === 1)) {
      firstBlock = inFirst.map((x) => x.name);
    }
  }
  return {
    deck: { name: name ?? 'Imported deck', format, commanders, cards },
    unknownLines,
    ignored,
    categories,
    firstBlock,
    detectedName: name,
    commanderSource: cmdrSource,
    inputFormat: fmt,
  };
}

export interface CommanderInference {
  commanders: string[];
  source: 'explicit' | 'first-block' | 'sideboard' | 'none';
}

/**
 * Decide the commander(s) of a parsed list using the card DB. Explicit (header / *CMDR* / tag) wins; otherwise a bare first block of
 * 1-2 cards that can all be commanders (and pair legally); otherwise 1-2 sideboard cards that can be commanders (MTGO keeps
 * the commander in the sideboard). Names are returned as typed; the caller moves them out of the 99 with `applyCommanders`.
 */
export function inferCommanders(parsed: ParseResult, lookup: CardLookup): CommanderInference {
  if (parsed.deck.commanders.length) return { commanders: parsed.deck.commanders, source: 'explicit' };
  const ok = (names: string[]): boolean => {
    const cs = names.map((n) => resolve(lookup, n));
    if (!cs.length || cs.length > 2 || cs.some((c) => !c || !c.canBeCommander)) return false;
    return cs.length === 1 || checkPartnerPair(cs[0]!, cs[1]!) === null;
  };
  if (parsed.firstBlock.length && ok(parsed.firstBlock)) return { commanders: parsed.firstBlock, source: 'first-block' };
  const sb = parsed.ignored.filter((x) => x.section === 'sideboard' && x.name && (x.count ?? 1) === 1).map((x) => x.name!);
  if (sb.length >= 1 && sb.length <= 2 && ok(sb)) return { commanders: sb, source: 'sideboard' };
  return { commanders: [], source: 'none' };
}

/** Return a deck whose commanders are exactly `names` (removed from the 99, one copy each). */
export function applyCommanders(deck: DeckList, names: string[]): DeckList {
  const keys = new Set(names.map(normalizeName));
  const cards: DeckList['cards'] = [];
  for (const c of deck.cards) {
    if (keys.has(normalizeName(c.name))) {
      if (c.count > 1) cards.push({ name: c.name, count: c.count - 1 });
    } else cards.push(c);
  }
  return { ...deck, commanders: names.slice(0, 2), cards };
}

export function exportDeckText(deck: DeckList): string {
  const lines: string[] = [];
  if (deck.commanders.length) {
    lines.push('Commander');
    for (const c of deck.commanders) lines.push(`1 ${c}`);
    lines.push('');
  }
  lines.push('Deck');
  const sorted = [...deck.cards].sort((a, b) => a.name.localeCompare(b.name));
  for (const c of sorted) lines.push(`${c.count} ${c.name}`);
  return lines.join('\n') + '\n';
}

// -------------------------------------------------------------- validation ----

function idText(cs: Color[]): string {
  return cs.length ? cs.join('') : 'colorless';
}

function sameName(a: string, card: ClientCard): boolean {
  const k = normalizeName(a);
  return searchableNames(card).some((n) => normalizeName(n) === k);
}

/** Returns null if the two commanders may share the command zone, else a reason. */
export function checkPartnerPair(a: ClientCard, b: ClientCard): string | null {
  const pa = a.partner;
  const pb = b.partner;
  if (!pa || !pb) {
    const who = !pa ? a.name : b.name;
    return `${who} has no partner ability, so ${a.name} and ${b.name} cannot be commanders together.`;
  }
  const ok = `${a.name} and ${b.name} cannot be commanders together`;
  switch (pa.kind) {
    case 'partner':
      return pb.kind === 'partner' ? null : `${ok} (Partner only pairs with Partner).`;
    case 'partnerWith': {
      if (pb.kind === 'partnerWith' && sameName(pa.name, b) && sameName(pb.name, a)) return null;
      if (pb.kind === 'partnerWith' && (sameName(pa.name, b) || sameName(pb.name, a))) return null;
      return `${ok} ("Partner with ${pa.name}" needs ${pa.name}).`;
    }
    case 'friendsForever':
      return pb.kind === 'friendsForever' ? null : `${ok} (Friends forever only pairs with Friends forever).`;
    case 'chooseBackground':
      return pb.kind === 'background' ? null : `${ok} (Choose a Background needs a Background).`;
    case 'background':
      return pb.kind === 'chooseBackground' ? null : `${ok} (a Background needs a commander with Choose a Background).`;
    case 'doctorsCompanion':
      return pb.kind === 'doctor' ? null : `${ok} (Doctor's companion needs a Time Lord Doctor).`;
    case 'doctor':
      return pb.kind === 'doctorsCompanion' ? null : `${ok} (a Doctor pairs only with a Doctor's companion).`;
    case 'other':
      return pb.kind === 'other' && pb.text.trim().toLowerCase() === pa.text.trim().toLowerCase()
        ? null
        : `${ok} (partner variants must match: ${pa.text}).`;
  }
}

function namesForBracket(card: ClientCard | undefined, fallback: string): string[] {
  return card ? searchableNames(card) : [fallback];
}

/** Whether a card may be played in a format. */
export const legalityIn = (c: Pick<ClientCard, 'legal'>, format: FormatId): Legality => c.legal[format === 'duel-commander' ? 'duelCommander' : 'commander'];
/** Legal in the deck, but not as its commander. */
export const bannedAsCommander = (c: Pick<ClientCard, 'bannedAsCommander'>, format: FormatId): boolean => format === 'duel-commander' && !!c.bannedAsCommander?.duelCommander;

/** Stand-ins for banned cards, best first: mana rocks for artifacts, cheap and simple spells for the rest. */
const STAND_INS: Record<Color | 'rock', string[]> = {
  rock: ['Arcane Signet', 'Mind Stone', 'Fellwar Stone', 'Thought Vessel', "Commander's Sphere", "Wayfarer's Bauble", 'Everflowing Chalice', 'Solemn Simulacrum', 'Prismatic Lens', 'Worn Powerstone', 'Hedron Archive'],
  W: ['Swords to Plowshares', 'Path to Exile', 'Generous Gift', 'Raise the Alarm', 'Oblivion Ring', 'Condemn'],
  U: ['Counterspell', 'Ponder', 'Preordain', 'Brainstorm', 'Think Twice', 'Negate', 'Divination'],
  B: ['Infernal Grasp', 'Go for the Throat', "Night's Whisper", 'Feed the Swarm', 'Read the Bones', 'Murder'],
  R: ['Lightning Bolt', 'Chaos Warp', 'Abrade', 'Faithless Looting', 'Incinerate', 'Shock'],
  G: ['Beast Within', 'Rampant Growth', 'Cultivate', 'Nature\'s Lore', 'Farseek', 'Harmonize'],
};
const BASICS: Record<Color, string> = { W: 'Plains', U: 'Island', B: 'Swamp', R: 'Mountain', G: 'Forest' };
/** Every card `legalVersion` may put in a deck: a lookup that loads cards on demand has to know these too. */
export const STAND_IN_NAMES: readonly string[] = [...new Set([...Object.values(STAND_INS).flat(), ...Object.values(BASICS), 'Wastes'])];

/** The deck with these cards exchanged. */
export function applySwaps(cards: DeckList['cards'], swaps: readonly CardSwap[]): DeckList['cards'] {
  const out = cards.map((c) => ({ ...c }));
  for (const s of swaps) {
    const i = out.findIndex((c) => c.name === s.out);
    if (i < 0) continue;
    const { count } = out[i]!;
    const have = out.find((c) => c.name === s.in);
    if (have) {
      have.count += count;
      out.splice(i, 1);
    } else out[i] = { name: s.in, count };
  }
  return out;
}

/**
 * The same deck for another format: cards that are banned there give way to simple stand-ins in the deck's colours, a basic land if
 * nothing else fits. `left`: what is in the way and has no stand-in (the commander).
 */
export function legalVersion(deck: DeckList, format: FormatId, lookup: CardLookup): { deck: DeckList; swaps: CardSwap[]; left: string[] } {
  const leaders = deck.commanders.map((n) => resolve(lookup, n)).filter((c): c is ClientCard => !!c);
  const identity = WUBRG.filter((c) => leaders.some((l) => l.colorIdentity.includes(c)));
  const left = leaders.filter((c) => legalityIn(c, format) !== 'legal' || bannedAsCommander(c, format)).map((c) => c.name);
  const used = new Set([...deck.commanders, ...deck.cards.map((c) => c.name)].map((n) => resolve(lookup, n)?.id ?? normalizeName(n)));
  const basic = identity[0] ? BASICS[identity[0]] : 'Wastes';
  const swaps: CardSwap[] = [];
  for (const { name } of deck.cards) {
    const card = resolve(lookup, name);
    if (!card || legalityIn(card, format) === 'legal') continue;
    const pool = card.types.includes('land') ? [] : card.types.includes('artifact') || !card.colorIdentity.length ? STAND_INS.rock : card.colorIdentity.flatMap((c) => STAND_INS[c]);
    const pick = pool.map((n) => resolve(lookup, n)).find((c) => c && !used.has(c.id) && legalityIn(c, format) === 'legal' && c.colorIdentity.every((x) => identity.includes(x)));
    if (pick) used.add(pick.id);
    swaps.push({ out: name, in: pick?.name ?? basic });
  }
  return { deck: { ...deck, format, cards: applySwaps(deck.cards, swaps) }, swaps, left };
}

/** A ready-made deck for a format, or null when it cannot be played there. */
export function preconToDeck(p: PreconDeck, format?: 'commander'): DeckList;
export function preconToDeck(p: PreconDeck, format: FormatId): DeckList | null;
export function preconToDeck(p: PreconDeck, format: FormatId = 'commander'): DeckList | null {
  if (format === 'duel-commander' && !p.duelSwaps) return null;
  return { name: p.name, format, commanders: [...p.commanders], cards: applySwaps(p.cards, format === 'duel-commander' ? p.duelSwaps! : []) };
}

export function validateDeck(deck: DeckList, lookup: CardLookup, brackets: BracketData): DeckValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const fmt = FORMATS[deck.format] ?? FORMATS.commander;

  // Resolve
  const unknown = new Set<string>();
  const cmdCards: ClientCard[] = [];
  const allNames: string[] = [];
  for (const n of deck.commanders) {
    const c = resolve(lookup, n);
    if (!c) {
      unknown.add(n);
      allNames.push(n);
    } else {
      cmdCards.push(c);
      allNames.push(...namesForBracket(c, n));
    }
  }
  const entries: { card: ClientCard; count: number; asked: string }[] = [];
  let size = deck.commanders.length;
  for (const e of deck.cards) {
    size += e.count;
    const c = resolve(lookup, e.name);
    if (!c) {
      unknown.add(e.name);
      allNames.push(e.name);
    } else {
      entries.push({ card: c, count: e.count, asked: e.name });
      allNames.push(...namesForBracket(c, e.name));
    }
  }
  for (const u of unknown) errors.push(`Unknown card: "${u}"`);

  // Size
  if (size !== fmt.deckSize) {
    errors.push(`Deck has ${size} cards; ${fmt.name} decks must have exactly ${fmt.deckSize} (including commanders).`);
  }

  // Commanders
  if (deck.commanders.length === 0) errors.push('No commander chosen.');
  if (deck.commanders.length > 2) errors.push('A deck can have at most two commanders.');
  for (const c of cmdCards) {
    if (!c.canBeCommander) errors.push(`${c.name} cannot be a commander.`);
    if (bannedAsCommander(c, deck.format)) errors.push(`${c.name} is banned as a commander in ${fmt.name}.`);
  }
  if (deck.commanders.length === 1 && cmdCards.length === 1) {
    const only = cmdCards[0];
    if (only.partner?.kind === 'background') errors.push(`${only.name} is a Background and needs a commander with "Choose a Background".`);
    if (only.partner?.kind === 'doctor' || only.partner?.kind === 'doctorsCompanion') {
      /* fine alone */
    }
  }
  if (deck.commanders.length === 2 && cmdCards.length === 2) {
    if (cmdCards[0] === cmdCards[1]) errors.push('The two commanders must be different cards.');
    else {
      const why = checkPartnerPair(cmdCards[0], cmdCards[1]);
      if (why) errors.push(why);
    }
  }

  // Color identity of the deck
  const idSet = new Set<Color>();
  for (const c of cmdCards) for (const col of c.colorIdentity) idSet.add(col);
  const deckIdentity = WUBRG.filter((c) => idSet.has(c));

  // Legality of every distinct card (commanders too)
  const seen = new Set<string>();
  const checkLegal = (c: ClientCard) => {
    if (seen.has(c.id)) return;
    seen.add(c.id);
    const l = legalityIn(c, deck.format);
    if (l === 'banned') errors.push(`${c.name} is banned in ${fmt.name}.`);
    else if (l === 'not_legal') errors.push(`${c.name} is not legal in ${fmt.name}.`);
  };
  cmdCards.forEach(checkLegal);
  entries.forEach((e) => checkLegal(e.card));

  // Copies (commanders count toward singleton)
  const copies = new Map<string, { card: ClientCard; n: number }>();
  const bump = (c: ClientCard, n: number) => {
    const cur = copies.get(c.id);
    if (cur) cur.n += n;
    else copies.set(c.id, { card: c, n });
  };
  cmdCards.forEach((c) => bump(c, 1));
  entries.forEach((e) => bump(e.card, e.count));
  for (const { card, n } of copies.values()) {
    if (n > card.maxCopies) {
      errors.push(
        card.maxCopies === 1
          ? `${card.name}: ${n} copies (${fmt.name} is singleton).`
          : `${card.name}: ${n} copies (max ${card.maxCopies}).`,
      );
    }
  }

  // Color identity violations
  if (cmdCards.length > 0) {
    const checked = new Set<string>();
    for (const e of entries) {
      if (checked.has(e.card.id)) continue;
      checked.add(e.card.id);
      const bad = e.card.colorIdentity.filter((c) => !idSet.has(c));
      if (bad.length) {
        errors.push(
          `${e.card.name} (${idText(e.card.colorIdentity)}) has color identity outside the commander's (${idText(deckIdentity)}): ${bad.join('')}.`,
        );
      }
    }
  }

  // Warnings
  let lands = 0;
  for (const e of entries) if (e.card.types.includes('land')) lands += e.count;
  if (entries.length > 0) {
    if (lands === 0) warnings.push('This deck has no lands.');
    else if (lands < 30) warnings.push(`Only ${lands} lands in the 99; most Commander decks play 33-40.`);
  }

  const bracket = estimateBracket(allNames, brackets);
  return { ok: errors.length === 0, errors, warnings, size, colorIdentity: deckIdentity, bracket };
}

// ----------------------------------------------------------------- bracket ----

function lowerMap(names: string[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const n of names) m.set(normalizeName(n), n);
  return m;
}

/** Port of Forge's CommanderBracketCalculator. Bracket 5 is never assigned automatically. */
export function estimateBracket(cardNames: string[], brackets: BracketData): BracketEstimate {
  const deck = new Set(cardNames.map(normalizeName));
  const find = (list: string[]): string[] => {
    const lm = lowerMap(list);
    const out = new Set<string>();
    for (const n of deck) {
      const hit = lm.get(n);
      if (hit !== undefined) out.add(hit);
    }
    return [...out].sort((a, b) => a.localeCompare(b));
  };
  const gameChangers = find(brackets.gameChangers);
  const massLandDenial = find(brackets.massLandDenial);
  const extraTurns = find(brackets.extraTurns);
  const chainedExtraTurns = find(brackets.chainedExtraTurns);
  const earlyCombos: string[][] = [];
  const lateCombos: string[][] = [];
  for (const c of brackets.combos) {
    if (c.cards.length < 2) continue;
    if (c.cards.every((n) => deck.has(normalizeName(n)))) {
      (c.timing === 'early_game' ? earlyCombos : lateCombos).push([...c.cards]);
    }
  }
  const sortCombos = (a: string[], b: string[]) => a.join(' + ').localeCompare(b.join(' + '), undefined, { sensitivity: 'base' });
  earlyCombos.sort(sortCombos);
  lateCombos.sort(sortCombos);

  // Base is 2 (Core): per the official Commander Brackets, a deck with no Game Changers, mass land denial,
  // chained extra turns or two-card combos sits at Core — where the average precon is. Bracket 1 (Exhibition)
  // is a self-declared, theme-first level that can't be detected from a list, and 5 (cEDH) is declared too.
  let bracket = 2;
  const reasons: string[] = [];
  const raise = (to: number, why: string) => {
    reasons.push(why);
    if (to > bracket) bracket = to;
  };
  if (massLandDenial.length) raise(4, `Mass land denial (${massLandDenial.join(', ')}) puts the deck at bracket 4.`);
  if (chainedExtraTurns.length) raise(4, `Chained extra turns (${chainedExtraTurns.join(', ')}) put the deck at bracket 4.`);
  if (extraTurns.length >= 4) raise(4, `${extraTurns.length} extra-turn cards (${extraTurns.join(', ')}): bracket 4.`);
  else if (extraTurns.length === 3) raise(3, `3 extra-turn cards (${extraTurns.join(', ')}): bracket 3.`);
  else if (extraTurns.length === 2) raise(2, `2 extra-turn cards (${extraTurns.join(', ')}): bracket 2.`);
  else if (extraTurns.length === 1) reasons.push(`1 extra-turn card (${extraTurns[0]}) does not raise the bracket.`);
  if (gameChangers.length >= 4) raise(4, `${gameChangers.length} Game Changers (${gameChangers.join(', ')}): bracket 4.`);
  else if (gameChangers.length >= 1) raise(3, `${gameChangers.length} Game Changer${gameChangers.length > 1 ? 's' : ''} (${gameChangers.join(', ')}): bracket 3.`);
  if (lateCombos.length) raise(3, `Late-game two-card combo (${lateCombos.map((c) => c.join(' + ')).join('; ')}): bracket 3.`);
  if (earlyCombos.length) raise(4, `Early-game two-card combo (${earlyCombos.map((c) => c.join(' + ')).join('; ')}): bracket 4.`);
  if (reasons.length === 0) reasons.push('No Game Changers, mass land denial, extra-turn cards or known two-card combos found: Core (bracket 2), the level of a typical precon. Exhibition (1) is self-declared for theme-first decks.');

  const b = bracket as 1 | 2 | 3 | 4 | 5;
  return {
    bracket: b,
    label: BRACKET_LABELS[b],
    gameChangers,
    massLandDenial,
    extraTurns,
    chainedExtraTurns,
    earlyCombos,
    lateCombos,
    reasons,
  };
}
