// A board wipe says what it could not destroy, and why (AGR's report 6, 2026-12-27: "I still have some creatures left").
import { describe, it, expect } from 'vitest';
import { Play } from './play.js';
const told = (g: Play) => g.log().filter((l) => l.startsWith('Survived'));

describe('what survives being destroyed, in the log', () => {
  it("Nevinyrral's Disk: names the Dragons and the card that saved them, which is gone itself", () => {
    const g = new Play({ mine: ["Nevinyrral's Disk", 'Call the Spirit Dragons', 'Utvara Hellkite', 'Yosei, the Morning Star', 'Grizzly Bears'] }).activate("Nevinyrral's Disk");
    expect(told(g)).toEqual(['Survived, indestructible from Call the Spirit Dragons: Utvara Hellkite, Yosei, the Morning Star.']);
    expect(g.all('Call the Spirit Dragons')).toHaveLength(0);
    expect(g.all('Utvara Hellkite')).toHaveLength(1);
    expect(g.log()).toContain("Nevinyrral's Disk destroys 3 permanents.");
  });

  it('counts equal tokens', () => {
    const g = new Play({ mine: ['Eldrazi Monument'], hand: ['Dragon Fodder', 'Day of Judgment'] }).cast('Dragon Fodder').cast('Day of Judgment');
    expect(told(g)).toEqual(['Survived, indestructible from Eldrazi Monument: Goblin Token ×2.']);
  });

  it('no other card is named when the permanent has it by itself', () => {
    const g = new Play({ mine: ['Darksteel Colossus'], theirs: ['Grizzly Bears'], hand: ['Day of Judgment'] }).cast('Day of Judgment');
    expect(told(g)).toEqual(['Survived, indestructible: Darksteel Colossus.']);
  });

  it('a spell that gave it until end of turn is named too', () => {
    const g = new Play({ mine: ['Grizzly Bears'], hand: ['Heroic Intervention', 'Day of Judgment'] }).cast('Heroic Intervention').cast('Day of Judgment');
    expect(told(g)).toEqual(['Survived, indestructible from Heroic Intervention: Grizzly Bears.']);
  });

  it('a spell that destroys one permanent says so as well', () => {
    const g = new Play({ theirs: ['Darksteel Colossus'], hand: ['Murder'] }).cast('Murder', { targets: ['Darksteel Colossus'] });
    expect(told(g)).toEqual(['Survived, indestructible: Darksteel Colossus.']);
    expect(g.all('Darksteel Colossus', g.opp)).toHaveLength(1);
  });

  it('says nothing when nothing survived', () => {
    expect(told(new Play({ mine: ['Grizzly Bears'], hand: ['Day of Judgment'] }).cast('Day of Judgment'))).toEqual([]);
  });
});
