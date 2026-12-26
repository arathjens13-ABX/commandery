import { describe, expect, it } from 'vitest';
import type { CommanderState, GameView } from '@commandery/shared';
import { commanderNow } from './CommandSpot';

const cmdr = (over: Partial<CommanderState> = {}): CommanderState => ({ key: 'me:c', cardId: 'c', name: 'Atraxa', objectId: 'o1', zone: 'command', timesCastFromCommandZone: 0, tax: 0, ...over });
const view = (actions: unknown[] | null, over: Partial<GameView> = {}): GameView =>
  ({ you: 'me', status: 'playing', activePlayer: 'me', step: 'main1', pending: actions ? { player: 'me', mine: true, kind: 'priority', decision: { kind: 'priority', actions } } : null, ...over }) as unknown as GameView;
const cast = { id: 'a', type: 'cast', card: 'o1' };

describe('commanderNow', () => {
  it('offers the cast only when the game does', () => {
    expect(commanderNow(view([cast]), 'me', cmdr())).toEqual({ can: 'cast', why: null });
    expect(commanderNow(view([{ ...cast, card: 'x' }]), 'me', cmdr({ castWait: 'mana' }))).toEqual({ can: null, why: 'Not enough mana' });
    expect(commanderNow(view([{ ...cast, affordable: false }]), 'me', cmdr({ castWait: 'mana' })).can).toBeNull();
    expect(commanderNow(view(null), 'me', cmdr())).toEqual({ can: null, why: null });
  });
  it('says what it is waiting for', () => {
    const wait = cmdr({ castWait: 'timing' });
    expect(commanderNow(view(null, { activePlayer: 'opp' }), 'me', wait).why).toBe('On your turn');
    expect(commanderNow(view([], { step: 'upkeep' }), 'me', wait).why).toBe('Main phase only');
    expect(commanderNow(view([]), 'me', wait).why).toBe('After the stack');
    expect(commanderNow(view([]), 'me', cmdr()).why).toBe("Can't be cast now");
  });
  it('a signature spell waits for its Oathbreaker, by name', () => {
    const lead = cmdr({ key: 'w', name: 'Chandra, Torch of Defiance', objectId: 'o2' }), spell = cmdr({ key: 's', name: 'Lightning Bolt', signatureOf: 'w', castWait: 'oathbreaker' });
    const players = [{ id: 'me', commanders: [lead, spell] }] as unknown as GameView['players'];
    expect(commanderNow(view([], { players }), 'me', spell)).toEqual({ can: null, why: 'Waits for Chandra' });
    expect(commanderNow(view([cast], { players }), 'me', { ...spell, castWait: undefined }).can).toBe('cast');
  });
  it('an ability from the command zone is Use, and nothing is offered elsewhere or to others', () => {
    expect(commanderNow(view([{ id: 'n', type: 'activate', card: 'o1' }]), 'me', cmdr({ castWait: 'timing' })).can).toBe('use');
    expect(commanderNow(view([cast]), 'me', cmdr({ zone: 'battlefield' })).can).toBeNull();
    expect(commanderNow(view([cast]), 'opp', cmdr()).can).toBeNull();
    expect(commanderNow(view([cast], { status: 'finished' }), 'me', cmdr()).can).toBeNull();
  });
});
