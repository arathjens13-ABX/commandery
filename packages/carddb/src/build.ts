import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadCrossovers, writeArtFiles } from './printings.js';
import { createCardLookup, legalVersion, legalityIn, normalizeName, slugify, tokenArtId } from '@commandery/shared';
import type {
  BracketData,
  CardDef,
  CardFace,
  CardPicture,
  ClientCard,
  ClientToken,
  Color,
  FormatBanlists,
  Legality,
  PartnerKind,
  PreconDeck,
  TokenDef,
} from '@commandery/shared';
import {
  NON_TRADITIONAL,
  buildFace,
  cardIdentity,
  layoutOf,
  parseCardFile,
  type RawCard,
  type RawFace,
} from './script.js';
import { BRAWL_ALSO_ON_ARENA, BRAWL_BANLIST_DATE, BRAWL_MAX_SWAPS, BRAWL_NOT_ON_ARENA } from './brawl.js';
import { closestCard } from './closest.js';
import { DUEL_BANLIST_DATE, DUEL_BANNED, DUEL_BANNED_AS_COMMANDER, DUEL_BANNED_OTHER } from './duelCommander.js';
import { OATHBREAKER_BANLIST_DATE, OATHBREAKER_BANNED, OATHBREAKER_BANNED_OTHER } from './oathbreaker.js';
import { oathbreakerDecks } from './oathbreakerDecks.js';
import { fillTokenImages } from './tokenArt.js';
import { loadPictures, printingKey } from './pictures.js';
import { isPaperLegalPrinting, loadEditions, printingsOf, rankImagePrintings, rankTokenImages, rarityOf, type Printing } from './editions.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const FORGE_RES = resolve(process.env.FORGE_RES ?? join(HERE, '../../../vendor/forge/forge-gui/res'));
const OUT_DIR = resolve(process.env.CARDDB_OUT ?? join(HERE, '../../../data/generated'));

// ------------------------------------------------------------ warnings ----
const warnCounts = new Map<string, number>();
const warnSamples = new Map<string, string[]>();
function warnCat(cat: string, msg: string): void {
  warnCounts.set(cat, (warnCounts.get(cat) ?? 0) + 1);
  const s = warnSamples.get(cat) ?? [];
  if (s.length < 5) s.push(msg);
  warnSamples.set(cat, s);
}
const warnFor = (cat: string) => (m: string) => warnCat(cat, m);

function readText(path: string, cat: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch (e) {
    warnCat(cat, `${path}: ${(e as Error).message}`);
    return null;
  }
}

// ------------------------------------------------------------ cards ----
function listCardFiles(): { path: string; rebalanced: boolean; upcoming: boolean }[] {
  const root = join(FORGE_RES, 'cardsfolder');
  const out: { path: string; rebalanced: boolean; upcoming: boolean }[] = [];
  for (const d of readdirSync(root).sort()) {
    const dp = join(root, d);
    let st;
    try {
      st = statSync(dp);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;
    for (const f of readdirSync(dp).sort()) {
      if (f.endsWith('.txt')) out.push({ path: join(dp, f), rebalanced: d === 'rebalanced', upcoming: d === 'upcoming' });
    }
  }
  return out;
}

function parseListFile(name: string): string[] {
  const t = readText(join(FORGE_RES, 'lists', name), 'lists');
  if (!t) return [];
  const out: string[] = [];
  for (const raw of t.split(/\r?\n/)) {
    const i = raw.indexOf('#');
    const line = (i >= 0 ? raw.slice(0, i) : raw).trim();
    if (line) out.push(line);
  }
  return out;
}

function parseFormat(name: string): Record<string, string[]> {
  const t = readText(join(FORGE_RES, 'formats/Casual', name), 'formats');
  const out: Record<string, string[]> = {};
  if (!t) return out;
  for (const line of t.split(/\r?\n/)) {
    const m = /^(Banned|BannedAsCommander|BannedAsCompanion|Restricted|Sets|Additional):(.*)$/.exec(line.trim());
    if (m) out[m[1]] = m[2].split(m[1] === 'Sets' ? /[,;]/ : ';').map((s) => s.trim()).filter(Boolean);
  }
  return out;
}

const WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, twenty: 20, 'twenty-five': 25,
};

