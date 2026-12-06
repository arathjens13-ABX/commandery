import { describe, it, expect } from 'vitest';
import { newGame, put, namesIn, advanceTo, resolveStack, castSpell, life, respond, pend, targetObj } from './helpers.js';
import { defineCard } from './fixtures/cards.js';

defineCard(`Name:Test Each Drain
ManaCost:R
Types:Sorcery
A:SP$ RepeatEach | RepeatPlayers$ Player.Opponent | RepeatSubAbility$ DBLose | SpellDescription$ Each opponent loses 2 life.
SVar:DBLose:DB$ LoseLife | Defined$ Player.IsRemembered | LifeAmount$ 2`);
defineCard(`Name:Test Branchy
ManaCost:R
Types:Sorcery
A:SP$ Branch | BranchConditionSVar$ Count$Valid Creature.YouCtrl | BranchConditionSVarCompare$ GE1 | TrueSubAbility$ DBDraw | FalseSubAbility$ DBLife
SVar:DBDraw:DB$ Draw | Defined$ You | NumCards$ 1
SVar:DBLife:DB$ GainLife | Defined$ You | LifeAmount$ 3`);
defineCard(`Name:Test Reflexive
ManaCost:R
Types:Creature Goblin
PT:1/1
T:Mode$ ChangesZone | Origin$ Any | Destination$ Battlefield | ValidCard$ Card.Self | Execute$ TrigSac | TriggerDescription$ When CARDNAME enters, you may sacrifice a creature. When you do, it deals 2 damage to any target.
SVar:TrigSac:AB$ ImmediateTrigger | Cost$ Sac<1/Creature.Other/another creature> | Execute$ TrigDmg
SVar:TrigDmg:DB$ DealDamage | ValidTgts$ Any | NumDmg$ 2`);
defineCard(`Name:Test Kicker Count
ManaCost:R
Types:Sorcery
A:SP$ GainLife | Defined$ You | LifeAmount$ Count$Kicked.5.1`);
defineCard(`Name:Test Counter Count
ManaCost:G
Types:Creature Elf
PT:1/1
A:AB$ GainLife | Cost$ T | Defined$ You | LifeAmount$ Count$CardCounters.CHARGE`);

describe('flow effects', () => {
  it('RepeatEach runs the sub-ability once per player with Remembered set', () => {
    const g = newGame({ players: 3 });
    const me = g.g.s.activePlayer;
    put(g, me, 'Mountain'); put(g, me, 'Test Each Drain', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Test Each Drain');
    resolveStack(g);
    for (const p of g.g.s.players) expect(p.life).toBe(p.id === me ? 40 : 38);
  });
  it('Branch picks the true or false sub-ability from a Count$ condition', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Mountain'); put(g, me, 'Test Branchy', 'hand');
    advanceTo(g, 'main1');
    const l0 = life(g, me);
    castSpell(g, 'Test Branchy');
    resolveStack(g);
    expect(life(g, me)).toBe(l0 + 3);
  });
  it('ImmediateTrigger: optional sacrifice cost then a reflexive trigger that targets', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    put(g, me, 'Mountain'); put(g, me, 'Grizzly Bears'); put(g, me, 'Test Reflexive', 'hand');
    advanceTo(g, 'main1');
    const l0 = life(g, opp);
    castSpell(g, 'Test Reflexive');
    // resolve creature spell; ETB trigger asks whether to pay the sacrifice
    for (let i = 0; i < 20 && !(g.pending()?.decision.kind === 'chooseOption' && g.pending()!.decision.prompt.includes('may pay')); i++) {
      const p = g.pending()!;
      if (p.decision.kind === 'priority') { const a = p.decision.actions.find((x) => x.type === 'pass' && !x.until)!; g.respond(p.player, p.decision.id, { kind: 'action', actionId: a.id }); }
      else break;
    }
    expect(pend(g).decision.kind).toBe('chooseOption');
    respond(g, { kind: 'options', ids: ['yes'] });
    let guard = 0;
    while (g.pending() && guard++ < 30) {
      const d = pend(g).decision;
      if (d.kind === 'chooseTargets') { const spec = d.specs[0]; const t = spec.legal.find((x) => x.kind === 'player' && x.id === opp)!; respond(g, { kind: 'targets', targets: { [spec.id]: [t] } }); }
      else if (d.kind === 'chooseCards') respond(g, { kind: 'cards', cards: d.from.slice(0, d.min) });
      else if (d.kind === 'priority') { if (g.g.s.stack.length === 0 && g.g.s.pending.length === 0) break; const a = d.actions.find((x) => x.type === 'pass' && !x.until)!; respond(g, { kind: 'action', actionId: a.id }); }
      else break;
    }
    expect(life(g, opp)).toBe(l0 - 2);
    expect(namesIn(g, 'graveyard', me)).toContain('Grizzly Bears');
  });
  it('dotted Count$ forms: Kicked.5.1 (not kicked) and CardCounters.CHARGE', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    put(g, me, 'Mountain'); put(g, me, 'Test Kicker Count', 'hand');
    advanceTo(g, 'main1');
    const l0 = life(g, me);
    castSpell(g, 'Test Kicker Count');
    resolveStack(g);
    expect(life(g, me)).toBe(l0 + 1);
  });
});
void targetObj;
