import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { normalizeName, pictureUrl } from '@commandery/shared';
import type { BracketData, CardDef, ClientCard, ClientToken, TokenDef } from '@commandery/shared';
import { parsePictures } from '../src/pictures.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../data/generated');
const load = <T>(f: string): T => JSON.parse(readFileSync(join(DIR, f), 'utf8')) as T;

const cards = load<CardDef[]>('cards.full.json');
const byName = new Map(cards.map((c) => [c.name, c]));
const get = (n: string): CardDef => {
  const c = byName.get(n);
  if (!c) throw new Error(`missing card ${n}`);
  return c;
};

describe('where the pictures are', () => {
  // Fails after moving Forge to a newer commit: run npm run pictures -w @commandery/carddb
  it('known for every card you can play, and every token', () => {
    const clients = load<ClientCard[]>('cards.client.json');
    expect(clients.filter((c) => c.legal.commander !== 'not_legal' && !c.image?.pic).map((c) => c.name)).toEqual([]);
    expect(clients.filter((c) => c.legal.commander !== 'not_legal' && c.image?.borrowed).map((c) => c.name)).toEqual([]);
    expect(clients.filter((c) => !c.image?.pic).length).toBeLessThan(clients.length / 1000);
    expect(load<ClientToken[]>('tokens.client.json').filter((t) => !t.image?.pic).map((t) => t.id)).toEqual([]);
    expect(clients.filter((c) => (c.layout === 'transform' || c.layout === 'modal_dfc') && c.image?.pic && !c.image.pic.back && !c.image.borrowed).map((c) => c.name)).toEqual([]);
  });

  it('gives addresses as Scryfall writes them', () => {
    const pic = parsePictures('drc/29\t9aeb44e0-2257-444a-b805-7e939ca5f6fe\t2W\tSomeone\n=A-Nissa\tdrc/29\tB\n');
    const nissa = pic.printings.get('drc/29')!;
    expect(nissa).toMatchObject({ back: true, frame: 'walker', artist: 'Someone' });
    expect(pictureUrl(nissa, 'normal')).toBe('https://cards.scryfall.io/normal/front/9/a/9aeb44e0-2257-444a-b805-7e939ca5f6fe.jpg');
    expect(pictureUrl(nissa, 'small', 'back')).toBe('https://cards.scryfall.io/small/back/9/a/9aeb44e0-2257-444a-b805-7e939ca5f6fe.jpg');
    expect(pic.standIns.get(normalizeName('A-Nissa'))).toEqual({ scryfallSet: 'drc', collectorNumber: '29', borrowed: true });
  });
});

