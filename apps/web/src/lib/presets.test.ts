import { describe, expect, it } from 'vitest';
import { DEFAULT_STOPS } from '@commandery/shared';
import { capturePreset, commanderKey, presetPatch, upsertPreset } from './presets';
import type { SettingsState } from './settings';

const base = {
  stops: { myTurn: [...DEFAULT_STOPS.myTurn], opponentsTurn: [...DEFAULT_STOPS.opponentsTurn], autoYield: ['Rhystic Study'] },
  boardLayout: 'zones', expandActive: true, animations: false, castSpotlight: true, pacingMs: 500, autoConfirm: true, confirmPass: true, tableTheme: 'starfall', textOnly: true,
} as unknown as SettingsState;

describe('table presets', () => {
  it('captures only table settings, as a copy', () => {
    const p = capturePreset(base, '  Combo  ');
    expect(p.name).toBe('Combo');
    expect(Object.keys(p.data).sort()).toEqual(['animations', 'autoConfirm', 'boardLayout', 'castSpotlight', 'confirmPass', 'expandActive', 'pacingMs', 'stops', 'tableTheme']);
    (base.stops as { autoYield: string[] }).autoYield.push('x');
    expect((p.data.stops as { autoYield: string[] }).autoYield).toEqual(['Rhystic Study']);
  });
  it('replaces a preset with the same name (any case)', () => {
    const a = capturePreset(base, 'Fast');
    const b = { ...capturePreset(base, 'fast'), data: { ...a.data, pacingMs: 0 as const } };
    const list = upsertPreset(upsertPreset([], a), b);
    expect(list).toHaveLength(1);
    expect(presetPatch(list[0]!).pacingMs).toBe(0);
  });
  it('keys decks by commanders in any order', () => {
    expect(commanderKey(['Tymna the Weaver', 'Kraum, Ludevic’s Opus'])).toBe(commanderKey(['Kraum, Ludevic’s Opus', 'tymna the weaver']));
  });
});
