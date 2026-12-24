// The picture part of a card drawn by the site itself: a painting when there is one, otherwise an emblem of the card's type in its colours.
import type { ReactNode } from 'react';

const TINT: Record<string, string> = { W: '#d9cd98', U: '#3f7fc4', B: '#6d5a80', R: '#cf5a36', G: '#38905a' };

const EMBLEM: [RegExp, ReactNode][] = [
  [/Creature/, <path d="M32 30c-9 0-17 9-17 17 0 6 5 8 9 7 3-1 5-2 8-2s5 1 8 2c4 1 9-1 9-7 0-8-8-17-17-17zM12 22a6 8 0 1 0 .01 0zM25 8a6 9 0 1 0 .01 0zM39 8a6 9 0 1 0 .01 0zM52 22a6 8 0 1 0 .01 0z" />],
  [/Planeswalker/, <path d="M32 6l6 20 16-8-10 15 12 9-17 1-7 15-7-15-17-1 12-9-10-15 16 8z" />],
  [/Land/, <path d="M4 50l17-29 10 16 7-10 22 23zM46 10a6 6 0 1 0 .01 0z" />],
  [/Artifact/, <path d="M28 6h8l2 7 6 3 7-4 5 6-4 7 2 5 6 3v7l-7 2-3 6 3 7-6 4-6-4-6 1-3 6h-6l-3-6-6-3-7 2-4-6 4-6-1-6-6-4 1-7 7-1 3-5-2-7 6-4 6 3 5-2zM32 23a9 9 0 1 0 .01 0z" />],
  [/Enchantment/, <path d="M32 5l5 20 20 7-20 7-5 20-5-20-20-7 20-7z" />],
  [/Battle/, <path d="M32 6l22 8v16c0 14-9 23-22 28C19 53 10 44 10 30V14z" />],
  [/./, <path d="M38 4L14 36h14l-4 24 26-34H35z" />],
];

export function ArtPanel({ name, typeLine, colors, url }: { name: string; typeLine?: string; colors: string[]; url: string | null }) {
  const tints = colors.map((c) => TINT[c]).filter(Boolean) as string[];
  const [a, b] = tints.length > 1 ? tints : [tints[0] ?? (typeLine?.includes('Land') ? '#9a7f4e' : '#8a93a3'), '#14191f'];
  const turn = [...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 360, 7); // each card its own light
  return (
    <div className="card-art-pic" style={{ background: `radial-gradient(circle at ${20 + (turn % 60)}% 20%, #fff5, transparent 45%), linear-gradient(${turn}deg, ${a}, ${b})` }}>
      {url ? <img src={url} alt="" loading="lazy" draggable={false} /> : <svg viewBox="0 0 64 64" aria-hidden fillRule="evenodd">{EMBLEM.find(([re]) => re.test(typeLine || '?'))![1]}</svg>}
    </div>
  );
}