describe('generated card data', () => {
  it('has the expected scale and meta', () => {
    expect(cards.length).toBeGreaterThan(34000);
    const meta = load<{ cardCount: number; commanderLegalCount: number; forgeCommit: string }>('meta.json');
    expect(meta.cardCount).toBe(cards.length);
    expect(meta.commanderLegalCount).toBe(cards.filter((c) => c.legal.commander === 'legal').length);
    expect(meta.forgeCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(new Set(cards.map((c) => c.id)).size).toBe(cards.length);
  });

  it('Atraxa identity is WUBG', () => {
    const a = get("Atraxa, Praetors' Voice");
    expect(a.colorIdentity).toEqual(['W', 'U', 'B', 'G']);
    expect(a.faces[0].manaCost).toBe('{G}{W}{U}{B}');
    expect(a.cmc).toBe(4);
    expect(a.canBeCommander).toBe(true);
    expect(a.id).toBe('atraxa-praetors-voice');
  });

  it('Delver is a transform card with two faces', () => {
    const d = get('Delver of Secrets');
    expect(d.layout).toBe('transform');
    expect(d.faces).toHaveLength(2);
    expect(d.faces[1].name).toBe('Insectile Aberration');
    expect(d.faces[1].manaCost).toBeNull();
    expect(d.faces[1].colors).toEqual(['U']);
    expect(d.faces[1].power).toBe('3');
    expect(d.colorIdentity).toEqual(['U']);
  });

  it('Fire // Ice is a split card', () => {
    const f = get('Fire // Ice');
    expect(f.layout).toBe('split');
    expect(f.faces.map((x) => x.name)).toEqual(['Fire', 'Ice']);
    expect(f.cmc).toBe(4);
    expect(f.colorIdentity).toEqual(['U', 'R']);
    expect(f.faces[0].abilities[0].api).toBe('DealDamage');
    expect(f.faces[1].oracle).toContain('\n');
  });

  it('adventure cards keep front name and Adventure subtype on face 2', () => {
    const b = get('Bonecrusher Giant');
    expect(b.layout).toBe('adventure');
    expect(b.faces[1].typeLine).toBe('Instant — Adventure');
    expect(b.cmc).toBe(3);
  });

  it('legality', () => {
    expect(get('Sol Ring').legal.commander).toBe('legal');
    expect(get('Mana Crypt').legal.commander).toBe('banned');
    expect(get('Black Lotus').legal.commander).toBe('banned');
    expect(get('A-Ocelot Pride').legal.commander).toBe('not_legal');
    expect(get('Ocelot Pride').legal.commander).toBe('legal');
    const van = cards.find((c) => c.faces[0].types.cardTypes.includes('Vanguard'));
    expect(van?.legal.commander).toBe('not_legal');
    expect(get('Everythingamajig').legal.commander).toBe('not_legal'); // Unfinity
    expect(cards.filter((c) => c.faces[0].types.cardTypes.includes('Plane')).every((c) => c.legal.commander === 'not_legal')).toBe(true);
    expect(get('Sol Ring').legal.duelCommander).toBe('banned');
  });

  it('color identity rules: basic land types and reminder text', () => {
    expect(get('Sacred Foundry').colorIdentity).toEqual(['W', 'R']);
    expect(get('Forest').colorIdentity).toEqual(['G']);
    expect(get('Command Tower').colorIdentity).toEqual([]);
    expect(get('Dryad Arbor').colorIdentity).toEqual(['G']);
    expect(get('Kenrith, the Returned King').colorIdentity).toEqual(['W', 'U', 'B', 'R', 'G']);
  });

  it('partner kinds', () => {
    expect(get('Thrasios, Triton Hero').partner).toEqual({ kind: 'partner' });
    expect(get('Rowan Kenrith').partner).toEqual({ kind: 'partnerWith', name: 'Will Kenrith' });
    expect(get('Wilson, Refined Grizzly').partner).toEqual({ kind: 'chooseBackground' });
    expect(get('Rose Tyler').partner).toEqual({ kind: 'doctorsCompanion' });
    expect(get('The Tenth Doctor').partner).toEqual({ kind: 'doctor' });
    const bg = cards.find((c) => c.partner?.kind === 'background');
    expect(bg?.canBeCommander).toBe(true);
    expect(cards.some((c) => c.partner?.kind === 'friendsForever')).toBe(true);
    expect(cards.some((c) => c.partner?.kind === 'other')).toBe(true);
    expect(get('Sol Ring').partner).toBeUndefined();
  });

  it('commander eligibility', () => {
    expect(get('Aminatou, the Fateshifter').canBeCommander).toBe(true); // Text: can be your commander
    expect(get('Sol Ring').canBeCommander).toBe(false);
    expect(get('Delver of Secrets').canBeCommander).toBe(false);
  });

  it('maxCopies', () => {
    expect(get('Relentless Rats').maxCopies).toBe(999);
    expect(get('Seven Dwarves').maxCopies).toBe(7);
    expect(get('Nazgûl').maxCopies).toBe(9);
    expect(get('Forest').maxCopies).toBe(999);
    expect(get('Snow-Covered Island').maxCopies).toBe(999);
    expect(get('Sol Ring').maxCopies).toBe(1);
  });

  it('game changers and bracket flags', () => {
    expect(get('Rhystic Study').gameChanger).toBe(true);
    expect(get('Sol Ring').gameChanger).toBe(false);
    expect(cards.filter((c) => c.gameChanger).length).toBeGreaterThanOrEqual(45);
    expect(get('Armageddon').bracketFlags.massLandDenial).toBe(true);
    expect(get('Time Warp').bracketFlags.chainedExtraTurn).toBe(true);
    expect(get('Time Warp').bracketFlags.extraTurn).toBe(true);
  });

  it('images and release dates', () => {
    const withImg = cards.filter((c) => c.image).length;
    expect(withImg / cards.length).toBeGreaterThan(0.99);
    const sr = get('Sol Ring');
    expect(sr.image?.scryfallSet).toMatch(/^[a-z0-9]+$/);
    expect(sr.releaseDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('script lines are parsed', () => {
    const k = get('Kenrith, the Returned King');
    const ab = k.faces[0].abilities[0];
    expect(ab.kind).toBe('AB');
    expect(ab.api).toBe('PumpAll');
    expect(ab.params.Cost).toBe('R');
    expect(ab.params.KW).toBe('Trample & Haste');
    const at = get("Atraxa, Praetors' Voice");
    expect(at.faces[0].triggers[0]).toMatchObject({ kind: 'T', api: 'Phase' });
    expect(at.faces[0].triggers[0].params.Execute).toBe('TrigProliferate');
    expect(at.faces[0].svars.TrigProliferate).toBe('DB$ Proliferate');
    expect(at.faces[0].keywords).toContain('Flying');
  });

  it('mana cost normalisation', () => {
    const find = (re: RegExp) => cards.find((c) => c.faces.some((f) => f.manaCost && re.test(f.manaCost)));
    expect(find(/\{W\/U\}/)).toBeTruthy();
    expect(find(/\{2\/W\}/)).toBeTruthy();
    expect(find(/\{G\/P\}/)).toBeTruthy();
    expect(find(/\{X\}/)?.cmc).toBeDefined();
    const x = get('Fireball');
    expect(x.faces[0].manaCost).toBe('{X}{R}');
    expect(x.cmc).toBe(1);
    expect(get('Reaper King').cmc).toBe(10);
    expect(get('Reaper King').faces[0].manaCost).toBe('{2/W}{2/U}{2/B}{2/R}{2/G}');
  });

  it('planeswalker oracle loyalty brackets are normalised', () => {
    const a = get('Aminatou, the Fateshifter');
    expect(a.faces[0].oracle.startsWith('+1: Draw')).toBe(true);
  });

  it('tokens, precons, brackets', () => {
    const tokens = load<TokenDef[]>('tokens.json');
    const sold = tokens.find((t) => t.id === 'w_1_1_soldier');
    expect(sold).toBeTruthy();
    expect(sold?.face.power).toBe('1');
    expect(sold?.face.colors).toEqual(['W']);
    expect(tokens.length).toBeGreaterThan(800);
    // every token has art, from a set Scryfall knows (The List's tokens are in plst, not tplst)
    expect(tokens.filter((t) => !t.image).map((t) => t.id)).toEqual([]);
    expect(tokens.filter((t) => ['tplst', 'tobc', 'tsld'].includes(t.image!.scryfallSet))).toEqual([]);
    expect(tokens.find((t) => t.id === 'g_3_2_cat_shroud')!.image!.borrowed).toBe(true);
    expect(sold!.image!.borrowed).toBeUndefined();
    const slim = load<{ id: string }[]>('tokens.client.json');
    expect(slim.length).toBe(tokens.length);
    expect(load<unknown[]>('precons.json').length).toBeGreaterThanOrEqual(180);
    const b = load<BracketData>('brackets.json');
    expect(b.gameChangers.length).toBeGreaterThanOrEqual(45);
    expect(b.combos.length).toBeGreaterThan(2000);
    expect(b.combos.every((c) => c.cards.length === 2 && c.cards.every((n) => n === n.trim()))).toBe(true);
    const f = load<{ commander: { banned: string[] }; duelCommander: { bannedAsCommander: string[] } }>('formats.json');
    expect(f.commander.banned).toContain('Mana Crypt');
    expect(f.duelCommander.bannedAsCommander.length).toBeGreaterThan(5);
  });

  it('client cards are slim and consistent', () => {
    const cc = load<ClientCard[]>('cards.client.json');
    expect(cc.length).toBe(cards.length);
    const a = cc.find((c) => c.name === "Atraxa, Praetors' Voice")!;
    expect(a.legendary).toBe(true);
    expect(a.types).toEqual(['creature']);
    expect(a.subtypes).toContain('Angel');
    expect('abilities' in (a.faces[0] as object)).toBe(false);
    expect('support' in a).toBe(false);
  });
});
