// "Does the result look right?" checks for the nightly test games. They compare the table before and after each spell or
// ability resolves with what the printed text plainly says, independently of the card script. Only sentences with one fixed
// meaning are read ("Draw two cards."), everything conditional is skipped. Another card on the table can legitimately change
// a single result (a token doubler, "can't gain life"), so one mismatch proves nothing: the runner counts passes and failures
// per card and only reports cards that are wrong most of the time.
import type { G } from '../../core.js';
import type { StackItem, GameObject } from '../../state.js';
import { chars, hasKeyword } from '../../characteristics.js';

export interface Check { card: string; check: string; ok: boolean; detail?: string }
export interface Snap {
  /** what resolves, and the whole card (an ability's own text can leave out part of what it does) */
  text: string; printed: string; name: string;
  life: Record<string, number>; hand: Record<string, number>; library: Record<string, number>; tokens: Record<string, number>;
  targets: { id: string; kind: 'player' | 'object'; zone?: string; damage: number; p1p1: number; power: number | null; toughness: number | null; loyalty: number; safe: boolean; tapped: boolean; types: string[]; name: string }[];
  selfP1P1: number; stack: string[];
}

const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const num = (s: string): number => WORDS[s.toLowerCase()] ?? parseInt(s, 10);
const N = '(an?|one|two|three|four|five|six|seven|eight|nine|ten|\\d+)';
const re = (s: string) => new RegExp('^' + s.replace(/<N>/g, N) + '$', 'i');

/** Rules text with reminder text dropped and the card's own name replaced by "~". */
export function plainText(text: string, name: string): string {
  const short = name.split(',')[0];
  let t = text.replace(/\([^)]*\)/g, '').replace(/\[\[o\d+\]\]/g, '~').split(name).join('~');
  if (short.length > 3) t = t.split(short).join('~');
  return t.replace(/CARDNAME/g, '~').trim();
}

