// Card probe: cast each card on a prepared board (plenty of mana, creatures / artifacts / enchantments on both sides,
// cards in graveyards), resolve it with bot answers, then activate each of its non-mana abilities once.
// Reports, per card: manual fallbacks, silent no-ops, rejected inputs and exceptions.
//
//   npx tsx src/tools/probe.ts                 # precon cards (all) + staples
//   npx tsx src/tools/probe.ts "Sol Ring" "Cultivate"
//   PROBE_DEEP=1   also attack with it, play a turn cycle (upkeep / end step / draw triggers) and then kill it
//   PROBE_SHARD=0/3 one third of the list, to run several side by side
//   PROBE_LIMIT=300 PROBE_JSON=/tmp/probe.json npx tsx src/tools/probe.ts
import { writeFileSync } from 'node:fs';
import type { PlayerId, CardDef, ObjectId } from '@commandery/shared';
import { DEFAULT_STOPS } from '@commandery/shared';
import { createGame } from '../game.js';
import type { GameImpl } from '../game.js';
import { botRespond } from '../bot.js';
import { defaultResponse } from '../defaults.js';
import { createCardObject } from '../ops.js';
import { chars } from '../characteristics.js';
import { loadDbSync, loadPrecons, checkInvariants } from './shared.js';

export const STAPLES = [
  'Sol Ring', 'Arcane Signet', 'Command Tower', 'Exotic Orchard', 'Reflecting Pool', 'Fellwar Stone', 'Mind Stone', 'Thought Vessel', 'Chromatic Lantern',
  'Cultivate', "Kodama's Reach", 'Rampant Growth', "Nature's Lore", 'Three Visits', 'Farseek', 'Birds of Paradise', 'Llanowar Elves', 'Eternal Witness',
  'Rhystic Study', 'Smothering Tithe', 'Cyclonic Rift', 'Swords to Plowshares', 'Path to Exile', 'Counterspell', 'Demonic Tutor', 'Vampiric Tutor',
  'Dockside Extortionist', 'Esper Sentinel', 'Mystic Remora', 'Fierce Guardianship', 'Deflecting Swat', "Teferi's Protection", 'Heroic Intervention',
  'Anguished Unmaking', "Assassin's Trophy", 'Chaos Warp', 'Beast Within', 'Generous Gift', 'Toxic Deluge', 'Damnation', 'Wrath of God', 'Blasphemous Act',
  'Farewell', 'Austere Command', 'Craterhoof Behemoth', 'Doubling Season', 'Parallel Lives', 'Anointed Procession', 'Panharmonicon', 'Impact Tremors',
  'Guardian Project', 'The Great Henge', 'Skullclamp', 'Lightning Greaves', 'Swiftfoot Boots', 'Reanimate', 'Animate Dead', 'Necromancy',
  'Phyrexian Arena', 'Sylvan Library', "Mirari's Wake", 'Mana Reflection', 'Zendikar Resurgent', 'Heartbeat of Spring', 'Mana Flare', "Ashnod's Altar",
  'Phyrexian Altar', 'Viscera Seer', 'Blood Artist', 'Zulaport Cutthroat', 'Grave Pact', 'Dictate of Erebos', 'Ophiomancer', 'Pitiless Plunderer',
  'Rite of Replication', 'Clone', 'Phantasmal Image', 'Spark Double', 'Helm of the Host', 'Kiki-Jiki, Mirror Breaker', "Conjurer's Closet", 'Ephemerate',
  'Restoration Angel', 'Soulherder', 'Cloudshift', 'Ghostly Flicker', 'Mulldrifter', 'Fact or Fiction', 'Brainstorm', 'Ponder', 'Preordain', 'Opt',
  'Windfall', 'Wheel of Fortune', 'Swan Song', 'Negate', 'Arcane Denial', "An Offer You Can't Refuse", "Dovin's Veto", 'Fireball', 'Exsanguinate',
  'Torment of Hailfire', 'Walking Ballista', 'Hangarback Walker', 'Hardened Scales', 'Branching Evolution', 'Inspiring Call', 'Evolution Sage',
  "Tezzeret's Gambit", 'Flux Channeler', 'Lightning Bolt', 'Vandalblast', 'Feed the Swarm', 'Sword of Fire and Ice', 'Sword of Feast and Famine',
  'Grim Monolith', 'Basalt Monolith', 'Mana Vault', 'Teferi, Hero of Dominaria', 'Liliana of the Veil', 'Chandra, Torch of Defiance', 'Garruk Wildspeaker',
  'Nissa, Who Shakes the World', "Elspeth, Sun's Champion", 'Karn Liberated', 'Bonesplitter', 'Loxodon Warhammer', 'Rancor', 'All That Glitters',
  'Palace Jailer', 'Seasoned Dungeoneer', 'Disrupt Decorum', 'Old Gnawbone', 'Avenger of Zendikar', 'Lotus Cobra', 'Tatyova, Benthic Druid',
  'Bloodbraid Elf', 'Maelstrom Wanderer', 'Grapeshot', 'Time Warp', 'Aggravated Assault', 'Reverberate', 'Twincast', 'Dualcaster Mage', 'Fork',
  'Etali, Primal Storm', 'Light Up the Stage', 'Jeska\'s Will', 'Deadly Rollick', 'Snuff Out', 'Force of Will', 'Pongify', 'Rapid Hybridization',
  'Krosan Grip', 'Nature\'s Claim', 'Reclamation Sage', 'Acidic Slime', 'Solemn Simulacrum', 'Burnished Hart', 'Wood Elves', 'Sakura-Tribe Elder',
  'Harmonize', 'Night\'s Whisper', 'Sign in Blood', 'Read the Bones', 'Painful Truths', 'Return of the Wildspeaker', 'Overwhelming Stampede',
  'Akroma\'s Will', 'Finale of Devastation', 'Green Sun\'s Zenith', 'Worldly Tutor', 'Enlightened Tutor', 'Mystical Tutor', 'Gamble',
  'Wheel of Misfortune', 'Mizzix\'s Mastery', 'Treasure Cruise', 'Dig Through Time', 'Cackling Counterpart', 'Feldon of the Third Path',
  'Smothering Tithe', 'Monologue Tax', 'Kami of Whispered Hopes', 'Dawn of Hope', 'Heliod, Sun-Crowned', 'Archangel of Thune', 'Sanguine Bond',
  'Exquisite Blood', 'Vito, Thorn of the Dusk Rose', 'Bastion of Remembrance', 'Mayhem Devil', 'Goblin Bombardment', 'Purphoros, God of the Forge',
  'Beastmaster Ascension', 'Sylvan Messenger', 'Rishkar, Peema Renegade', 'Kodama of the West Tree', 'Ohran Frostfang', 'Coat of Arms',
  'Hellrider', 'Nuka-Cola Vending Machine', 'Arcane Bombardment', 'Day of Judgment', 'Merciless Eviction', 'Bane of Progress', 'Oblation',
  'Return to Dust', 'Aura Shards', 'Mirkwood Bats', 'Path of Ancestry', 'Ancient Tomb', 'Bojuka Bog', 'Reliquary Tower', 'Rogue\'s Passage',
];

