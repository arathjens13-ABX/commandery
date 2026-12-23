// Placeholder card faces for the prototype: the real card images come from Scryfall, which a published page may not load.
import type { ClientCard, ClientToken } from '@commandery/shared';

const TINT: Record<string, [string, string, string]> = {
  W: ['#e9dfc0', '#c9a95c', '#7d6a3a'], U: ['#9cc4ea', '#3a6fae', '#17365f'], B: ['#9b8aa8', '#55425f', '#1f1826'], R: ['#f0b08a', '#c2512f', '#5c1d12'], G: ['#a9d3a0', '#47814c', '#1b3d26'],
  M: ['#ecd592', '#b98f3a', '#5a4218'], L: ['#c9b79c', '#8a7355', '#43362a'], C: ['#c5ccd4', '#7f8a96', '#3a424b'],
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const hash = (s: string) => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0, 2166136261);

function wrap(text: string, n: number, max: number): string[] {
  const out: string[] = [];
  for (const para of text.split('\n')) {
    let line = '';
    for (const w of para.split(' ')) {
      if ((line + ' ' + w).length > n) { out.push(line); line = w; } else line = line ? line + ' ' + w : w;
    }
    out.push(line);
  }
  if (out.length > max) { out.length = max; out[max - 1] += ' ...'; }
  return out;
}

export function face(c: { name: string; typeLine: string; oracle?: string; manaCost?: string | null; colors: string[]; power?: unknown; toughness?: unknown }): string {
  const land = /Land/.test(c.typeLine);
  const [a, b, d] = TINT[land && !c.colors.length ? 'L' : c.colors.length > 1 ? 'M' : (c.colors[0] ?? 'C')]!;
  let h = hash(c.name);
  const r = (n: number) => { h = Math.imul(h, 1103515245) + 12345 >>> 0; return (h >>> 8) % n; };
  const sx = 90 + r(300), sy = 120 + r(90), sr = 26 + r(34);
  const ridge = (y: number, amp: number) => { let p = `M28 372 L28 ${y}`; for (let x = 28; x <= 460; x += 48) p += ` Q${x + 24} ${y - r(amp)} ${x + 48} ${y - r(amp / 2)}`; return p + ' L460 372 Z'; };
  const creature = /Creature/.test(c.typeLine);
  const cx = 170 + r(140), tall = 90 + r(70);
  const figure = creature
    ? `<path d="M${cx - 60} 372 Q${cx - 52} ${372 - tall} ${cx} ${360 - tall} Q${cx + 52} ${372 - tall} ${cx + 60} 372 Z" fill="${d}"/><circle cx="${cx}" cy="${340 - tall}" r="26" fill="${d}"/>${r(2) ? `<path d="M${cx - 24} ${330 - tall} l-16 -44 l30 22z M${cx + 24} ${330 - tall} l16 -44 l-30 22z" fill="${d}"/>` : `<path d="M${cx + 50} 372 L${cx + 74} ${290 - tall}" stroke="${d}" stroke-width="8"/>`}`
    : land ? '' : `<path d="M${cx} ${150 + r(30)} l44 70 l-44 90 l-44 -90z" fill="${d}" opacity=".85"/><path d="M${cx} 170 l0 130" stroke="${a}" stroke-width="4"/>`;
  const lines = wrap(c.oracle ?? '', 38, 8);
  const cost = (c.manaCost ?? '').match(/\{([^}]+)\}/g) ?? [];
  const pips = cost.map((m, i) => { const k = m.slice(1, -1); const f = TINT[k[0]!] && k.length === 1 && 'WUBRG'.includes(k) ? TINT[k]![k === 'B' ? 1 : 0] : '#d5d3cc'; const x = 446 - (cost.length - 1 - i) * 28; return `<circle cx="${x}" cy="46" r="13" fill="${f}" stroke="#111"/><text x="${x}" y="52" font-size="17" text-anchor="middle" fill="#111">${esc(k)}</text>`; }).join('');
  const room = 392 - cost.length * 28;
  const fs = Math.min(27, Math.floor((room / Math.max(c.name.length, 1)) * 1.9));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 488 680" width="488" height="680" font-family="Georgia,serif"><rect width="488" height="680" rx="24" fill="#0c0b10"/><rect x="16" y="16" width="456" height="636" rx="14" fill="${b}"/><rect x="24" y="24" width="440" height="44" rx="10" fill="${a}"/><text x="36" y="54" font-size="${fs}" font-weight="700" fill="#15110c">${esc(c.name)}</text>${pips}<defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${b}"/><stop offset="1" stop-color="${a}"/></linearGradient><clipPath id="k"><rect x="28" y="74" width="432" height="298"/></clipPath></defs><g clip-path="url(#k)"><rect x="28" y="74" width="432" height="298" fill="url(#g)"/><circle cx="${sx}" cy="${sy}" r="${sr}" fill="#fff" opacity=".55"/><path d="${ridge(270, 90)}" fill="${b}" opacity=".8"/>${figure}<path d="${ridge(340, 50)}" fill="${d}" opacity=".9"/></g><rect x="24" y="378" width="440" height="38" rx="8" fill="${a}"/><text x="36" y="404" font-size="${Math.min(21, 780 / c.typeLine.length)}" font-weight="700" fill="#15110c">${esc(c.typeLine)}</text><rect x="28" y="422" width="432" height="220" fill="#efe9da"/>${lines.map((l, i) => `<text x="40" y="${452 + i * 25}" font-size="21" fill="#1b1712">${esc(l)}</text>`).join('')}${c.power != null ? `<rect x="372" y="612" width="92" height="42" rx="10" fill="${a}" stroke="#111" stroke-width="2"/><text x="418" y="643" font-size="28" font-weight="700" text-anchor="middle" fill="#15110c">${c.power}/${c.toughness}</text>` : ''}</svg>`;
  return 'data:image/svg+xml,' + encodeURIComponent(svg);
}

/** Answers the app's own Scryfall and token requests from the files beside the prototype. */
export function installOffline(cards: ClientCard[], tokens: ClientToken[]): void {
  const by = new Map<string, unknown>();
  const key = (r: { scryfallSet: string; collectorNumber: string }) => `${r.scryfallSet.toLowerCase()}/${r.collectorNumber.toLowerCase()}`;
  const put = (img: { scryfallSet: string; collectorNumber: string } | undefined, faces: string[]) => {
    if (!img) return;
    const uris = faces.map((f) => ({ image_uris: { normal: f, small: f, large: f } }));
    by.set(key(img), { set: img.scryfallSet, collector_number: img.collectorNumber, ...(uris.length > 1 ? { card_faces: uris } : uris[0]) });
  };
  for (const c of cards) put(c.image as never, c.faces.map((f) => face(f as never)));
  for (const t of tokens) put(t.image as never, [face(t as never)]);
  const real = window.fetch.bind(window);
  window.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes('scryfall.com/cards/collection')) {
      const ids = (JSON.parse(String(init?.body)) as { identifiers: { set: string; collector_number: string }[] }).identifiers;
      return new Response(JSON.stringify({ data: ids.map((i) => by.get(`${i.set.toLowerCase()}/${i.collector_number.toLowerCase()}`)).filter(Boolean) }), { status: 200 });
    }
    if (url.includes('tokens.client.json')) return new Response(JSON.stringify(tokens), { status: 200 });
    if (/\/data\/[\w.]+\.json/.test(url) && !url.includes('scene-')) return new Response('[]', { status: 200 });
    return real(input as never, init);
  }) as typeof fetch;
}
