import { describe, expect, it } from 'vitest';
import type { AskWhy, Decision, GameView } from '@commandery/shared';
import { whyLine, whyText } from './askWhy';

const v = { you: 'me', players: [{ id: 'me', name: 'Ann' }, { id: 'bo', name: 'Bo' }] } as unknown as GameView;
const say = (why: AskWhy, over: object = {}, title = 'Choose a card') => {
  const l = whyLine(v, { kind: 'chooseCards', why, ...over } as unknown as Decision, title);
  return l && `${l.before}${l.name}${l.after}${l.because ? `, because of ${l.because}` : ''}`;
};

describe('what a choice is for', () => {
  it.each<[Partial<AskWhy>, string]>([
    [{ stage: 'casting' }, "You're casting Clone"],
    [{ stage: 'using' }, "You're using Clone"],
    [{ stage: 'trigger' }, 'Clone triggered'],
    [{ stage: 'entering' }, 'Clone is entering the battlefield'],
    [{ stage: 'entering', because: 'Rite of Replication' }, 'Clone is entering the battlefield, because of Rite of Replication'],
    [{ stage: 'resolving', kind: 'spell', by: 'bo' }, "Bo's Clone is resolving"],
    [{ stage: 'resolving', kind: 'triggered', by: 'me' }, "Clone's trigger is resolving"],
    [{ stage: 'resolving', kind: 'activated' }, "Clone's ability is resolving"],
    [{ stage: 'other', by: 'bo' }, "For Bo's Clone"],
  ])('%j', (w, out) => expect(say({ name: 'Clone', stage: 'other', ...w })).toBe(out));

  it('stays quiet when the title already says it', () => {
    const w: AskWhy = { name: 'Clone', stage: 'casting', text: 'Copy a creature.' };
    expect(say(w, { kind: 'payMana' }, 'Pay {3}{U} for Clone')).toBeNull();
    expect(say({ ...w, because: 'Cascade' }, { kind: 'payMana' }, 'Pay {3}{U} for Clone')).toContain('Cascade');
    expect(whyText(w, 'Clone: copy a creature?')).toBeUndefined();
    expect(whyText(w, 'Choose a creature')).toBe('Copy a creature.');
    expect(say({ name: 'x', stage: 'other' }, { why: undefined })).toBeNull();
  });
  it('puts what the card does before its keywords', () =>
    expect(whyText({ name: 'Rite', stage: 'casting', text: 'Kicker {5} (You may pay an additional {5}.)\nCreate a token.' }, '')).toBe('Create a token.\nKicker {5}'));
  it('writes mana as symbols', () => expect(whyText({ name: 'Boots', stage: 'using', text: 'Equip 1 W' }, '')).toBe('Equip {1}{W}'));
});
