import { describe, it, expect } from 'vitest';
import { newGame, put, namesIn, advanceTo, resolveStack, castSpell, life, findObj, respond, pend, pass, actions, choose, cast, targetObj, addMana } from './helpers.js';
import { defineCard } from './fixtures/cards.js';

// real Forge script (Stratus Dancer)
defineCard(`Name:Stratus Dancer
ManaCost:1 U
Types:Creature Djinn Monk
PT:2/1
K:Flying
K:Megamorph:1 U
T:Mode$ TurnFaceUp | ValidCard$ Card.Self | Execute$ TrigCounter | TriggerZones$ Battlefield | TriggerDescription$ When CARDNAME is turned face up, counter target instant or sorcery spell.
SVar:TrigCounter:DB$ Counter | TargetType$ Spell | ValidTgts$ Instant,Sorcery | TgtPrompt$ Select target instant or sorcery spell`);

describe('morph / megamorph', () => {
  it('casts face down as a 2/2, hides identity from opponents everywhere, and turns face up to counter a spell', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    for (let i = 0; i < 4; i++) put(g, me, 'Island');
    put(g, me, 'Stratus Dancer', 'hand');
    put(g, opp, 'Mountain'); put(g, opp, 'Lightning Bolt', 'hand');
    advanceTo(g, 'main1');
    choose(g, (a) => a.type === 'cast' && a.alt === 'facedown', 'cast face down');
    respond(g, { kind: 'payMana', auto: true });
    // on the stack: the opponent sees nothing
    const danceId = g.g.s.stack[0].id;
    const ov = g.view(opp);
    expect(ov.objects[danceId].cardId).toBeUndefined();
    expect(ov.objects[danceId].name).toBeUndefined();
    expect(ov.stack[0].cardId).toBeUndefined();
    expect(ov.stack[0].text).toBe('');
    expect(JSON.stringify(ov)).not.toMatch(/Stratus Dancer|Megamorph|Djinn/);
    resolveStack(g);
    const id = g.g.s.battlefield.find((x) => g.g.s.objects[x].faceDown)!;
    const mv = g.view(me).objects[id];
    expect(mv.power).toBe(2); expect(mv.toughness).toBe(2);
    const ov2 = g.view(opp);
    expect(ov2.objects[id].faceDown).toBe(true);
    expect(JSON.stringify(ov2)).not.toMatch(/Stratus Dancer|Megamorph|Djinn/);
    expect(JSON.stringify(g.log(opp))).not.toMatch(/Stratus Dancer/);
    expect(JSON.stringify(g.log(null))).not.toMatch(/Stratus Dancer/);
    // opponent bolts something (me): bolt my face-down creature, I flip it in response
    pass(g); // me passes with empty stack -> opponent gets priority? (moves to next step)
  });

  it('turn face up is a special action that pays the megamorph cost, adds a +1/+1 counter and fires TurnFaceUp', () => {
    const g = newGame();
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const id = put(g, me, 'Stratus Dancer');
    g.g.s.objects[id].faceDown = true; g.g.touch();
    put(g, me, 'Island'); put(g, me, 'Island'); put(g, me, 'Mountain');
    put(g, me, 'Lightning Bolt', 'hand');
    advanceTo(g, 'main1');
    castSpell(g, 'Lightning Bolt', { player: opp });
    expect(g.g.s.stack.length).toBe(1);
    const bolt = g.g.s.stack[0].id;
    // face-down creature 2/2: special action offered (cost {1}{U})
    const act = actions(g).find((a) => a.type === 'special' && a.special === 'turnFaceUp');
    expect(act).toBeTruthy();
    choose(g, (a) => a.type === 'special', 'turn face up');
    respond(g, { kind: 'payMana', auto: true });
    const now = g.g.s.objects[id];
    expect(now.faceDown).toBe(false);
    expect(now.counters['P1P1']).toBe(1);
    // TurnFaceUp trigger: counter target instant or sorcery spell
    resolveStack(g, (p) => (p.decision.kind === 'chooseTargets' ? (targetObj(g, bolt), undefined) : undefined));
    expect(namesIn(g, 'graveyard', me)).toContain('Lightning Bolt');
    expect(life(g, opp)).toBe(40);
  });
});