const db = loadDbSync();
const precons = loadPrecons();
const argNames = process.argv.slice(2);
// PROBE_ALL=1: every card in the database (slower; use PROBE_JSON to read the results)
let names: string[];
if (argNames.length) names = argNames;
else if (process.env.PROBE_ALL) names = [...db.byName.values()].map((d) => d.name);
else {
  const freq = new Map<string, number>();
  for (const pc of precons) for (const e of pc.cards) freq.set(e.name, (freq.get(e.name) ?? 0) + 1);
  const ordered = [...freq.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n);
  names = [...new Set([...STAPLES, ...ordered])];
  const lim = parseInt(process.env.PROBE_LIMIT ?? '0', 10);
  if (lim) names = names.slice(0, lim);
}
const c = (n: string): CardDef => { const d = db.byName.get(n.toLowerCase()); if (!d) throw new Error('missing ' + n); return d; };

interface Result { name: string; issues: string[]; log: string[] }
const results: Result[] = [];

function newBoard(): { game: GameImpl; me: PlayerId; opp: PlayerId } {
  const lands = ['Forest', 'Island', 'Swamp', 'Mountain', 'Plains'];
  const seat = (i: number, cmd: string) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c(cmd)], library: Array.from({ length: 40 }, (_, k) => c(k % 3 ? lands[k % 5] : 'Grizzly Bears')) });
  const game = createGame({ gameId: 'probe', format: 'commander', seed: 'ab'.repeat(16), rated: false, seats: [seat(0, 'Kenrith, the Returned King'), seat(1, 'Isamaru, Hound of Konda')], cards: db }) as GameImpl;
  for (const p of ['p1', 'p2']) game.setStops(p, { ...DEFAULT_STOPS });
  let guard = 0;
  while (game.g.s.status === 'mulligan' && guard++ < 50) { const p = game.pending()!; game.respond(p.player, p.decision.id, p.decision.kind === 'mulligan' ? { kind: 'mulligan', keep: true } : botRespond(game, p.player as PlayerId)); }
  // to the active player's first main phase
  guard = 0;
  while (guard++ < 500) {
    const p = game.pending()!;
    const s = game.g.s;
    if (p.decision.kind === 'priority' && s.step === 'main1' && s.stack.length === 0 && p.player === s.activePlayer) break;
    const pass = p.decision.kind === 'priority' ? p.decision.actions.find((a) => a.type === 'pass' && !a.until) : undefined;
    game.respond(p.player, p.decision.id, pass ? { kind: 'action', actionId: pass.id } : defaultResponse(p.decision, game.pendingAux()));
  }
  const me = game.g.s.activePlayer as PlayerId;
  const opp = (me === 'p1' ? 'p2' : 'p1') as PlayerId;
  const g = game.g;
  const add = (pid: PlayerId, n: string, zone: 'battlefield' | 'graveyard' | 'hand' = 'battlefield') => { const o = createCardObject(g, c(n).id, pid, zone); if (zone === 'battlefield') o.ctrlTs = 0; return o; };
  for (const n of ['Grizzly Bears', 'Llanowar Elves', 'Forest', 'Island', 'Swamp', 'Mountain', 'Plains', 'Forest', 'Island', 'Swamp', 'Mountain', 'Plains', 'Darksteel Relic']) add(me, n);
  for (const n of ['Hill Giant', 'Serra Angel', 'Mind Stone', 'Glorious Anthem', 'Forest', 'Island']) add(opp, n);
  for (const n of ['Grizzly Bears', 'Lightning Bolt', 'Shock']) { add(me, n, 'graveyard'); add(opp, n, 'graveyard'); }
  add(me, 'Opt', 'hand'); add(me, 'Forest', 'hand');
  const pool = g.player(me).mana as unknown as Record<string, number>;
  for (const k of ['W', 'U', 'B', 'R', 'G', 'C']) pool[k] = 6;
  g.touch();
  game.refreshPending();
  return { game, me, opp };
}