function computeMaxCopies(def: { faces: CardFace[] }): number {
  const front = def.faces[0];
  if (front.types.supertypes.includes('Basic')) return 999;
  const texts = [front.oracle, ...front.keywords];
  for (const k of front.keywords) {
    const m = /^DeckLimit:(\d+)/.exec(k);
    if (m) return parseInt(m[1], 10);
  }
  for (const t of texts) {
    if (/a deck can have any number of cards named/i.test(t)) return 999;
    const m = /a deck can have up to ([\w-]+) cards named/i.exec(t);
    if (m) {
      const n = /^\d+$/.test(m[1]) ? parseInt(m[1], 10) : WORD_NUM[m[1].toLowerCase()];
      if (n) return n;
    }
  }
  return 1;
}

function computePartner(front: CardFace): PartnerKind | undefined {
  for (const k of front.keywords) {
    if (k === 'Partner') return { kind: 'partner' };
    let m = /^Partner with:([^:]+)/.exec(k);
    if (m) return { kind: 'partnerWith', name: m[1].trim() };
    m = /^Partner:(.+)$/.exec(k);
    if (m) {
      const text = m[1].trim();
      return /^friends forever$/i.test(text) ? { kind: 'friendsForever' } : { kind: 'other', text };
    }
    if (k === 'Choose a Background') return { kind: 'chooseBackground' };
    if (k === "Doctor's companion") return { kind: 'doctorsCompanion' };
  }
  if (front.types.cardTypes.includes('Enchantment') && front.types.subtypes.includes('Background')) return { kind: 'background' };
  if (
    front.types.cardTypes.includes('Creature') &&
    front.types.supertypes.includes('Legendary') &&
    front.types.subtypes.includes('Doctor')
  )
    return { kind: 'doctor' };
  return undefined;
}

function computeCanBeCommander(front: CardFace, textLines: string[]): boolean {
  const legendary = front.types.supertypes.includes('Legendary');
  if (legendary && front.types.cardTypes.includes('Creature')) return true;
  if (front.types.cardTypes.includes('Enchantment') && front.types.subtypes.includes('Background')) return true;
  const subs = front.types.subtypes;
  if (legendary && front.types.cardTypes.includes('Artifact')) {
    if (subs.includes('Spacecraft')) return true;
    if (subs.includes('Vehicle') && front.power !== undefined) return true;
  }
  const re = /can be your commander/i;
  if (re.test(front.oracle)) return true;
  if (front.keywords.some((k) => re.test(k))) return true;
  return textLines.some((t) => re.test(t));
}

const pictures = loadPictures();
const crossovers = loadCrossovers();
const isCrossover = (set: string, collector: string) => crossovers.has(printingKey(set, collector));
const pictureOf = (i: { scryfallSet: string; collectorNumber: string }) => pictures.printings.get(printingKey(i.scryfallSet, i.collectorNumber));
/** For the browser */
function withPicture<T extends { scryfallSet: string; collectorNumber: string }>(image: T): T & { pic?: CardPicture } {
  const pic = pictureOf(image);
  return pic ? { ...image, pic } : image;
}

function toClient(c: CardDef): ClientCard {
  const front = c.faces[0];
  const out: ClientCard & { bannedAsCommander?: CardDef['bannedAsCommander'] } = {
    id: c.id,
    name: c.name,
    layout: c.layout,
    faces: c.faces.map((f) => {
      const o: ClientCard['faces'][number] = { name: f.name, manaCost: f.manaCost, typeLine: f.typeLine, oracle: f.oracle, colors: f.colors };
      if (f.power !== undefined) o.power = f.power;
      if (f.toughness !== undefined) o.toughness = f.toughness;
      if (f.loyalty !== undefined) o.loyalty = f.loyalty;
      if (f.defense !== undefined) o.defense = f.defense;
      return o;
    }),
    cmc: c.cmc,
    colorIdentity: c.colorIdentity,
    types: front.types.cardTypes.map((t) => t.toLowerCase()),
    subtypes: front.types.subtypes,
    legendary: front.types.supertypes.includes('Legendary'),
    legal: c.legal,
    canBeCommander: c.canBeCommander,
    maxCopies: c.maxCopies,
    gameChanger: c.gameChanger,
    bracketFlags: c.bracketFlags,
  };
  if (c.partner) out.partner = c.partner;
  if (c.image) out.image = withPicture(c.image);
  if (c.releaseDate) out.releaseDate = c.releaseDate;
  if (c.rarity) out.rarity = c.rarity;
  if (c.bannedAsCommander) out.bannedAsCommander = c.bannedAsCommander;
  return out;
}

