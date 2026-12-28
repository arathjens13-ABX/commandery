import { addImplicitTargets } from '@commandery/shared';
import type { CardDef, CardFace, Color, ScriptAbility } from '@commandery/shared';

const COLOR_WORD: Record<string, Color> = { white: 'W', blue: 'U', black: 'B', red: 'R', green: 'G' };
const SUPERTYPES = ['Legendary', 'Basic', 'Snow', 'World'];
const CARD_TYPES = ['Creature', 'Artifact', 'Enchantment', 'Land', 'Planeswalker', 'Instant', 'Sorcery', 'Battle', 'Kindred', 'Tribal'];

export function parseLine(line: string): ScriptAbility | null {
  const m = /^([A-Z]+):(.*)$/.exec(line);
  const body = m ? m[2] : line;
  const parts = body.split('|').map((x) => x.trim());
  const params: Record<string, string> = {};
  let head = '';
  for (const p of parts) {
    const i = p.indexOf('$');
    if (i < 0) continue;
    const k = p.slice(0, i).trim();
    const v = p.slice(i + 1).trim();
    if (!head && (k === 'SP' || k === 'AB' || k === 'DB')) { head = k; params[k] = v; continue; }
    params[k] = v;
  }
  const lt = m ? m[1] : '';
  if (lt === 'A') {
    const kind = (head || 'AB') as 'SP' | 'AB' | 'DB';
    const api = params[kind] ?? '';
    delete params[kind];
    return addImplicitTargets({ kind, api, params, raw: line });
  }
  if (lt === 'T') return { kind: 'T', api: params.Mode ?? '', params, raw: line };
  if (lt === 'S') return { kind: 'S', api: params.Mode ?? '', params, raw: line };
  if (lt === 'R') return { kind: 'R', api: params.Event ?? '', params, raw: line };
  return null;
}

function manaCostOf(forge: string): string {
  const toks = forge.trim().split(/\s+/).filter(Boolean);
  return toks.map((t) => {
    if (/^\d+$/.test(t)) return `{${t}}`;
    if (t === 'no' || t === 'cost') return '';
    const u = t.toUpperCase();
    if (/^[WUBRG]$|^X$|^S$|^C$/.test(u)) return `{${u}}`;
    if (/^[2WUBRGP]+$/.test(u) && u.length === 2) return `{${u[0]}/${u[1]}}`;
    if (/^[WUBRG][WUBRG]P$/.test(u)) return `{${u[0]}/${u[1]}/P}`;
    return `{${u}}`;
  }).join('');
}

function cmcOf(cost: string | null): number {
  if (!cost) return 0;
  let n = 0;
  for (const m of cost.matchAll(/\{([^}]+)\}/g)) {
    const t = m[1];
    if (/^\d+$/.test(t)) n += parseInt(t, 10);
    else if (t === 'X') n += 0;
    else if (t.startsWith('2/')) n += 2;
    else n += 1;
  }
  return n;
}

function colorsOfCost(cost: string | null): Color[] {
  const out = new Set<Color>();
  for (const c of (cost ?? '').matchAll(/[WUBRG]/g)) out.add(c[0] as Color);
  return (['W', 'U', 'B', 'R', 'G'] as Color[]).filter((c) => out.has(c));
}

function parseFace(lines: string[]): CardFace {
  const f: CardFace = {
    name: '', manaCost: null, cmc: 0, colors: [], types: { supertypes: [], cardTypes: [], subtypes: [] }, typeLine: '', oracle: '',
    keywords: [], abilities: [], triggers: [], statics: [], replacements: [], svars: {},
  };
  let colorOverride: Color[] | null = null;
  for (const raw of lines) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const i = line.indexOf(':');
    if (i < 0) continue;
    const key = line.slice(0, i);
    const val = line.slice(i + 1).trim();
    switch (key) {
      case 'Name': f.name = val; break;
      case 'ManaCost': f.manaCost = val === 'no cost' ? null : manaCostOf(val); break;
      case 'Types': {
        const toks = val.split(/\s+/);
        for (const t of toks) {
          if (SUPERTYPES.includes(t)) f.types.supertypes.push(t);
          else if (CARD_TYPES.includes(t)) f.types.cardTypes.push(t === 'Tribal' ? 'Kindred' : t);
          else f.types.subtypes.push(t);
        }
        break;
      }
      case 'PT': { const [p, t] = val.split('/'); f.power = p; f.toughness = t; break; }
      case 'Loyalty': f.loyalty = val; break;
      case 'Defense': f.defense = val; break;
      case 'Colors': colorOverride = val.split(',').map((c) => COLOR_WORD[c.trim().toLowerCase()]).filter(Boolean); break;
      case 'K': f.keywords.push(val); break;
      case 'A': { const a = parseLine(line); if (a) f.abilities.push(a); break; }
      case 'T': { const a = parseLine(line); if (a) f.triggers.push(a); break; }
      case 'S': { const a = parseLine(line); if (a) f.statics.push(a); break; }
      case 'R': { const a = parseLine(line); if (a) f.replacements.push(a); break; }
      case 'SVar': { const j = val.indexOf(':'); if (j > 0) f.svars[val.slice(0, j)] = val.slice(j + 1).trim(); break; }
      case 'Oracle': f.oracle = val.replace(/\\n/g, '\n'); break;
      default: break;
    }
  }
  f.cmc = cmcOf(f.manaCost);
  f.colors = colorOverride ?? colorsOfCost(f.manaCost);
  const left = [...f.types.supertypes, ...f.types.cardTypes].join(' ');
  f.typeLine = f.types.subtypes.length ? `${left} — ${f.types.subtypes.join(' ')}` : left;
  return f;
}

function slug(n: string): string {
  return n.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function parseScript(text: string, opts: { commander?: boolean; maxCopies?: number } = {}): CardDef {
  const chunks = text.split(/^ALTERNATE\s*$/m);
  const faces = chunks.map((c) => parseFace(c.split('\n')));
  const front = faces[0];
  const ident = new Set<Color>(front.colors);
  for (const f of faces) {
    for (const c of f.colors) ident.add(c);
    for (const m of (f.manaCost ?? '').matchAll(/[WUBRG]/g)) ident.add(m[0] as Color);
    for (const m of f.oracle.matchAll(/\{([WUBRG])\}/g)) ident.add(m[1] as Color);
  }
  const isBasic = front.types.supertypes.includes('Basic');
  const legendaryCreature = front.types.supertypes.includes('Legendary') && front.types.cardTypes.includes('Creature');
  return {
    id: slug(front.name),
    name: front.name,
    layout: faces.length > 1 ? 'transform' : 'normal',
    faces,
    cmc: front.cmc,
    colorIdentity: (['W', 'U', 'B', 'R', 'G'] as Color[]).filter((c) => ident.has(c)),
    legal: { commander: 'legal', duelCommander: 'legal', brawl: 'legal', oathbreaker: 'legal' },
    canBeCommander: opts.commander ?? legendaryCreature,
    maxCopies: opts.maxCopies ?? (isBasic ? 999 : 1),
    gameChanger: false,
    bracketFlags: { massLandDenial: false, extraTurn: false, chainedExtraTurn: false },
  };
}