function refill(game: GameImpl, me: PlayerId) {
  const pool = game.g.player(me).mana as unknown as Record<string, number>;
  for (const k of ['W', 'U', 'B', 'R', 'G', 'C']) pool[k] = Math.max(pool[k], 6);
  game.g.touch();
  game.refreshPending();
}

/** Answer decisions (bot for choices, pass for priority) until the stack and pending triggers are empty. */
function settle(game: GameImpl, issues: string[], label: string): void {
  for (let i = 0; i < 400; i++) {
    const p = game.pending();
    if (!p || game.isOver()) return;
    const s = game.g.s;
    if (p.decision.kind === 'priority' && s.stack.length === 0 && s.pending.length === 0) return;
    let r;
    if (p.decision.kind === 'priority') {
      const pass = p.decision.actions.find((a) => a.type === 'pass' && !a.until)!;
      r = { kind: 'action' as const, actionId: pass.id };
    } else if (p.decision.kind === 'manualResolve') {
      r = defaultResponse(p.decision, game.pendingAux());
    } else r = botRespond(game, p.player as PlayerId);
    const res = game.respond(p.player, p.decision.id, r);
    if (!res.ok) {
      issues.push(`${label}: rejected ${p.decision.kind}: ${res.error}`);
      const d = game.respond(p.player, p.decision.id, defaultResponse(p.decision, game.pendingAux()));
      if (!d.ok) { issues.push(`${label}: default rejected too`); return; }
    }
  }
  issues.push(`${label}: did not settle in 400 steps (${game.pending()?.decision.kind}: ${game.pending()?.decision.prompt})`);
}

