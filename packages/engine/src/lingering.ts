// Everything that is still going on after the card that started it resolved, plus what the cards on the table do to the
// rest of it, as short lines for the "In effect" list. Display only: no rule reads this.
import type { LingeringEffect, ObjectId, PlayerId, ScriptAbility, ZoneName } from '@commandery/shared';
import type { G } from './core.js';
import type { ContEffect, DelayedTrigger, GameObject, Mods } from './state.js';
import { playGrantActive } from './cast.js';
import { chars } from './characteristics.js';
import { keywordArg, keywordName } from './registry.js';
import { cleanText } from './sanitize.js';
import { describeFilter } from './text.js';
import { conditionOk, ctxForSource } from './values.js';

const list = (xs: string[]): string => (xs.length < 2 ? xs[0] ?? '' : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);
const signed = (n: number): string => (n < 0 ? String(n) : `+${n}`);
const COLOR: Record<string, string> = { W: 'white', U: 'blue', B: 'black', R: 'red', G: 'green' };
const sentence = (t: string): string => { const s = t.trim(); return s ? s[0].toUpperCase() + s.slice(1) : ''; };

/** "Protection:Card.Red:red" / "Ward:2" / "CARDNAME can't block." as a player would say it. */
function keywordSay(k: string): string {
  if (/CARDNAME|\s.*\s/.test(k) && !/^[A-Z][\w ]*:/.test(k)) return cleanText(k, { name: 'it' }).replace(/\.$/, '');
  const name = keywordName(k), arg = keywordArg(k);
  if (/^Protection$/i.test(name) && arg) return `protection from ${arg.split(':').at(-1)!.toLowerCase()}`;
  if (/^Hexproof$/i.test(name) && arg) return `hexproof from ${arg.split(':').at(-1)!.toLowerCase()}`;
  return name.toLowerCase() + (/^(\d+|(\{[^}]+\})+)$/.test(arg) ? ` ${arg}` : '');
}

function scriptSay(ab: ScriptAbility, name: string): string {
  const p = ab.params;
  return cleanText(p.TriggerDescription ?? p.Description ?? p.SpellDescription, { name }).trim();
}

