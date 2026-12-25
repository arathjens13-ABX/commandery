// "Why did this trigger twice?" (AGR, Dec 25): every trigger notes the card that set it off, and an additional trigger notes the card that made it.
import { describe, expect, it } from 'vitest';
import { Play, type Board } from './play.js';
import { buildView } from '../src/view.js';

const HARMONIC = 'Panharmonicon', YARROK = 'Yarok, the Desecrated', VISIONARY = 'Elvish Visionary';
/** "set off by / made additional by" for each trigger of `card`, in the order they went on the stack. */
function whys(p: Play, card: string): string[] {
  const s = p.game.g.s;
  return s.log.filter((e) => / triggers: /.test(e.text) && e.refs?.[e.text.slice(2, e.text.indexOf(']]'))]?.name === card).map((e) => {
    const name = (t?: string) => (t ? e.refs?.[t.slice(2, -2)]?.name ?? t : '-');
    return `${name(e.by)} / ${name(e.extraFrom)}`;
  });
}
const enters = (b: Board) => whys(new Play({ hand: [VISIONARY], ...b }).cast(VISIONARY), VISIONARY);

describe('why a trigger happened more than once', () => {
  it('one trigger has nothing to explain', () => expect(enters({})).toEqual([`${VISIONARY} / -`]));
  it('names the card that doubled it', () => expect(enters({ mine: [HARMONIC] })).toEqual([`${VISIONARY} / -`, `${VISIONARY} / ${HARMONIC}`]));
  it('names each doubler when several add up', () => {
    const got = enters({ mine: [HARMONIC, YARROK] });
    expect(got).toHaveLength(3);
    expect(got.slice(1).sort()).toEqual([`${VISIONARY} / ${HARMONIC}`, `${VISIONARY} / ${YARROK}`]);
  });
  it("an opponent's doubler does nothing for you", () => expect(enters({ theirs: [HARMONIC] })).toEqual([`${VISIONARY} / -`]));
  it('two creatures connecting are two causes, not a doubler (Old Gnawbone)', () => {
    const p = new Play({ mine: ['Old Gnawbone', 'Grizzly Bears'] }).attack(['Old Gnawbone', 'Grizzly Bears']);
    expect(whys(p, 'Old Gnawbone').sort()).toEqual(['Grizzly Bears / -', 'Old Gnawbone / -']);
  });
  it('a card drawn in secret is never named', () => {
    const p = new Play({ mine: ['Psychosis Crawler'], hand: ['Divination', 'Opt', 'Opt'], library: ['Forest', 'Forest', 'Forest'] }).cast('Divination');
    const got = whys(p, 'Psychosis Crawler');
    expect(got.length).toBeGreaterThan(0);
    expect(new Set(got)).toEqual(new Set(['- / -']));
  });
  it('the stack says it too, to everyone', () => {
    const p = new Play({ mine: [HARMONIC], hand: [VISIONARY] }).cast(VISIONARY);
    const g = p.game.g, trig = g.s.log.find((e) => e.extraFrom)!;
    const base = { kind: 'triggered', sourceId: trig.by!.slice(2, -2), sourceName: VISIONARY, controller: p.me, ability: { params: {} }, svars: {}, targets: {}, x: 0, modes: [], kicked: 0, isCopy: false, text: 'draw' };
    g.s.stack.push({ ...base, id: 'a1', by: trig.by, extraFrom: trig.extraFrom } as never);
    const it1 = buildView(g, p.opp, null).stack.at(-1)!;
    expect([it1.by?.name, it1.extraFrom]).toEqual([VISIONARY, HARMONIC]);
    // a doubler turned face down keeps its secret
    g.s.objects[trig.extraFrom!.slice(2, -2)]!.faceDown = true;
    expect(buildView(g, p.opp, null).stack.at(-1)!.extraFrom).toBe('a face-down card');
  });
});