/** Attack with the card (or a bear beside it), play round to my next main phase, then deal it lethal damage. */
function deeper(game: GameImpl, me: PlayerId, onBf: ObjectId, issues: string[]): void {
  const g = game.g;
  let attacked = false;
  const turn = g.s.turn;
  for (let i = 0; i < 600; i++) {
    const p = game.pending();
    if (!p || game.isOver()) return;
    const s = g.s;
    const d = p.decision;
    if (d.kind === 'priority' && s.turn > turn && s.activePlayer === me && s.step === 'main1' && !s.stack.length && !s.pending.length) break;
    let r;
    if (d.kind === 'priority') r = { kind: 'action' as const, actionId: d.actions.find((a) => a.type === 'pass' && !a.until)!.id };
    else if (d.kind === 'declareAttackers' && p.player === me) {
      const mine = attacked ? undefined : d.attackers.find((x) => x.id === onBf) ?? d.attackers[0];
      attacked = true;
      r = { kind: 'attackers' as const, attacks: mine ? [{ attacker: mine.id, target: mine.canAttack[0] }] : [] };
    } else if (d.kind === 'manualResolve') r = defaultResponse(d, game.pendingAux());
    else r = botRespond(game, p.player as PlayerId);
    const res = game.respond(p.player, d.id, r);
    if (!res.ok) {
      issues.push(`turn: rejected ${d.kind}: ${res.error}`);
      if (!game.respond(p.player, d.id, defaultResponse(d, game.pendingAux())).ok) return;
    }
  }
  const o = g.s.objects[onBf];
  if (o && o.zone === 'battlefield' && chars(g, o).types.includes('creature')) {
    o.damage = 999;
    g.touch();
    const p = game.pending();
    if (p?.decision.kind === 'priority') {
      game.respond(p.player, p.decision.id, { kind: 'action', actionId: p.decision.actions.find((a) => a.type === 'pass' && !a.until)!.id });
      settle(game, issues, 'death');
    }
  }
}

function txt(l: { text: string; refs?: Record<string, { name: string }> }): string { return l.text.replace(/\[\[(o\d+)\]\]/g, (_m, id: string) => l.refs?.[id]?.name ?? id); }

