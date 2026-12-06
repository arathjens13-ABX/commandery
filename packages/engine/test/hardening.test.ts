// Hardening: consent prompts don't name unseen cards, face-down commanders aren't flagged, unchanged setStops is a no-op.
import { describe, it, expect } from 'vitest';
import { newGame, put, pend } from './helpers.js';

describe('hardening: consent prompt card names', () => {
  it('says "a card" for a card the consenting player cannot see, and names visible ones', () => {
    const g = newGame({ rated: false });
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const id = put(g, me, 'Forest', 'hand'); // my hand card: the opponent cannot see it
    expect(g.manual(me, { op: 'gainControl', card: id, controller: opp }).ok).toBe(true);
    const p = pend(g);
    expect(p.player).toBe(opp);
    expect(p.decision.prompt).toContain('give control of a card');
    expect(p.decision.prompt).not.toMatch(/Forest/);
  });
  it('still names a card the consenting player can see', () => {
    const g = newGame({ rated: false });
    const me = g.g.s.activePlayer;
    const opp = me === 'p1' ? 'p2' : 'p1';
    const id = put(g, opp, 'Forest');
    expect(g.manual(me, { op: 'tap', card: id, tapped: true }).ok).toBe(true);
    expect(pend(g).decision.prompt).toMatch(/tap Forest/);
  });
});

describe('hardening: face-down commander view', () => {
  it('does not flag or link a face-down commander for opponents', () => {
    const g = newGame();
    const owner = 'p1';
    const key = g.g.s.players.find((p) => p.id === owner)!.commanderKeys[0];
    const cmd = Object.values(g.g.s.objects).find((x) => x.commanderKey === key)!;
    cmd.zone = 'battlefield'; cmd.faceDown = true; cmd.controller = owner;
    g.g.s.lists[owner].command = g.g.s.lists[owner].command.filter((x) => x !== cmd.id);
    g.g.s.battlefield.push(cmd.id); g.g.touch();
    const opp = g.view('p2');
    expect(opp.objects[cmd.id]?.isCommander).toBe(false);
    expect(opp.players.find((p) => p.id === owner)!.commanders[0].objectId).toBeUndefined();
    const mine = g.view(owner);
    expect(mine.objects[cmd.id].isCommander).toBe(true);
    expect(mine.players.find((p) => p.id === owner)!.commanders[0].objectId).toBe(cmd.id);
  });
});

describe('hardening: setStops', () => {
  it('unchanged stops neither bump the version nor append to the input log', () => {
    const g = newGame();
    const cur = g.g.player('p1').stops;
    const v = g.version(), n = g.inputLog().length;
    expect(g.setStops('p1', { ...cur, myTurn: [...cur.myTurn], opponentsTurn: [...cur.opponentsTurn] }).ok).toBe(true);
    expect(g.version()).toBe(v);
    expect(g.inputLog().length).toBe(n);
    expect(g.setStops('p1', { ...cur, myTurn: ['main1'], opponentsTurn: [] }).ok).toBe(true);
    expect(g.version()).toBeGreaterThan(v);
    expect(g.inputLog().length).toBe(n + 1);
  });
});