function writeJson(name: string, data: unknown, pretty = false): number {
  const path = join(OUT_DIR, name);
  const s = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  writeFileSync(path, s);
  return Buffer.byteLength(s);
}

// ------------------------------------------------------------ main ----
function main(): void {
  const t0 = Date.now();
  if (!existsSync(join(FORGE_RES, 'cardsfolder'))) throw new Error(`FORGE_RES not found: ${FORGE_RES}`);
  mkdirSync(OUT_DIR, { recursive: true });

  // ---- editions
  const ed = loadEditions(join(FORGE_RES, 'editions'), warnFor('editions'));
  console.log(`editions: ${ed.editionCount} (${ed.missingScryfallCode.length} without ScryfallCode, using Code)`);

  // ---- raw cards
  const files = listCardFiles();
  const raws: RawCard[] = [];
  // Arvinox, the Mind Flail
  const flavorNames = new Map<string, string>();
  for (const f of files) {
    const t = readText(f.path, 'card-file');
    if (t === null) continue;
    try {
      const rc = parseCardFile(t, f.path, f.rebalanced, f.upcoming);
      if (!rc.blocks.length || (!rc.blocks[0].name && !rc.blocks[0].copyFaceFrom)) {
        warnCat('card-file', `no card in ${f.path}`);
        continue;
      }
      raws.push(rc);
      for (const m of t.matchAll(/^Variant:[^:]+:FlavorName:(.+)$/gm)) flavorNames.set(normalizeName(m[1].trim()), rc.blocks[0].name ?? '');
    } catch (e) {
      warnCat('card-file', `${f.path}: ${(e as Error).message}`);
    }
  }
  console.log(`card files: ${files.length}, parsed: ${raws.length}`);

  const frontByName = new Map<string, RawFace>();
  for (const r of raws) if (r.blocks[0].name && !frontByName.has(r.blocks[0].name)) frontByName.set(r.blocks[0].name, r.blocks[0]);

  // ---- lists / formats
  const gameChangers = parseListFile('gamechangers.txt');
  const mld = parseListFile('mass-land-denial.txt');
  const extraTurns = parseListFile('extra-turns.txt');
  const chained = parseListFile('chained-extra-turns.txt');
  const combos: BracketData['combos'] = [];
  let comboSkipped = 0;
  for (const line of parseListFile('commander-bracket-combos.txt')) {
    const parts = line.split('|').map((s) => s.trim());
    if (parts.length >= 3 && (parts[0] === 'early_game' || parts[0] === 'late_game') && parts[1] && parts[2]) {
      combos.push({ timing: parts[0], cards: [parts[1], parts[2]] });
    } else {
      comboSkipped++;
      warnCat('combos', `malformed combo line: ${line}`);
    }
  }
  const cmdFmt = parseFormat('Commander.txt');
  const brawlFmt = parseFormat('Brawl.txt');
  const brackets: BracketData = { gameChangers, massLandDenial: mld, extraTurns, chainedExtraTurns: chained, combos };
  const banlists: FormatBanlists = {
    commander: { banned: cmdFmt.Banned ?? [] },
    duelCommander: { banned: [...DUEL_BANNED, ...DUEL_BANNED_OTHER].sort((a, b) => a.localeCompare(b)), bannedAsCommander: DUEL_BANNED_AS_COMMANDER, updated: DUEL_BANLIST_DATE },
    brawl: { banned: brawlFmt.Banned ?? [], updated: BRAWL_BANLIST_DATE },
    oathbreaker: { banned: [...OATHBREAKER_BANNED, ...OATHBREAKER_BANNED_OTHER].sort((a, b) => a.localeCompare(b)), updated: OATHBREAKER_BANLIST_DATE },
  };
  const setOf = (xs: string[]) => new Set(xs.map(normalizeName));
  const gcSet = setOf(gameChangers);
  const mldSet = setOf(mld);
  const etSet = setOf(extraTurns);
  const cetSet = setOf(chained);
  const banCmd = setOf(banlists.commander.banned);
  const banDuel = setOf(banlists.duelCommander.banned);
  const banDuelCmdr = setOf(banlists.duelCommander.bannedAsCommander);
  const banBrawl = setOf(banlists.brawl.banned);
  const banOath = setOf(banlists.oathbreaker.banned);
  const arenaSets = new Set(brawlFmt.Sets ?? []);
  const arenaCards = setOf([...(brawlFmt.Additional ?? []), ...BRAWL_ALSO_ON_ARENA]);
  const notOnArena = setOf([...BRAWL_NOT_ON_ARENA]);

  // ---- build CardDefs
  const copySources = new Set<string>();
  const defs: CardDef[] = [];
  const printings: Printing[][] = [];
  const usedIds = new Map<string, number>();

  for (const rc of raws) {
    const nameWarn = warnFor('card-parse');
    try {
      const blocks: RawFace[] = [];
      for (const b of rc.blocks) {
        if (b.copyFaceFrom) {
          copySources.add(b.copyFaceFrom);
          const src = frontByName.get(b.copyFaceFrom);
          if (!src) {
            nameWarn(`${rc.file}: CopyFaceFrom:${b.copyFaceFrom} not found`);
            continue;
          }
          blocks.push(src);
        } else if (b.name) blocks.push(b);
        else nameWarn(`${rc.file}: face without Name`);
      }
      if (!blocks.length) continue;
      const faces = blocks.map((b) => buildFace(b, nameWarn));
      const layout = layoutOf(rc.alternateMode, faces.length);
      const name = layout === 'split' ? faces.map((f) => f.name).join(' // ') : faces[0].name;
      const front = faces[0];
      const cmc = layout === 'split' ? faces.reduce((a, f) => a + f.cmc, 0) : front.cmc;

      // printings
      const ps = printingsOf(ed, { name, layout, faces });

      // flags by any searchable name
      const searchable = new Set<string>([normalizeName(name), ...faces.map((f) => normalizeName(f.name))]);
      const anyIn = (s: Set<string>) => [...searchable].some((n) => s.has(n));
      const banKeys = new Set<string>([normalizeName(name), normalizeName(faces[0].name)]);
      if (layout === 'split') for (const f of faces) banKeys.add(normalizeName(f.name));
      const anyBan = (s: Set<string>) => [...banKeys].some((n) => s.has(n));

      const nonTrad =
        faces.some((f) => f.types.cardTypes.some((t) => NON_TRADITIONAL.has(t))) ||
        faces.some((f) => f.types.supertypes.includes('Ongoing'));
      const isRebalanced = rc.rebalanced || /^A-/.test(faces[0].name);
      const legalPrinting = ps.some(isPaperLegalPrinting);
      const legality = (ban: Set<string>): Legality => {
        if (nonTrad || isRebalanced) return 'not_legal';
        if (anyBan(ban)) return 'banned';
        if (!legalPrinting) return 'not_legal';
        return 'legal';
      };

      const ranked = rankImagePrintings(ps, isCrossover);
      const known = ranked.find((p) => pictures.printings.has(printingKey(p.set, p.collector)));
      const img = known ?? ranked[0];
      const standIn = known ? undefined : pictures.standIns.get(normalizeName(name));
      const today = new Date().toISOString().slice(0, 10);
      const datePool = ps.filter(isPaperLegalPrinting).length ? ps.filter(isPaperLegalPrinting) : ps;
      let dates = datePool.map((p) => p.date).filter((d) => d && d <= today).sort();
      if (!dates.length) dates = datePool.map((p) => p.date).filter(Boolean).sort();
      const first = [...datePool].filter((p) => p.date).sort((a, b) => a.date.localeCompare(b.date))[0];
      const textLines = rc.blocks[0].text ? [rc.blocks[0].text] : [];

      const def: CardDef = {
        id: '',
        name,
        layout,
        faces,
        cmc,
        colorIdentity: cardIdentity(faces),
        legal: {
          commander: legality(banCmd),
          duelCommander: legality(banDuel),
          brawl: anyBan(banBrawl) || ((ps.some((p) => arenaSets.has(p.code)) || anyBan(arenaCards)) && !anyBan(notOnArena)) ? legality(banBrawl) : 'not_legal',
          oathbreaker: legality(banOath),
        },
        canBeCommander: computeCanBeCommander(front, textLines),
        maxCopies: computeMaxCopies({ faces }),
        gameChanger: anyIn(gcSet),
        bracketFlags: { massLandDenial: anyIn(mldSet), extraTurn: anyIn(etSet), chainedExtraTurn: anyIn(cetSet) },
      };
      const partner = computePartner(front);
      if (partner) def.partner = partner;
      if (first) def.firstSet = first.set;
      if (anyBan(banDuelCmdr)) def.bannedAsCommander = { duelCommander: true };
      if (img) {
        def.image = { scryfallSet: img.set, collectorNumber: img.collector };
        const r = rarityOf(img.rarity);
        if (r) def.rarity = r;
      }
      if (standIn) def.image = { ...standIn };
      if (dates.length) def.releaseDate = dates[dates.length - 1];
      defs.push(def);
      printings.push(ps);
    } catch (e) {
      warnCat('card-build', `${rc.file}: ${(e as Error).message}`);
    }
  }

  let droppedHalves = 0;
  const kept: CardDef[] = [];
  defs.forEach((d, i) => {
    if (copySources.has(d.faces[0].name) && d.layout === 'normal' && printings[i].length === 0) droppedHalves++;
    else kept.push(d);
  });
  kept.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const d of kept) {
    const base = slugify(d.name) || 'card';
    const n = (usedIds.get(base) ?? 0) + 1;
    usedIds.set(base, n);
    if (n === 1) d.id = base;
    else {
      d.id = `${base}-${n}`;
      warnCat('id-collision', `${d.name} -> ${d.id}`);
    }
  }

  // ---- tokens
  const tokens: TokenDef[] = [];
  const tokDir = join(FORGE_RES, 'tokenscripts');
  for (const f of readdirSync(tokDir).sort()) {
    if (!f.endsWith('.txt')) continue;
    const t = readText(join(tokDir, f), 'token');
    if (t === null) continue;
    try {
      const rc = parseCardFile(t, f, false, false);
      if (!rc.blocks.length || !rc.blocks[0].name) {
        warnCat('token', `empty token ${f}`);
        continue;
      }
      const id = f.slice(0, -4);
      const tok: TokenDef = { id, face: buildFace(rc.blocks[0], warnFor('token')) };
      const ranked = rankTokenImages(ed.tokens.get(id), isCrossover).map((t) => ({ scryfallSet: t.set, collectorNumber: t.collector }));
      const ti = ranked.find(pictureOf);
      const alts = ranked.filter((t) => t !== ti);
      if (ti) tok.image = { ...ti, ...(alts.length ? { alts: alts.slice(0, 4) } : {}) };
      tokens.push(tok);
    } catch (e) {
      warnCat('token', `${f}: ${(e as Error).message}`);
    }
  }
  const ownPicture = tokens.filter((t) => t.image).length;
  fillTokenImages(tokens, kept);
  const clientTokens: ClientToken[] = tokens.map((t) => {
    const o: ClientToken = {
      id: t.id,
      name: t.face.name,
      typeLine: t.face.typeLine,
      colors: t.face.colors,
      oracle: t.face.oracle,
    };
    if (t.face.power !== undefined) o.power = t.face.power;
    if (t.face.toughness !== undefined) o.toughness = t.face.toughness;
    if (t.image) o.image = withPicture(t.image);
    return o;
  });

  // ---- precons
  const nameIndex = new Map<string, CardDef>();
  for (const d of kept) nameIndex.set(normalizeName(d.name), d);
  for (const d of kept) {
    for (const f of d.faces) {
      const k = normalizeName(f.name);
      if (!nameIndex.has(k)) nameIndex.set(k, d);
    }
  }
  const resolveName = (n: string): string | null => {
    const d = nameIndex.get(normalizeName(n)) ?? nameIndex.get(normalizeName(n.split('//')[0])) ?? nameIndex.get(normalizeName(flavorNames.get(normalizeName(n)) ?? ''));
    return d ? d.name : null;
  };
  const precons: PreconDeck[] = [];
  const unresolved: { deck: string; name: string }[] = [];
  const pdir = join(FORGE_RES, 'adventure/Realm of Legends/decks/starter/commanderprecon');
  const pfiles = existsSync(pdir) ? readdirSync(pdir).filter((f) => f.toLowerCase().endsWith('.dck')).sort() : [];
  const usedPre = new Set<string>();
  for (const f of pfiles) {
    const t = readText(join(pdir, f), 'precon');
    if (t === null) continue;
    try {
      let section = '';
      let rawName = '';
      let set = '';
      const cmdrs: string[] = [];
      const cards = new Map<string, { name: string; count: number }>();
      for (const raw of t.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line) continue;
        const h = /^\[(.+?)\]/.exec(line);
        if (h) {
          section = h[1].toLowerCase();
          continue;
        }
        if (section === 'metadata') {
          const m = /^name\s*=\s*(.*)$/i.exec(line);
          if (m) rawName = m[1].trim();
          const s = /^set\s*=\s*(.*)$/i.exec(line);
          if (s) set = s[1].trim();
          continue;
        }
        if (section !== 'commander' && section !== 'main') continue;
        const m = /^(\d+)\s+(.+)$/.exec(line);
        const count = m ? parseInt(m[1], 10) : 1;
        let nm = (m ? m[2] : line).split('|')[0].trim().replace(/\+$/, '').trim();
        const canon = resolveName(nm);
        if (!canon) unresolved.push({ deck: f, name: nm });
        else nm = canon;
        if (section === 'commander') {
          if (!cmdrs.includes(nm)) cmdrs.push(nm);
        } else {
          const cur = cards.get(nm);
          if (cur) cur.count += count;
          else cards.set(nm, { name: nm, count });
        }
      }
      const fm = /^([A-Z0-9]+)\s+-\s+(.*)\.dck$/i.exec(f);
      let name = rawName || (fm ? fm[2] : f.replace(/\.dck$/i, ''));
      let year: number | undefined;
      const tags = [...name.matchAll(/\s*\[([^\]]*)\]/g)].map((m) => m[1]);
      for (const tg of tags) {
        if (/^\d{4}$/.test(tg)) year = parseInt(tg, 10);
        else if (!set) set = tg;
      }
      name = name.replace(/\s*\[[^\]]*\]/g, '').trim();
      if (!set && fm) set = fm[1];
      let id = slugify(`${set}-${name}`);
      if (usedPre.has(id)) id += '-2';
      usedPre.add(id);
      const cmdSet = new Set(cmdrs);
      const deck: PreconDeck = { id, name, set, commanders: cmdrs, cards: [...cards.values()].filter((c) => !cmdSet.has(c.name)) };
      if (year) deck.year = year;
      if (!cmdrs.length) warnCat('precon', `${f}: no commander`);
      precons.push(deck);
    } catch (e) {
      warnCat('precon', `${f}: ${(e as Error).message}`);
    }
  }

  // ---- write
  const clients = kept.map(toClient);
  const lookup = createCardLookup(clients);
  const closest = closestCard(clients.filter((c) => legalityIn(c, 'brawl') === 'legal'));
  for (const p of precons) {
    const deck = { name: p.name, format: 'commander' as const, commanders: p.commanders, cards: p.cards };
    const duel = legalVersion(deck, 'duel-commander', lookup);
    if (!duel.left.length) p.swaps = { 'duel-commander': duel.swaps };
    if (p.cards.filter((c) => lookup(c.name)?.legal.brawl !== 'legal').length > BRAWL_MAX_SWAPS) continue;
    const brawl = legalVersion(deck, 'brawl', lookup, closest);
    if (!brawl.left.length) p.swaps = { ...p.swaps, brawl: brawl.swaps };
  }
  precons.push(...oathbreakerDecks());
  const sizes: Record<string, number> = {};
  sizes['cards.full.json'] = writeJson('cards.full.json', kept);
  sizes['cards.client.json'] = writeJson('cards.client.json', clients);
  sizes['tokens.json'] = writeJson('tokens.json', tokens);
  sizes['tokens.client.json'] = writeJson('tokens.client.json', clientTokens);
  sizes['precons.json'] = writeJson('precons.json', precons);
  sizes['brackets.json'] = writeJson('brackets.json', brackets);
  sizes['formats.json'] = writeJson('formats.json', banlists, true);

  const art = writeArtFiles(OUT_DIR, new Set([...kept.map((c) => c.id), ...tokens.map((t) => tokenArtId(t.id))]));

  let forgeCommit = 'unknown';
  try {
    forgeCommit = execFileSync('git', ['-C', resolve(FORGE_RES, '../..'), 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    warnCat('meta', 'could not read forge commit');
  }
  const count = (p: (d: CardDef) => boolean) => kept.filter(p).length;
  const layouts: Record<string, number> = {};
  for (const d of kept) layouts[d.layout] = (layouts[d.layout] ?? 0) + 1;
  const stats = {
    banned: count((d) => d.legal.commander === 'banned'),
    notLegal: count((d) => d.legal.commander === 'not_legal'),
    withImage: count((d) => !!d.image),
    canBeCommander: count((d) => d.canBeCommander),
    gameChangers: count((d) => d.gameChanger),
    layouts,
  };
  const meta = {
    cardCount: kept.length,
    commanderLegalCount: count((d) => d.legal.commander === 'legal'),
    tokenCount: tokens.length,
    preconCount: precons.length,
    builtAt: new Date().toISOString(),
    forgeCommit,
    unresolvedPreconCards: unresolved,
    stats,
    warnings: Object.fromEntries([...warnCounts.entries()]),
  };
  sizes['meta.json'] = writeJson('meta.json', meta, true);

  console.log('\n=== carddb build summary ===');
  console.log(`cards: ${kept.length} (dropped ${droppedHalves} standalone half-cards)`);
  console.log(`commander legal: ${meta.commanderLegalCount}, banned: ${stats.banned}, not_legal: ${stats.notLegal}`);
  console.log(`with image: ${stats.withImage}, can be commander: ${stats.canBeCommander}, game changers: ${stats.gameChangers}`);
  console.log(`layouts: ${JSON.stringify(layouts)}`);
  const direct = (xs: { image?: { pic?: CardPicture } }[]) => `${xs.filter((x) => x.image?.pic).length} of ${xs.length}`;
  console.log(`pictures known without asking Scryfall: ${direct(clients)} cards, ${direct(clientTokens)} tokens`);
  console.log(`printings to choose from: ${art.printings} of ${art.cards} cards and tokens`);
  console.log(`tokens: ${tokens.length} (${tokens.filter((t) => t.image).length} with image, ${ownPicture} of their own)`);
  console.log(`precons: ${precons.length}, unresolved precon cards: ${unresolved.length}`);
  console.log(`combos: ${combos.length} (skipped ${comboSkipped})`);
  for (const [k, v] of Object.entries(sizes)) console.log(`  ${k}: ${(v / 1024 / 1024).toFixed(2)} MB`);
  if (warnCounts.size) {
    console.log('warnings:');
    for (const [cat, n] of warnCounts) console.log(`  ${cat}: ${n}  e.g. ${(warnSamples.get(cat) ?? []).slice(0, 3).join(' || ')}`);
  } else console.log('warnings: none');
  console.log(`forge commit ${forgeCommit}; done in ${((Date.now() - t0) / 1000).toFixed(1)}s -> ${OUT_DIR}`);
  void (null as unknown as Color);
}

main();