function probe(name: string, alt = 0): Result {
  const issues: string[] = [];
  let game: GameImpl | undefined;
  try {
    const def = c(name);
    const b = newBoard();
    game = b.game;
    const me = b.me;
    const g = game.g;
    const card = createCardObject(g, def.id, me, 'hand');
    game.refreshPending();
    const before = { manual: g.manualReasons.length, noops: g.noops.length, log: g.s.log.length };
    const p = game.pending()!;
    if (p.decision.kind !== 'priority') { issues.push('setup: not priority'); return { name, issues, log: [] }; }
    const isLand = chars(g, card).types.includes('land');
    const ways = p.decision.actions.filter((a) => (a.type === 'cast' || a.type === 'playLand') && a.card === card.id);
    const act = alt ? ways.filter((a) => 'alt' in a && a.alt)[alt - 1] : ways.find((a) => !('alt' in a) || !a.alt);
    if (alt && !act) return { name, issues, log: [] };
    if (!act) issues.push(isLand ? 'cannot play land' : 'not castable with 36 mana');
    else {
      const r = game.respond(p.player, p.decision.id, { kind: 'action', actionId: act.id });
      if (!r.ok) issues.push('cast rejected: ' + r.error);
      settle(game, issues, 'cast');
    }
    // activated abilities of the permanent (non-mana), once each
    const onBf = g.s.battlefield.find((id) => g.s.objects[id].cardId === def.id && g.s.objects[id].controller === me) as ObjectId | undefined;
    if (onBf) {
      g.s.objects[onBf].ctrlTs = 0;
      const seen = new Set<string>();
      for (let k = 0; k < 6; k++) {
        refill(game, me);
        const pp = game.pending();
        if (!pp || pp.decision.kind !== 'priority' || pp.player !== me) break;
        const a = pp.decision.actions.find((x) => x.type === 'activate' && x.card === onBf && !x.isManaAbility && !seen.has(x.label));
        if (!a) break;
        seen.add(a.label);
        const r = game.respond(pp.player, pp.decision.id, { kind: 'action', actionId: a.id });
        if (!r.ok) { issues.push(`activate rejected: ${r.error}`); break; }
        settle(game, issues, `activate "${a.label}"`);
        if (!g.s.objects[onBf] || g.s.objects[onBf].zone !== 'battlefield') break;
      }
      // mana abilities
      const pp = game.pending();
      if (pp && pp.decision.kind === 'priority') for (const a of pp.decision.actions.filter((x) => x.type === 'activate' && x.card === onBf && x.isManaAbility).slice(0, 1)) {
        const r = game.respond(pp.player, pp.decision.id, { kind: 'action', actionId: a.id });
        if (!r.ok) issues.push('mana ability rejected: ' + r.error);
        settle(game, issues, 'mana');
      }
    }
    const still = g.s.battlefield.find((id) => g.s.objects[id].cardId === def.id && g.s.objects[id].controller === me) as ObjectId | undefined;
    if (process.env.PROBE_DEEP && still) deeper(game, me, still, issues);
    for (const m of g.manualReasons.slice(before.manual)) issues.push(`manual: ${m.source} [${m.api}] ${m.why}`);
    for (const n of g.noops.slice(before.noops)) issues.push(`no-op: ${n.source} [${n.api}] ${n.text}`);
    const inv = checkInvariants(game);
    for (const e of inv.slice(0, 2)) issues.push('invariant: ' + e);
    return { name, issues, log: g.s.log.slice(before.log).map(txt) };
  } catch (e) {
    issues.push('exception: ' + (e instanceof Error ? (e.stack ?? e.message).split('\n').slice(0, 3).join(' | ') : String(e)));
    return { name, issues, log: game ? game.g.s.log.slice(-10).map(txt) : [] };
  }
}

const t0 = Date.now();
const [shard, shards] = (process.env.PROBE_SHARD ?? '0/1').split('/').map(Number);
names = names.filter((_, i) => i % shards === shard);
let done = 0;
for (const n of names) {
  if (!db.byName.get(n.toLowerCase())) continue;
  // the name goes out first, so a freeze can be traced to its card
  if (process.env.PROBE_TRACE) writeFileSync(process.env.PROBE_TRACE, n);
  results.push(probe(n));
  // the other ways to cast it (adventure, omen, the second half, an alternative cost)
  if (process.env.PROBE_DEEP) for (let alt = 1; alt <= 2; alt++) { const r = probe(n, alt); if (r.issues.length) results.push({ ...r, name: `${n} (way ${alt + 1})` }); }
  if (++done % 2000 === 0) { console.error(`  ${done}/${names.length}`); if (process.env.PROBE_JSON) writeFileSync(process.env.PROBE_JSON, JSON.stringify(results.filter((r) => r.issues.length))); }
}
const bad = results.filter((r) => r.issues.length);
const byKind = new Map<string, number>();
for (const r of bad) for (const i of r.issues) { const k = i.replace(/^(manual|no-op): [^[]+/, '$1: ').replace(/\d+/g, 'N').slice(0, 90); byKind.set(k, (byKind.get(k) ?? 0) + 1); }
console.log(`probe: ${results.length} cards in ${((Date.now() - t0) / 1000).toFixed(1)}s; with issues: ${bad.length}`);
for (const [k, v] of [...byKind.entries()].sort((a, b) => b[1] - a[1]).slice(0, parseInt(process.env.PROBE_TOP ?? '60', 10))) console.log(`  ${v}x ${k}`);
if (argNames.length || process.env.PROBE_VERBOSE) for (const r of results) { console.log(`\n== ${r.name}: ${r.issues.length ? r.issues.join('\n   ') : 'ok'}`); if (process.env.PROBE_VERBOSE || argNames.length) console.log('   ' + r.log.join('\n   ')); }
if (process.env.PROBE_JSON) writeFileSync(process.env.PROBE_JSON, JSON.stringify(results.filter((r) => r.issues.length), null, 1));