/** The unconditional sentences of what happens when this resolves. Empty when the text as a whole can't be read plainly. */
export function sentences(text: string, setsUp = false): string[] {
  // "Whenever you cast a creature spell this turn, draw a card" on a sorcery or activated ability only sets that up
  if (setsUp && /^(When|Whenever|At)\b/i.test(text)) return [];
  if (/\binstead\b|\bchoose\b|[•]|\bunless\b|\bX\b|\bif\b|\brepeat\b|\bwould\b|\bkicke[rd]\b|\bfor each\b|\bequal to\b|\bthat many\b|\bmay\b/i.test(text)) return [];
  // "When ... , effect" and "cost: effect"
  const body = text.replace(/^(When|Whenever|At)\b[^,]*, /i, '').replace(/^[^."]*?: /, '');
  return body.split(/\.\s+|\.$|\n|, then /).map((s) => s.trim().replace(/^then /i, '')).filter(Boolean);
}

const count = <T>(ids: T[]) => ids.length;
const tokensOf = (g: G, p: string) => g.s.battlefield.reduce((a, id) => a + (g.s.objects[id]?.isToken && g.s.objects[id].controller === p ? 1 : 0), 0);

export function snapshot(g: G, item: StackItem): Snap {
  let text = item.text ?? '', name = item.sourceName;
  const o = item.kind === 'spell' ? g.obj(item.id) : undefined;
  if (o) {
    name = g.nameOf(o);
    const c = chars(g, o);
    text = c.types.some((t) => t === 'instant' || t === 'sorcery') && !o.copyFace ? g.face(o).oracle : '';
    // cast for an alternative cost, spliced, fused, awakened: the printed text is not the whole story
    if (item.alt || item.kicked || item.scratch?.splices) text = '';
    // an Omen shuffles itself into the library, which throws the card counts off by one
    if (g.face(o).types.subtypes.includes('Omen')) text = '';
  }
  const srcObj = g.obj(item.sourceId) ?? item.sourceLki?.obj;
  const by = (f: (p: string) => number) => Object.fromEntries(g.s.players.map((p) => [p.id, f(p.id)]));
  const tg = Object.values(item.targets ?? {}).flat();
  return {
    text: plainText(text, name), printed: srcObj && !srcObj.faceDown ? plainText(g.face(srcObj).oracle, name) : '', name,
    life: by((p) => g.player(p).life), hand: by((p) => count(g.s.lists[p].hand)), library: by((p) => count(g.s.lists[p].library)), tokens: by((p) => tokensOf(g, p)),
    targets: tg.map((t) => {
      const x = t.kind === 'object' ? g.obj(t.id) : undefined;
      const c = x ? chars(g, x) : undefined;
      return {
        id: t.id, kind: t.kind, zone: x?.zone, damage: x?.damage ?? 0, p1p1: x?.counters.P1P1 ?? 0, power: c?.power ?? null, toughness: c?.toughness ?? null, loyalty: x?.counters.LOYALTY ?? x?.counters.DEFENSE ?? 0, tapped: !!x?.tapped, types: c?.types ?? [], name: c?.name ?? '',
        safe: !!x && !!c && (hasKeyword(c, 'Indestructible') || (x.counters.SHIELD ?? 0) > 0 || /regenerat|can't be|prevent|protection|umbra|totem/i.test(c.text) || c.keywords.some((k) => /protection|umbra|totem/i.test(k))),
      };
    }),
    selfP1P1: g.obj(item.sourceId)?.counters.P1P1 ?? 0, stack: g.s.stack.map((x) => x.id),
  };
}

/** Compare the table with what the text says. `item` has just finished resolving; triggers it caused are still waiting. */
export function verify(g: G, item: StackItem, b: Snap): Check[] {
  const out: Check[] = [];
  const add = (check: string, ok: boolean, detail: string) => { out.push({ card: b.name, check, ok, ...(ok ? {} : { detail }) }); };
  const s = g.s;
  if (item.kind === 'spell') enters(g, item, add);
  const me = item.controller;
  const alive = (p: string) => s.players.find((x) => x.id === p)?.status === 'playing';
  if (!alive(me) || s.status === 'finished') return out;
  // a target that has become illegal makes the outcome partly or wholly void
  if (b.targets.some((t) => t.kind === 'object' ? t.zone === undefined : !alive(t.id))) return out;
  const last = s.log.slice(-6).map((l) => l.text).join('\n');
  if (/fizzles|no longer true|chooses not to use|not automated/.test(last)) return out;
  const list = sentences(b.text, item.kind !== 'triggered');
  if (!list.length) return out;
  const one = (r: RegExp) => (b.text.match(r) ?? []).length === 1;
  const T = b.targets.length === 1 ? b.targets[0] : undefined;
  const now = T?.kind === 'object' ? g.obj(T.id) : undefined;
  const opps = s.players.filter((p) => p.status === 'playing' && p.id !== me).map((p) => p.id);
  const libOnly = !/library|mill|surveil|shuffle|cascade|discover|manifest|cloak|explore|connive|investigate/i.test(b.text);
  for (const raw of list) {
    // an ability another card gave it (Plains: draw a card) says nothing about this card
    if (item.kind !== 'spell' && !b.printed.toLowerCase().includes(raw.toLowerCase())) continue;
    const sen = raw.replace(/^you /i, '');
    let m: RegExpExecArray | null;
    if ((m = re('draw <N> cards?').exec(sen)) && one(/\bdraws?\b/gi) && libOnly) {
      const n = num(m[1]), got = b.library[me] - s.lists[me].library.length;
      if (b.library[me] > n) add('draw', got === n, `should draw ${n}, library went down by ${got}`);
    } else if ((m = re('gain <N> life').exec(sen)) && one(/\blife\b/gi) && !/damage|lifelink/i.test(b.text)) {
      const got = g.player(me).life - b.life[me];
      add('gain life', got === num(m[1]), `should gain ${num(m[1])}, life changed by ${got}`);
    } else if ((m = re('(?:each|target) opponent loses <N> life(?: and you gain <N> life)?').exec(sen)) && !/damage/i.test(b.text)) {
      const who = /^each/i.test(sen) ? opps : T?.kind === 'player' ? [T.id] : [];
      for (const p of who.slice(0, 1)) add('opponent loses life', b.life[p] - g.player(p).life >= num(m[1]), `should lose ${num(m[1])}, life changed by ${g.player(p).life - b.life[p]}`);
    } else if ((m = re('~ deals <N> damage to (?:any target|target [^,]+)').exec(sen)) && T && one(/damage/gi) && !/ and /.test(sen)) {
      const n = num(m[1]);
      if (T.kind === 'player') add('damage', b.life[T.id] - g.player(T.id).life >= n, `should deal ${n}, life changed by ${g.player(T.id).life - b.life[T.id]}`);
      else if (T.zone === 'battlefield' && !T.safe && T.types.some((x) => /creature|planeswalker|battle/.test(x))) add('damage', !now || now.damage >= T.damage + n || (now.counters.LOYALTY ?? now.counters.DEFENSE ?? 0) < T.loyalty || (now.counters.M1M1 ?? 0) > 0, `should deal ${n}, damage went from ${T.damage} to ${now?.damage}`);
    } else if (/^destroy target [^,]+$/i.test(sen) && T?.kind === 'object' && T.zone === 'battlefield' && !T.safe) add('destroy', !now || now.zone !== 'battlefield', 'the target is still on the battlefield');
    else if (/^exile target [^,]+$/i.test(sen) && T?.kind === 'object') add('exile', !now || now.zone !== T.zone, `the target is still in ${T.zone}`);
    else if (/^return target [^,]+ to (its|their) owner's hand$/i.test(sen) && T?.kind === 'object') add('return to hand', !now || now.zone !== T.zone, `the target is still in ${T.zone}`);
    else if (/^counter target [^,]*spell$/i.test(sen) && T?.kind === 'object') {
      const x = T.zone === 'stack' ? now : undefined;
      if (!x || !/can't be countered/i.test(chars(g, x).text)) add('counter', !s.stack.some((i) => i.id === T.id), 'the target spell is still on the stack');
    } else if (/^tap target [^,]+$/i.test(sen) && now?.zone === 'battlefield' && T) add('tap', now.tapped, 'the target is still untapped');
    else if (/^untap target [^,]+$/i.test(sen) && now?.zone === 'battlefield' && T) add('untap', !now.tapped, 'the target is still tapped');
    else if ((m = re('create <N> [^,]*tokens?').exec(sen)) && one(/\bcreate\b/gi)) {
      const got = tokensOf(g, me) - b.tokens[me];
      add('create tokens', got >= num(m[1]), `should create ${num(m[1])}, tokens changed by ${got}`);
    } else if ((m = re('put <N> \\+1/\\+1 counters? on target [^,]+').exec(sen)) && T && now?.zone === 'battlefield') add('+1/+1 counters', (now.counters.P1P1 ?? 0) >= T.p1p1 + num(m[1]) || (now.counters.M1M1 ?? 0) > 0, `should add ${num(m[1])}, went from ${T.p1p1} to ${now.counters.P1P1 ?? 0}`);
    else if ((m = re('put <N> \\+1/\\+1 counters? on ~').exec(sen)) && item.kind !== 'spell') {
      const me2 = g.obj(item.sourceId);
      if (me2?.zone === 'battlefield') add('+1/+1 counters', (me2.counters.P1P1 ?? 0) >= b.selfP1P1 + num(m[1]) || (me2.counters.M1M1 ?? 0) > 0, `should add ${num(m[1])}, went from ${b.selfP1P1} to ${me2.counters.P1P1 ?? 0}`);
    } else if ((m = /^target creature gets ([+-]\d+)\/([+-]\d+) until end of turn$/i.exec(sen)) && T && now?.zone === 'battlefield' && one(/\bgets\b/gi) && one(/counter|\bgets\b/gi)) {
      const c = chars(g, now);
      if (T.power !== null && T.toughness !== null) add('power/toughness change', c.power === T.power + +m[1] && c.toughness === T.toughness + +m[2], `should get ${m[1]}/${m[2]}, went from ${T.power}/${T.toughness} to ${c.power}/${c.toughness}`);
    } else if ((m = re('target (?:player|opponent) discards <N> cards?').exec(sen)) && T?.kind === 'player' && one(/discard/gi) && !/draw/i.test(b.text) && T.id !== me) {
      const want = Math.min(num(m[1]), b.hand[T.id]);
      add('discard', b.hand[T.id] - s.lists[T.id].hand.length >= want, `should discard ${want}, hand changed by ${s.lists[T.id].hand.length - b.hand[T.id]}`);
    } else if ((m = re('(target (?:player|opponent) mills|mill) <N> cards?').exec(sen)) && one(/\bmills?\b/gi) && !/draw|library|scry|surveil/i.test(b.text + b.printed)) {
      const p = /^target/i.test(m[1]) ? (T?.kind === 'player' ? T.id : undefined) : me;
      if (p) { const want = Math.min(num(m[2]), b.library[p]); add('mill', b.library[p] - s.lists[p].library.length === want, `should mill ${want}, library went down by ${b.library[p] - s.lists[p].library.length}`); }
    }
  }
  return out;
}

/** With a single "target <type>" in the text, whatever was targeted must be of that type. */
export function wrongTargets(item: StackItem, b: Snap): { sig: string; card: string; detail: string }[] {
  const out: { sig: string; card: string; detail: string }[] = [];
  // a modal card may be on a mode whose target only the reminder text names ("Earthbend 2")
  if (b.text.includes('•')) return out;
  const m = [...b.text.matchAll(/\b(any target|target (?:tapped |untapped |attacking |blocking |nontoken |legendary )*(creature|artifact|enchantment|land|planeswalker|player|opponent))\b(?! (?:or|and|card|cards|spell|creature|land|enchantment|artifact|planeswalker)\b)(?!,)/gi)];
  if (m.length !== 1 || (b.text.match(/\btargets?\b/gi) ?? []).length !== 1 || !b.targets.length || item.alt) return out;
  // "target planeswalker that was activated this turn or tapped creature"
  if (/^[^.\n]*\bor\b/i.test(b.text.slice(m[0].index + m[0][0].length))) return out;
  const want = (m[0][2] ?? 'any').toLowerCase();
  for (const t of b.targets) {
    if (t.kind === 'object' && t.zone !== 'battlefield') continue; // gone or in another zone by now
    const ok = want === 'any' ? t.kind === 'player' || !t.types.length || t.types.some((x) => ['creature', 'planeswalker', 'battle'].includes(x))
      : want === 'player' || want === 'opponent' ? t.kind === 'player' : t.kind === 'object' && t.types.includes(want);
const what = t.kind === 'player' ? 'a player' : want === 'any' ? 'permanents that are not creatures, planeswalkers or battles' : 'something else';
    if (!ok) out.push({ sig: `"${want === 'any' ? 'any target' : `target ${want}`}" can pick ${what}`, card: b.name, detail: `targeted ${t.kind === 'player' ? 'a player' : `${t.name} (${t.types.join(' ')})`}. Text: "${b.text.slice(0, 200)}"` });
  }
  return out;
}

/** A permanent spell that has just resolved: enters tapped / with counters, and its enters trigger is waiting. */
function enters(g: G, item: StackItem, add: (check: string, ok: boolean, detail: string) => void): void {
  const id = newest(g, item);
  if (!id) return;
  const o = g.s.objects[id];
  if (o.faceDown || o.copyFace || item.alt) return;
  const text = plainText(g.face(o).oracle, g.nameOf(o));
  // a trigger with a condition of its own ("if you control an enchantment") is right not to happen without it
  const conditional = g.face(o).triggers.some((t) => Object.keys(t.params).some((k) => /^(IsPresent|CheckSVar|Condition)/.test(k)));
  for (const line of text.split('\n').map((l) => l.trim())) {
    if (/^(~|this \w+) enters tapped\.?$/i.test(line)) add('enters tapped', o.tapped, 'it entered untapped');
    const c = /^(?:~|this \w+) enters with (an?|one|two|three|four|five|six|\d+) ([+-]\d\/[+-]\d|\w+) counters? on it\.?$/i.exec(line);
    if (c) {
      const pt = /^([+-])(\d)\/([+-])(\d)$/.exec(c[2]);
      const key = pt ? `${pt[1] === '+' ? 'P' : 'M'}${pt[2]}${pt[3] === '+' ? 'P' : 'M'}${pt[4]}` : c[2].toUpperCase();
      add('enters with counters', (o.counters[key] ?? 0) >= num(c[1]), `should have ${num(c[1])} ${c[2]} counters, has ${JSON.stringify(o.counters)}`);
    }
    if (!conditional && /^When (~|this \w+) enters, /i.test(line) && !/ enters, (if|when) /i.test(line)) add('enters trigger', g.s.pending.some((t) => t.source === id) || g.s.stack.some((x) => x.sourceId === id), 'its "when this enters" ability did not trigger');
  }
}
function newest(g: G, item: StackItem): string | undefined {
  const last = g.s.battlefield[g.s.battlefield.length - 1];
  const cardId = cardIds.get(item);
  return last && cardId && g.s.objects[last]?.cardId === cardId ? last : undefined;
}
const cardIds = new WeakMap<StackItem, string>();
/** Remember which card a spell is before it leaves the stack (it gets a new object id on the battlefield). */
export function noteSpell(g: G, item: StackItem): void { const id = item.kind === 'spell' ? g.obj(item.id)?.cardId : null; if (id) cardIds.set(item, id); }

/** Rules that must hold whenever a player has priority. Each problem names the card (or player rule) involved. */
export function tableProblems(g: G): { sig: string; card: string; detail: string }[] {
  const out: { sig: string; card: string; detail: string }[] = [];
  const s = g.s;
  if (s.pending.length) return out;
  const cantLose = s.battlefield.some((id) => { const o: GameObject | undefined = s.objects[id]; return !!o && !!o.cardId && /can't lose|don't lose|doesn't lose|can't win/i.test(g.face(o).oracle); });
  for (const p of g.alivePlayers()) {
    if (!cantLose && p.life <= 0) out.push({ sig: 'player at 0 life still playing', card: '', detail: `life ${p.life}` });
    if (!cantLose && p.poison >= 10) out.push({ sig: 'player with 10 poison still playing', card: '', detail: `poison ${p.poison}` });
    for (const [k, v] of Object.entries(p.mana as unknown as Record<string, unknown>)) if (typeof v === 'number' && (v < 0 || !Number.isFinite(v))) out.push({ sig: 'mana pool is negative or not a number', card: '', detail: `${k}=${v}` });
  }
  for (const o of g.inZone('battlefield')) {
    const c = chars(g, o);
    const name = c.name;
    if (c.types.includes('creature')) {
      if (c.toughness !== null && c.toughness <= 0) out.push({ sig: 'creature with 0 toughness stays on the table', card: name, detail: `${c.power}/${c.toughness}` });
      if (Number.isNaN(c.power as number) || Number.isNaN(c.toughness as number)) out.push({ sig: 'power or toughness is not a number', card: name, detail: `${c.power}/${c.toughness}` });
    }
    for (const [k, v] of Object.entries(o.counters)) if (!Number.isInteger(v) || v < 0) out.push({ sig: 'counters are negative or not a whole number', card: name, detail: `${k}=${v}` });
    if (!s.players.some((p) => p.id === o.controller && p.status === 'playing')) out.push({ sig: 'permanent controlled by a player who left', card: name, detail: o.controller });
  }
  return out;
}

/** Real cards per owner (not tokens or copies): a card must never vanish from the game. */
export function cardCounts(g: G): Record<string, number> {
  const n: Record<string, number> = {};
  for (const o of Object.values(g.s.objects)) if (!o.variant) n[o.owner] = (n[o.owner] ?? 0) + (!o.isToken && o.cardId ? 1 : 0) + (o.mergedParts?.filter((m) => !m.isToken && m.cardId).length ?? 0);
  return n;
}
