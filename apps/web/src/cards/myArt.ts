import { create } from 'zustand';
import { artFileOf, readArtMap, type ArtCode } from '@commandery/shared';
import { loadJSON, onOtherTab, saveJSON } from '../lib/storage';

const KEY = 'commandery.myArt.v1';

type Picks = Record<string, ArtCode>;
/** 16 groups, each saved to the account on its own; an emptied group stays */
export type MyArt = Record<string, Picks>;

const GROUP_RE = /^[0-9a-f]$/;
const groupOf = (cardId: string) => artFileOf(cardId)[0]!;

const load = (): MyArt => {
  const v = loadJSON<unknown>(KEY, {});
  return v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => GROUP_RE.test(k)).map(([k, p]) => [k, readArtMap(p)])) : {};
};

export const useMyArt = create<{ by: MyArt }>(() => ({ by: load() }));
onOtherTab(KEY, () => useMyArt.setState({ by: load() }));

export function putMyArt(by: MyArt): void {
  saveJSON(KEY, by);
  useMyArt.setState({ by });
}

export const myArtOf = (by: MyArt, cardId: string | undefined): ArtCode | undefined => (cardId ? by[groupOf(cardId)]?.[cardId] : undefined);

export function setMyArt(cardId: string, code: ArtCode | null): void {
  const { by } = useMyArt.getState();
  const g = groupOf(cardId);
  const { [cardId]: _old, ...rest } = by[g] ?? {};
  putMyArt({ ...by, [g]: code ? { ...rest, [cardId]: code } : rest });
}

export const clearMyArt = (): void => putMyArt(Object.fromEntries(Object.keys(useMyArt.getState().by).map((g) => [g, {}])));

export const allMyArt = (by: MyArt): [cardId: string, code: ArtCode][] => Object.values(by).flatMap((p) => Object.entries(p));
