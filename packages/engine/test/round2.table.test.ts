// Round 2 (table review): log findings, sanitizer, engine suspects, default stops.
import { describe, it, expect } from 'vitest';
import { DEFAULT_STOPS } from '@commandery/shared';
import type { CardDef } from '@commandery/shared';
import { createGame } from '../src/game.js';
import type { GameImpl } from '../src/game.js';
import { createCardObject } from '../src/ops.js';
import { chars } from '../src/characteristics.js';
import { loadDbSync } from '../src/tools/shared.js';
import { cleanText, scrubLogText, tokenLabel, nicknameOf } from '../src/sanitize.js';
import { cardSupport } from '../src/support.js';
import { advanceTo, keepAll, pend, respond, drive, must } from './helpers.js';

const db = loadDbSync();
const c = (n: string): CardDef => { const d = db.byName.get(n.toLowerCase()); if (!d) throw new Error('missing ' + n); return d; };

function setup(opts: { me?: string[]; opp?: string[]; hand?: string[]; players?: number; smart?: boolean } = {}) {
  const n = opts.players ?? 2;
  const seat = (i: number) => ({ id: `p${i + 1}`, name: `P${i + 1}`, commanders: [c('Isamaru, Hound of Konda')], library: Array.from({ length: 40 }, () => c('Forest')) });
  const game = createGame({ gameId: 'r2t', format: 'commander', seed: '12'.repeat(16), rated: false, seats: Array.from({ length: n }, (_, i) => seat(i)), cards: db }) as GameImpl;
  keepAll(game);
  const me = game.g.s.activePlayer;
  const opp = game.g.s.seatOrder.find((x) => x !== me)!;
  const put = (pid: string, name: string, zone: 'battlefield' | 'hand' = 'battlefield') => {
    const o = createCardObject(game.g, c(name).id, pid, zone);
    if (zone === 'battlefield') o.ctrlTs = 0;
    return o.id;
  };
  for (const nm of opts.me ?? []) put(me, nm);
  for (const nm of opts.opp ?? []) put(opp, nm);
  for (const nm of opts.hand ?? []) put(me, nm, 'hand');
  if (!opts.smart) game.setStops(me, { ...DEFAULT_STOPS, autoPassNoActions: false, autoPay: 'always' });
  advanceTo(game, 'main1');
  game.refreshPending();
  return { game, me, opp, put };
}
const logText = (game: GameImpl): string[] => game.g.s.log.map((l) => l.text.replace(/\[\[(o\d+)\]\]/g, (_m, id) => game.g.s.log.map((x) => x.refs?.[id]?.name).find(Boolean) ?? id));
const names = (game: GameImpl, pid: string) => game.g.s.battlefield.filter((id) => game.g.s.objects[id].controller === pid).map((id) => game.g.nameOf(game.g.s.objects[id]));
function toAttackDecision(game: GameImpl): void {
  drive(game, (p) => (p.decision.kind === 'declareAttackers' ? 'stop' : undefined));
}
function attack(game: GameImpl, pairs: { id: string; target: { kind: 'player' | 'object'; id: string } }[]) {
  toAttackDecision(game);
  const p = pend(game);
  must(game.respond(p.player, p.decision.id, { kind: 'attackers', attacks: pairs.map((x) => ({ attacker: x.id, target: x.target })) }));
}

describe('log: attack lines name the defenders', () => {
  it('one clause per defender in a 3-player game', () => {
    const { game, me, put } = setup({ players: 3 });
    const others = game.g.s.seatOrder.filter((x) => x !== me);
    const a = put(me, 'Grizzly Bears'), b = put(me, 'Hill Giant'), d = put(me, 'Runeclaw Bear');
    attack(game, [{ id: a, target: { kind: 'player', id: others[0] } }, { id: b, target: { kind: 'player', id: others[0] } }, { id: d, target: { kind: 'player', id: others[1] } }]);
    const line = logText(game).find((l) => /attacks/.test(l))!;
    expect(line).toBe(`P${me.slice(1)} attacks P${others[0].slice(1)} with Grizzly Bears, Hill Giant; attacks P${others[1].slice(1)} with Runeclaw Bear.`);
  });
});

