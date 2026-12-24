import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ClientCard } from '@commandery/shared';
import { CardFrame, displayFromClient } from './CardFrame';

const face = (name: string, manaCost: string, typeLine: string, oracle: string) => ({ name, manaCost, typeLine, oracle, colors: ['B'] });
const card = {
  id: 'x', layout: 'omen', faces: [face('Feral Deathgorger', '{5}{B}', 'Creature — Dragon', 'Flying, deathtouch'), face('Dusk Sight', '{1}{B}', 'Sorcery — Omen', 'Draw a card.')],
} as unknown as ClientCard;

describe('two-part cards in the text preview', () => {
  it('prints the other half when asked', () => {
    const html = renderToStaticMarkup(<CardFrame d={displayFromClient(card)} size="lg" halves />);
    expect(html).toContain('Dusk Sight');
    expect(html).toContain('Sorcery — Omen');
    expect(html).toContain('Draw a card.');
  });
  it('small tiles stay as they were', () => {
    expect(renderToStaticMarkup(<CardFrame d={displayFromClient(card)} size="md" />)).not.toContain('Dusk Sight');
  });
});