/** What a continuous effect does to the cards it affects, or '' for bookkeeping that has nothing to say. */
function modsSay(g: G, m: Mods, name: string): string {
  const out: string[] = [];
  if (m.control) out.push(`${g.player(m.control).name} controls it`);
  if (m.copyFace) out.push(`is a copy of ${m.copyFace.name}`);
  if (m.setPower !== undefined || m.setToughness !== undefined) {
    out.push(m.setPower !== undefined && m.setToughness !== undefined ? `is ${m.setPower}/${m.setToughness}` : m.setPower !== undefined ? `has base power ${m.setPower}` : `has base toughness ${m.setToughness}`);
  }
  const becomes = [...(m.setColors ?? m.addColors ?? []).map((c) => COLOR[c]), ...(m.allCreatureTypes ? ['every creature type'] : []), ...(m.addSubtypes ?? []), ...(m.addTypes ?? [])].filter(Boolean);
  const noun = m.addTypes?.length || m.addSubtypes?.length;
  if (becomes.length) out.push(`is ${noun && !m.allCreatureTypes ? (/^[aeiou]/i.test(becomes[0]) ? 'an ' : 'a ') : ''}${becomes.join(' ')}`);
  if (m.addPower || m.addToughness) out.push(`gets ${signed(m.addPower ?? 0)}/${signed(m.addToughness ?? 0)}`);
  if (m.switchPT) out.push('has its power and toughness switched');
  if (m.removeAllAbilities) out.push('loses all abilities');
  const lost = [...(m.removeKeywords ?? []), ...(m.cantHaveKeywords ?? [])];
  if (lost.length) out.push(`loses ${list(lost.map(keywordSay))}`);
  const kws = (m.addKeywords ?? []).map((k) => ({ plain: !/CARDNAME/.test(k), say: keywordSay(k) }));
  const has = [...new Set(kws.filter((k) => k.plain).map((k) => k.say))];
  if (has.length) out.push(`has ${list(has)}`);
  out.push(...new Set(kws.filter((k) => !k.plain).map((k) => k.say.replace(/^it('s)? /, (_m, s) => (s ? 'has its ' : '')))));
  if (m.goadedBy) out.push(`is goaded by ${g.player(m.goadedBy).name}: it attacks each combat, and someone else if able`);
  if (m.mustAttack) out.push('attacks if able');
  if (m.cantAttack || m.cantBlock) out.push(`can't ${m.cantAttack && m.cantBlock ? 'attack or block' : m.cantAttack ? 'attack' : 'block'}`);
  if (m.gainedAbilities) out.push("has another card's activated abilities");
  for (const s of m.addScripts ?? []) { const t = scriptSay(s.ab, name); if (t) out.push(`has "${t}"`); }
  return out.join(', ');
}

/** How long an effect lasts, and whose turn that is about. */
function lasts(e: ContEffect): Pick<LingeringEffect, 'until' | 'untilPlayer'> {
  if (e.onlyTurnOf) return { until: 'duringTurn', untilPlayer: e.onlyTurnOf };
  if (e.whileCounter) return { until: 'counter' };
  switch (e.duration) {
    case 'eot': return { until: 'turn' };
    case 'endOfCombat': return { until: 'combat' };
    case 'yourNextTurn': case 'yourNextUntap': case 'yourNextUpkeep': return { until: 'nextTurn', untilPlayer: e.untilPlayer ?? e.controller };
    case 'nextEndStep': return { until: 'turn' };
    case 'nextTurnEnd': return { until: 'endOfNextTurn' };
    case 'whileControl': return { until: 'control' };
    case 'whileSource': case 'untilLeaves': return { until: e.ends?.untap ? 'tapped' : 'card' };
    case 'forever': return { until: 'game' };
  }
}

const PHASE: Record<string, string> = {
  Upkeep: 'upkeep', Draw: 'draw step', Main1: 'first main phase', Main2: 'second main phase', BeginCombat: 'combat', EndCombat: 'end of combat', 'End of Turn': 'end step', Cleanup: 'cleanup step',
};
const DOES: Record<string, string> = { Sacrifice: 'sacrifice it', SacrificeAll: 'sacrifice them', Destroy: 'destroy it', Draw: 'draw a card', LosesGame: 'lose the game' };

/** An ability waiting for its moment ("at the beginning of the next end step, sacrifice it"). */
function delayedSay(d: DelayedTrigger): string {
  const t = cleanText(d.params.TriggerDescription ?? d.params.SpellDescription, { name: d.sourceName, ability: cleanText(d.execute.params.SpellDescription, { name: d.sourceName }) });
  if (t) return t;
  // internal clean-up triggers ("forget the card when it moves") have no words, and are nobody's business
  if (d.params.Static === 'True' || d.mode !== 'Phase') return '';
  const p = d.execute.params;
  const does = cleanText(p.SpellDescription, { name: d.sourceName }) || (d.execute.api === 'ChangeZone' && p.Destination ? (p.Destination === 'Exile' ? 'exile it' : p.Destination === 'Hand' ? "return it to its owner's hand" : p.Destination === 'Battlefield' ? 'return it to the battlefield' : '') : DOES[d.execute.api]);
  return does ? `At the next ${PHASE[d.params.Phase] ?? 'step'}, ${does[0].toLowerCase()}${does.slice(1)}` : '';
}

/** Lines about the card itself, or about what it is attached to, are read off that card; the rest of the table needs telling. */
const OWN = /^(Card|Creature|Permanent|Land|Artifact|Enchantment|Planeswalker|Aura|Equipment)\.(Self|EquippedBy|EnchantedBy|AttachedBy|FortifiedBy)\b/;
const SUBJECTS = ['Affected', 'ValidCard', 'ValidCards', 'ValidSource', 'ValidAttacker', 'ValidAttackers', 'ValidBlocker', 'ValidTarget', 'ValidTgts', 'ValidCause', 'ValidLKI'];
const wide = (p: Record<string, string>): boolean => {
  const said = SUBJECTS.filter((k) => p[k] !== undefined);
  if (p.AffectedDefined && /Self|Equipped|Enchanted/.test(p.AffectedDefined)) return false;
  return !said.some((k) => p[k].split(',').every((x) => OWN.test(x.trim())));
};
const worksIn = (zones: string | undefined, z: ZoneName): boolean => (zones ?? 'Battlefield').toLowerCase().split(',').some((x) => x.trim() === z || x.trim() === 'all');

/** What a card in play does to the rest of the table, as printed on it. */
function always(g: G, o: GameObject): string[] {
  const c = chars(g, o);
  const out: string[] = [];
  // reminder text explains the rules, not what is going on here
  const say = (t: string) => { const s = t.replace(/\s*\([^()]*\)/g, '').trim(); if (/\s/.test(s) && !out.includes(s)) out.push(s); };
  const ctx = ctxForSource(g, o, c.svars);
  const zone = o.variant ? 'battlefield' : o.zone;
  for (const st of c.statics) {
    const p = st.params;
    if (p.CharacteristicDefining === 'True' || p.Secondary === 'True' || !p.Description || !worksIn(p.EffectZone, zone) || !wide(p)) continue;
    try { if (!conditionOk(ctx, p)) continue; } catch { /* can't be read: show the line as printed */ }
    say(scriptSay(st, c.name));
  }
  for (const r of c.replacements) {
    const p = r.params;
    if (p.Secondary === 'True' || !p.Description || !worksIn(p.ActiveZones, zone) || !wide(p)) continue;
    say(scriptSay(r, c.name));
  }
  for (const t of c.triggers) {
    const p = t.params;
    if (p.Secondary === 'True' || p.Static === 'True' || !p.TriggerDescription || !worksIn(p.TriggerZones, zone) || !wide(p)) continue;
    say(cleanText(p.TriggerDescription, { name: c.name, ability: cleanText(c.svars[p.Execute]?.match(/SpellDescription\$ ([^|]*)/)?.[1], { name: c.name }) }));
  }
  return out;
}

type Raw = Omit<LingeringEffect, 'id'>;

/** Says which type "the chosen type" is. What a card that asks each time started this turn gets it added at the end (Crippling Fear). */
function nameType(g: G, source: ObjectId | undefined, text: string, lasting: boolean): string {
  const o = source ? g.s.objects[source] ?? g.s.lki[source]?.obj : undefined;
  if (!o || !text) return text;
  const picked = [o.chosen.type, o.chosen.type2].filter((t): t is string => !!t);
  if (!picked.length || o.special?.secretChoice) return text;
  const named = text.replace(/\b(the|last) chosen ((?:creature|card|basic land|land|planeswalker) )?type\b(?! \()/g, (m) => `${m} (${list(picked)})`);
  return named === text && lasting && o.chosen.typeTurn === g.s.turn ? `${text.replace(/\s*\.$/, '')} (chosen type: ${list(picked)})` : named;
}

function collect(g: G): LingeringEffect[] {
  const s = g.s;
  const rows: LingeringEffect[] = [];
  const seen = new Map<string, LingeringEffect>();
  /** Two effects that read the same are one line that names every card they touch. */
  const add = (id: string, r: Raw) => {
    const row: LingeringEffect = { id, ...r, text: sentence(nameType(g, r.sourceId, r.text, r.kind === 'lasting')).replace(/\s*\.$/, '') };
    if (!row.text) return;
    const key = [row.kind, row.controller, row.name, row.text, row.until, row.untilPlayer].join('|');
    const was = seen.get(key);
    if (was) {
      was.count = (was.count ?? 1) + 1;
      if (row.on) was.on = [...new Set([...(was.on ?? []), ...row.on])];
      return;
    }
    seen.set(key, row);
    rows.push(row);
  };
  const still = (ids: string[] | undefined): ObjectId[] => (ids ?? []).filter((id) => s.objects[id]);
  const onTable = (ids: string[] | undefined) => still(ids).filter((id) => s.objects[id].zone === 'battlefield');

  for (const d of s.delayed) {
    // an emblem's or a turn-long trigger is a lasting effect; one that waits for its moment and is gone is still to come
    const soon = d.oneShot && !d.expireEndOfTurn || d.mode === 'Phase' && d.oneShot;
    add(`d${d.id}`, { kind: soon ? 'soon' : 'lasting', controller: d.controller, name: d.sourceName, sourceId: d.source, text: delayedSay(d), on: onTable(d.remembered), ...(soon ? {} : { until: d.expireEndOfTurn ? 'turn' as const : 'game' as const }) });
  }
  for (const e of s.effects) {
    const name = e.st?.sourceName ?? e.repl?.sourceName ?? e.abilities?.sourceName ?? e.shield?.sourceName ?? e.from ?? '';
    if (!name) continue;
    const base = { kind: 'lasting' as const, controller: e.controller, name, sourceId: e.source, ...lasts(e) };
    if (e.objs) {
      const on = still(e.objs);
      // what a card does to itself for good is part of that card (dash's haste, a manifested card's types)
      if (!on.length || (e.duration === 'forever' && on.length === 1 && on[0] === e.source)) continue;
      add(`e${e.id}`, { ...base, text: modsSay(g, e.mods, name), on });
      continue;
    }
    if (e.st) add(`e${e.id}`, { ...base, text: scriptSay(e.st.line, name), on: onTable(e.st.remembered) });
    else if (e.repl) add(`e${e.id}`, { ...base, text: scriptSay(e.repl.line, name), on: onTable(e.repl.remembered) });
    else if (e.shield) {
      const t = e.shield.target;
      const who = t.kind === 'player' ? g.player(t.id).name : s.objects[t.id] ? g.nameOf(s.objects[t.id]) : '';
      if (who) add(`e${e.id}`, { ...base, text: `Prevents the next ${e.shield.remaining} ${e.shield.combatOnly ? 'combat ' : ''}damage to ${who}`, on: t.kind === 'object' ? onTable([t.id]) : undefined });
    } else if (e.abilities) add(`e${e.id}`, { ...base, text: e.abilities.list.map((a) => scriptSay(a, name)).filter(Boolean).join(' ') });
    else if (e.protectsPlayer) add(`e${e.id}`, { ...base, text: `${g.player(e.protectsPlayer).name} has protection from ${e.protectsFrom ? list(e.protectsFrom.map((c) => COLOR[c] ?? c)) : 'everything'}` });
    else if (e.filter) add(`e${e.id}`, { ...base, text: `Each ${describeFilter(e.filter)}: ${modsSay(g, e.mods, name)}` });
  }
  for (const gr of s.playGrants ?? []) {
    if (!playGrantActive(g, gr)) continue;
    const on = still(gr.objs);
    if (!on.length || (gr.limit !== undefined && gr.objs.length - on.length >= gr.limit)) continue;
    const what = on.length === 1 ? 'a card' : `${gr.limit !== undefined ? `${gr.limit} of ` : ''}${on.length} cards`;
    const until = { eot: 'turn', yourNextTurn: 'nextTurn', endOfYourNextTurn: 'endOfNextTurn', forever: 'game', whileSource: 'card' } as const;
    add(`p${gr.id}`, { kind: 'lasting', controller: gr.player, name: gr.sourceName, sourceId: gr.source, text: `${g.player(gr.player).name} may play ${what}${on.every((id) => s.objects[id].zone === 'exile') ? ' exiled with it' : ''}${gr.free ? ' without paying the mana cost' : ''}`, on, until: until[gr.until], untilPlayer: gr.timer ?? gr.player });
  }
  for (const n of s.nextSpellGrants ?? []) {
    if (!n.forever && n.turn !== s.turn) continue;
    const src = n.source ? s.objects[n.source] ?? s.lki[n.source]?.obj : undefined;
    const spell = describeFilter(n.filter, 'spell', false).replace(/\bcard\b/, 'spell');
    add(`n${n.id}`, { kind: 'lasting', controller: n.controller, name: src ? g.nameOf(src) : 'Next spell', sourceId: n.source, text: `${n.every ? 'Each' : 'The next'} ${spell}${/spell/.test(spell) ? '' : ' spell'} ${g.player(n.controller).name} casts ${n.free ? 'can be cast without paying its mana cost' : `has ${list(n.keywords.map(keywordSay))}`}`, until: n.forever ? 'game' : 'turn' });
  }

  // turns and steps that will not go as usual
  const turns = (id: string, pid: PlayerId, text: string, kind: 'soon' | 'lasting' = 'soon', until?: LingeringEffect['until']) => add(id, { kind, controller: pid, name: 'Turn order', text, until });
  s.extraTurns.forEach((p, i) => turns(`x${i}`, p, `${g.player(p).name} takes an extra turn after this one`));
  for (const p of s.players) {
    if (p.status !== 'playing') continue;
    const n = s.skipTurn[p.id] ?? 0;
    if (n > 0) turns(`k${p.id}`, p.id, `${p.name} skips their next ${n === 1 ? 'turn' : `${n} turns`}`);
    for (const [i, k] of (p.skipSteps ?? []).entries()) {
      const step = k.what === 'combat' ? 'combat phase' : k.what === 'main' ? 'main phase' : `${k.what} step`;
      turns(`s${p.id}${i}`, p.id, k.once ? `${p.name} skips their next ${step}` : `${p.name} skips each ${step}${k.nextTurn ? ' of their next turn' : ' this turn'}`);
    }
    for (const e of p.epic ?? []) add(`epic${p.id}${e.name}`, { kind: 'lasting', controller: p.id, name: e.name, text: `${p.name} can't cast spells, and copies this at each of their upkeeps`, until: 'game' });
    const stuck = s.battlefield.filter((id) => { const o = s.objects[id]; return o?.controller === p.id && o.tapped && o.special?.skipNextUntap !== undefined; });
    if (stuck.length) add(`u${p.id}`, { kind: 'soon', controller: p.id, name: 'Stays tapped', text: `${stuck.length === 1 ? "Doesn't" : "Don't"} untap in ${p.name}'s next untap step`, on: stuck });
  }
  for (const [i, c] of (s.controlNext ?? []).entries()) turns(`c${i}`, c.by, `${g.player(c.by).name} controls ${g.player(c.player).name} during their next ${c.combat ? 'combat phase' : 'turn'}`);
  if (s.controlled) turns('cnow', s.controlled.by, `${g.player(s.controlled.by).name} controls ${g.player(s.controlled.player).name}`, 'lasting', s.controlled.combat ? 'combat' : 'turn');

  for (const id of [...s.battlefield, ...s.seatOrder.flatMap((p) => s.lists[p].command)]) {
    const o = s.objects[id];
    if (!o || o.phasedOut || o.faceDown) continue;
    const lines = always(g, o);
    if (lines.length) add(`o${id}`, { kind: 'always', controller: o.controller, name: g.nameOf(o), sourceId: id, text: lines.map((l) => l.replace(/([^.!?")])$/, '$1.')).join('\n'), on: [id] });
  }
  return rows;
}

const cache = new WeakMap<G, { ver: number; turn: number; rows: LingeringEffect[] }>();

/** The list for one viewer: `sees` says which cards they may know about. */
export function lingeringView(g: G, sees: (id: ObjectId) => boolean): LingeringEffect[] {
  let hit = cache.get(g);
  if (!hit || hit.ver !== g.s.ver || hit.turn !== g.s.turn) { hit = { ver: g.s.ver, turn: g.s.turn, rows: collect(g) }; cache.set(g, hit); }
  return hit.rows.map(({ on, sourceId, ...r }) => {
    const shown = on?.filter(sees);
    return { ...r, ...(sourceId && sees(sourceId) ? { sourceId } : {}), ...(shown?.length ? { on: shown } : {}) };
  });
}