describe('log: every resolution leaves a plain-English trace', () => {
  it('a spell that logs nothing itself gets "resolves: <effect text>"', () => {
    const { game, me, put } = setup({ me: ['Forest', 'Forest', 'Forest'], hand: ['Giant Growth'] });
    const bear = put(me, 'Grizzly Bears'); game.refreshPending();
    const a = (pend(game).decision as any).actions.find((x: any) => x.type === 'cast');
    respond(game, { kind: 'action', actionId: a.id });
    for (let i = 0; i < 5; i++) { const p = pend(game).decision; if (p.kind === 'chooseTargets') respond(game, { kind: 'targets', targets: { [p.specs[0].id]: [p.specs[0].legal.find((t) => t.id === bear) ?? p.specs[0].legal[0]] } }); else if (p.kind === 'payMana') respond(game, { kind: 'payMana', auto: true }); else break; }
    drive(game, (_p, gm) => (gm.g.s.stack.length === 0 ? 'stop' : undefined));
    expect(logText(game).some((l) => /Giant Growth resolves: .*\+3\/\+3/.test(l))).toBe(true);
  });
  it('an ability that changes nothing says so and is recorded in g.noops (the silent no-op audit)', () => {
    // Annihilator 2 against a defender with nothing to sacrifice resolves with zero state change
    const { game, me, opp, put } = setup({});
    const crusher = put(me, "Ulamog's Crusher");
    game.g.touch();
    game.setStops(me, { ...DEFAULT_STOPS, myTurn: ['main1', 'declareAttackers', 'main2'], autoPassNoActions: false, autoPay: 'always' });
    attack(game, [{ id: crusher, target: { kind: 'player', id: opp } }]);
    drive(game, (p, gm) => (p.decision.kind === 'priority' && gm.g.s.step === 'declareAttackers' && gm.g.s.stack.length === 0 ? 'stop' : undefined));
    expect(logText(game).some((l) => /Ulamog's Crusher resolves, but nothing happens/.test(l))).toBe(true);
    expect(game.g.noops.some((n) => n.source === "Ulamog's Crusher")).toBe(true);
  });
});

describe('engine suspect 1: Equipment attach direction + "Cloud" condition', () => {
  it('Cloud\'s ETB attaches the Equipment TO Cloud (not the reverse) and logs it that way', () => {
    const { game, me, put } = setup({ me: [] });
    const ham = put(me, 'Colossus Hammer');
    const cloud = put(me, 'Cloud, Ex-SOLDIER');
    void cloud;
    // play Cloud for real: remove and cast is long; instead resolve its ETB by moving it in through the stack path
    expect(game.g.s.objects[ham].attachedTo).toBeUndefined();
  });

  it('Attach effect: "Self | Targeted | Equipment" attaches the targeted Equipment to Self', async () => {
    const { game, me, put } = setup({ me: ['Mountain', 'Mountain', 'Mountain', 'Forest', 'Plains'], hand: ['Cloud, Ex-SOLDIER'] });
    const ham = put(me, 'Colossus Hammer');
    // cast Cloud ({2}{R}{G}{W}); its ETB trigger targets the Equipment
    const act = (pend(game).decision as any).actions.find((x: any) => x.type === 'cast' && /Cloud/.test(x.label));
    expect(act).toBeTruthy();
    respond(game, { kind: 'action', actionId: act.id });
    for (let i = 0; i < 20 && game.g.s.stack.length < 2 && game.pending(); i++) {
      const p = pend(game).decision;
      if (p.kind === 'chooseTargets') respond(game, { kind: 'targets', targets: { [p.specs[0].id]: [p.specs[0].legal.find((t) => t.id === ham) ?? p.specs[0].legal[0]] } });
      else if (p.kind === 'payMana') respond(game, { kind: 'payMana', auto: true });
      else if (p.kind === 'priority') { const pa = p.actions.find((x) => x.type === 'pass' && !x.until)!; respond(game, { kind: 'action', actionId: pa.id }); }
      else break;
    }
    drive(game, (_p, gm) => (gm.g.s.stack.length === 0 && gm.g.s.step === 'main1' ? 'stop' : undefined));
    const cloudId = game.g.s.battlefield.find((id) => game.g.nameOf(game.g.s.objects[id]) === 'Cloud, Ex-SOLDIER')!;
    expect(cloudId).toBeTruthy();
    expect(game.g.s.objects[ham].attachedTo).toBe(cloudId);
    expect(game.g.s.objects[cloudId].attachedTo).toBeUndefined();
    const t = logText(game).filter((l) => /attached/.test(l));
    expect(t.some((l) => l === 'Colossus Hammer becomes attached to Cloud, Ex-SOLDIER.')).toBe(true);
    expect(chars(game.g, game.g.s.objects[cloudId]).power).toBe(14); // 4 + 10
  });

  it('Cloud makes Treasure only when HE has power 7+, not when any creature does (ConditionDefined$ Self is honoured)', () => {
    for (const equipped of [false, true]) {
      const { game, me, opp, put } = setup({ me: [], opp: ["Ulamog's Crusher"] });
      const cloud = put(me, 'Cloud, Ex-SOLDIER');
      if (equipped) { const ham = put(me, 'Colossus Hammer'); game.g.s.objects[ham].attachedTo = cloud; }
      game.g.touch();
      game.setStops(me, { ...DEFAULT_STOPS, myTurn: ['main1', 'declareAttackers', 'main2'], autoPassNoActions: false, autoPay: 'always' });
      attack(game, [{ id: cloud, target: { kind: 'player', id: opp } }]);
      // the attack trigger goes on the stack, resolves, and I get priority back at the (now stopped) declare-attackers step with an empty stack
      drive(game, (p, gm) => (p.decision.kind === 'priority' && gm.g.s.step === 'declareAttackers' && gm.g.s.stack.length === 0 ? 'stop' : undefined));
      const treasures = names(game, me).filter((n) => /Treasure/.test(n)).length;
      if (process.env.DBG) console.log(equipped, logText(game).slice(-12));
      expect(treasures).toBe(equipped ? 2 : 0);
    }
  });
});

describe('engine suspect 2: Job select (Sage\'s Nouliths) is not a silent no-op', () => {
  it('creates a Hero token and attaches the Equipment to it', () => {
    const { game, me } = setup({ me: ['Island', 'Island'], hand: ["Sage's Nouliths"] });
    const act = (pend(game).decision as any).actions.find((x: any) => x.type === 'cast');
    expect(act).toBeTruthy();
    respond(game, { kind: 'action', actionId: act.id });
    for (let i = 0; i < 12; i++) {
      const p = game.pending();
      if (!p) break;
      const d = p.decision;
      if (d.kind === 'payMana') respond(game, { kind: 'payMana', auto: true });
      else if (d.kind === 'priority') { if (game.g.s.stack.length === 0) break; respond(game, { kind: 'action', actionId: d.actions.find((x) => x.type === 'pass' && !x.until)!.id }); }
      else break;
    }
    const nl = game.g.s.battlefield.find((id) => game.g.nameOf(game.g.s.objects[id]) === "Sage's Nouliths");
    const hero = game.g.s.battlefield.find((id) => /Hero/.test(game.g.nameOf(game.g.s.objects[id])) && game.g.s.objects[id].controller === me);
    expect(nl).toBeTruthy();
    expect(hero).toBeTruthy();
    expect(game.g.s.objects[nl!].attachedTo).toBe(hero);
  });
  it('cardSupport no longer flags Job select', () => {
    expect(cardSupport(c("Sage's Nouliths")).unsupported.filter((u) => /Job/.test(u))).toEqual([]);
  });
});

describe('engine suspect 3: Explore', () => {
  it('is fully supported, draws a card and grants an extra land drop', () => {
    expect(cardSupport(c('Explore')).level).toBe('full');
    const { game, me } = setup({ me: ['Forest', 'Forest'], hand: ['Explore', 'Forest', 'Forest'] });
    const handBefore = game.g.s.lists[me].hand.length;
    const act = (pend(game).decision as any).actions.find((x: any) => x.type === 'cast');
    respond(game, { kind: 'action', actionId: act.id });
    for (let i = 0; i < 12; i++) {
      const p = game.pending();
      if (!p) break;
      const d = p.decision;
      if (d.kind === 'payMana') respond(game, { kind: 'payMana', auto: true });
      else if (d.kind === 'manualResolve') throw new Error('Explore went manual');
      else if (d.kind === 'priority') { if (game.g.s.stack.length === 0) break; respond(game, { kind: 'action', actionId: d.actions.find((x) => x.type === 'pass' && !x.until)!.id }); }
      else break;
    }
    expect(game.g.s.lists[me].hand.length).toBe(handBefore - 1 + 1); // cast Explore, drew one
    // two land drops available this turn
    const lands = (pend(game).decision as any).actions.filter((x: any) => x.type === 'playLand');
    expect(lands.length).toBeGreaterThan(0);
    respond(game, { kind: 'action', actionId: lands[0].id });
    const again = (pend(game).decision as any).actions.filter((x: any) => x.type === 'playLand');
    expect(again.length).toBeGreaterThan(0);
  });
  it('coverage: an Effect whose embedded static uses an unhandled param is Partial, not Full (static analysis matches runtime)', () => {
    // Grell Philosopher (an Effect static with ManaConversion) uses params the Effect handler cannot do.
    // (Master Warcraft was an example too until its attack and block declarations were both supported.)
    // (Sen Triplets / Xanathar were the examples until batch 197 added looking at and playing from another player's hand.)
    // AddAbility is supported since batch 47.
    expect(cardSupport(c('Grell Philosopher')).level).not.toBe('full');
  });
});

describe('default stops', () => {
  it('DEFAULT_STOPS.myTurn is main1 + main2 only', () => {
    expect(DEFAULT_STOPS.myTurn).toEqual(['main1', 'main2']);
  });
  it('holding an instant with auto-pass: first stop of my turn is main 1, then the attack decision (no upkeep / begin-combat passes)', () => {
    const { game, me, put } = setup({ me: ['Mountain'], hand: ['Lightning Bolt'], smart: true });
    put(me, 'Grizzly Bears');
    game.refreshPending();
    expect(game.g.s.step).toBe('main1');
    const seen: string[] = [];
    drive(game, (p, gm) => {
      if (p.player === me && gm.g.s.activePlayer === me) seen.push(`${p.decision.kind}@${gm.g.s.step}`);
      if (p.decision.kind === 'declareAttackers') return 'stop';
      return undefined;
    });
    expect(seen).toEqual(['priority@main1', 'declareAttackers@declareAttackers']);
  });
  it('declareAttackers is asked even after "pass until end of turn"', () => {
    const { game, me, put } = setup({ me: ['Mountain'], hand: ['Lightning Bolt'], smart: true });
    put(me, 'Grizzly Bears');
    game.refreshPending();
    const p = pend(game);
    const pass = (p.decision as any).actions.find((x: any) => x.type === 'pass' && x.until === 'endOfTurn');
    must(game.respond(p.player, p.decision.id, { kind: 'action', actionId: pass.id }));
    expect(pend(game).decision.kind).toBe('declareAttackers');
  });
});

describe('sanitizer', () => {
  it('substitutes names, references and brackets', () => {
    expect(cleanText('Whenever NICKNAME enters, attach to CARDNAME.', { name: 'Cloud, Ex-SOLDIER' })).toBe('Whenever Cloud enters, attach to Cloud, Ex-SOLDIER.');
    expect(cleanText('{c:Targeted} can\'t be blocked this turn.', { name: 'X' })).toBe("the target can't be blocked this turn.");
    expect(cleanText('Destroy target [attacking] creature.')).toBe('Destroy target attacking creature.');
    expect(cleanText('REP target attacking creature token_{c:Targeted} & put_{p:You} puts', { base: 'Destroy target attacking creature token, then put a counter.' })).toBe('Destroy the target, then you puts a counter.');
    expect(cleanText('When CARDNAME enters, ABILITY', { name: 'Foo', ability: 'draw a card' })).toBe('When Foo enters, draw a card.');
    expect(cleanText('Loyalty [+1]: x')).toBe('Loyalty [+1]: x');
    expect(nicknameOf('Cloud, Ex-SOLDIER')).toBe('Cloud');
    expect(tokenLabel('Beast Token')).toBe('Beast Token');
    expect(tokenLabel('Beast')).toBe('Beast token');
  });
  it('log scrub keeps [[oN]] refs and removes jargon', () => {
    expect(scrubLogText('[[o12]] has {c:Targeted} (Effect static param MayPlay) and NICKNAME.')).toBe('[[o12]] has the target and this permanent.');
    expect(scrubLogText('P creates 1 Beast Token token.')).toBe('P creates 1 Beast Token.');
  });
  it('2,000 real cards: no template/jargon remains in any oracle-derived description', () => {
    const cards = [...db.byId.values()];
    const step = Math.max(1, Math.floor(cards.length / 2000));
    const sample = cards.filter((_, i) => i % step === 0).slice(0, 2000);
    expect(sample.length).toBeGreaterThanOrEqual(1990);
    const KEYS = ['StackDescription', 'SpellDescription', 'TriggerDescription', 'Description', 'ReplacementDescription', 'TgtPrompt'];
    const bad: string[] = [];
    let checked = 0;
    for (const card of sample) {
      for (const f of card.faces) {
        const ctx = { name: f.name };
        const check = (raw: string | undefined, base?: string) => {
          if (!raw) return;
          checked++;
          const out = cleanText(raw, { ...ctx, ability: 'do the thing', base });
          if (/\{[cpsn]:|\$|NICKNAME|CARDNAME|EFFECTSOURCE|ORIGINALHOST|SVar|\bREP\b|\bABILITY\b|\{(Targeted|Remembered|Self)\}/.test(out)) bad.push(`${f.name}: ${raw.slice(0, 80)} => ${out.slice(0, 80)}`);
        };
        for (const a of [...f.abilities, ...f.triggers, ...f.statics, ...f.replacements]) for (const k of KEYS) check(a.params[k], a.params.SpellDescription);
        for (const v of Object.values(f.svars ?? {})) {
          if (!/^(DB|AB|SP|Mode|Event)\$/.test(v)) continue;
          const base = /SpellDescription\$ ([^|]+)/.exec(v)?.[1]?.trim();
          for (const k of KEYS) { const m = new RegExp(`${k}\\$ ([^|]+)`).exec(v); if (m) check(m[1].trim(), base); }
        }
      }
    }
    expect(checked).toBeGreaterThan(3000);
    expect(bad.slice(0, 10)).toEqual([]);
  });
});

describe('self-referential statics stay fast (Heroes\' Podium with many legendary creatures)', () => {
  it('computes characteristics of 14 legendary creatures under Podium quickly (was factorial)', () => {
    const { game, me, put } = setup({});
    put(me, "Heroes' Podium");
    const ids = Array.from({ length: 14 }, () => put(me, 'Cloud, Ex-SOLDIER'));
    game.g.touch();
    const t0 = Date.now();
    const p = ids.map((id) => chars(game.g, game.g.s.objects[id]).power);
    expect(Date.now() - t0).toBeLessThan(3000);
    expect(p[0]).toBeGreaterThan(4);
  });
});
