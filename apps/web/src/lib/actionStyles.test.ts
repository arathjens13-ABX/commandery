import { describe, expect, it } from 'vitest';
import { ACTION_CHOICES, ACTION_STYLES, choiceOf, choicePatch, isActionStyle, STYLE_INFO } from './actionStyles';

describe('the action style setting', () => {
  it('offers nine styles and No animations, each with a name and an explanation', () => {
    expect(ACTION_CHOICES).toEqual([...ACTION_STYLES, 'none']);
    for (const c of ACTION_CHOICES) expect(STYLE_INFO[c].name && STYLE_INFO[c].what).toBeTruthy();
  });
  it('shows No animations to a player who had animations off before there were styles', () => {
    expect(choiceOf({ animations: false, actionStyle: 'mix' })).toBe('none');
  });
  it('keeps the last style while animations are off', () => {
    const s = { animations: true, actionStyle: 'comic' as const };
    const off = { ...s, ...choicePatch('none') };
    expect(choiceOf(off)).toBe('none');
    expect(off.actionStyle).toBe('comic');
    expect(choiceOf({ ...off, ...choicePatch('film') })).toBe('film');
  });
  it('does not take a style it does not know from saved settings', () => {
    expect(isActionStyle('none')).toBe(false);
    expect(isActionStyle('disco')).toBe(false);
    expect(isActionStyle('field')).toBe(true);
  });
});
