// Assigning trample (and other divided) damage: starts at the least each blocker needs, always adds up, on the dev fixtures
// (their answers are logged there).
import { devices, expect, test, type Page } from '@playwright/test';
import type { Decision, DecisionResponse, GameView } from '@commandery/shared';
import { mockArt, watchErrors } from './helpers';

function amounts(page: Page): number[][] {
  const out: number[][] = [];
  page.on('console', (m) => {
    const t = m.text();
    if (!t.startsWith('[fixture input]')) return;
    const x = JSON.parse(t.slice('[fixture input]'.length)) as { response?: { amounts?: { amount: number }[] }; amounts?: { amount: number }[] };
    out.push((x.response ?? x).amounts!.map((y) => y.amount));
  });
  return out;
}
const panel = (page: Page) => page.locator('.decision-distribute');
const boxes = (page: Page) => panel(page).locator('.dist-num').evaluateAll((els) => els.map((e) => Number((e as HTMLInputElement).value)));
const row = (page: Page, i: number) => panel(page).getByTestId('dist-row').nth(i);

test('one blocker: lethal by default, Enter sends it', async ({ page }) => {
  await mockArt(page);
  const errors = watchErrors(page);
  const sent = amounts(page);
  await page.goto('/dev/fixtures?f=distribute&trample=1');
  // a 2/3 with 1 damage already on it needs 2
  await expect(panel(page)).toContainText('Assign 9 trample damage from Colossal Dreadmaw');
  expect(await boxes(page)).toEqual([2, 7]);
  await expect(row(page, 0)).toContainText('Lethal');
  await expect(row(page, 1)).toContainText(/Life \d+ → \d+/);
  // already the least it needs, so it can't go lower and the player can't get more
  await expect(row(page, 0).getByRole('button', { name: /^One less/ })).toBeDisabled();
  await expect(row(page, 1).getByRole('button', { name: /^One more/ })).toBeDisabled();
  await page.keyboard.press('Enter');
  await expect.poll(() => sent).toEqual([[2, 7]]);
  expect(errors).toEqual([]);
});

test('several blockers: buttons, typing, Max and Reset keep the total', async ({ page }) => {
  await mockArt(page);
  const sent = amounts(page);
  await page.goto('/dev/fixtures?f=distribute&trample=2');
  expect(await boxes(page)).toEqual([2, 4, 3]);
  await expect(row(page, 1)).toContainText('Lethal (indestructible)');
  await row(page, 0).getByRole('button', { name: /^One more/ }).click();
  expect(await boxes(page)).toEqual([3, 4, 2]);
  await row(page, 2).getByRole('button', { name: /^One less/ }).click();
  expect(await boxes(page)).toEqual([4, 4, 1]);
  await row(page, 0).getByRole('button', { name: /^As much/ }).click();
  expect(await boxes(page)).toEqual([9, 0, 0]);
  await expect(row(page, 1)).toContainText('4 short of lethal');
  await row(page, 2).getByRole('button', { name: /^As much/ }).click();
  expect(await boxes(page)).toEqual([2, 4, 3]);
  // typing: Enter only applies the number, a second Enter confirms
  await row(page, 1).locator('.dist-num').fill('6');
  await page.keyboard.press('Enter');
  expect(await boxes(page)).toEqual([2, 6, 1]);
  expect(sent).toEqual([]);
  await panel(page).getByRole('button', { name: 'Reset' }).click();
  expect(await boxes(page)).toEqual([2, 4, 3]);
  // typing and going straight to Confirm counts what was typed
  await row(page, 0).locator('.dist-num').fill('5');
  await panel(page).getByRole('button', { name: 'Confirm' }).click();
  await expect.poll(() => sent).toEqual([[5, 4, 0]]);
});

test('attacking a planeswalker, too little damage, no trample, and divided damage', async ({ page }) => {
  await mockArt(page);
  await page.goto('/dev/fixtures?f=distribute&trample=1&walker=1&total=5');
  expect(await boxes(page)).toEqual([2, 3]);
  await expect(row(page, 1)).toContainText('Loyalty 4 → 1');
  await page.goto('/dev/fixtures?f=distribute&trample=2&total=5');
  expect(await boxes(page)).toEqual([2, 3, 0]);
  await expect(panel(page)).toContainText('Not enough to get past the blockers');
  await page.goto('/dev/fixtures?f=distribute&trample=2&total=7&plain=1');
  expect(await boxes(page)).toEqual([3, 4]);
  await page.goto('/dev/fixtures?f=distribute');
  expect(await boxes(page)).toEqual([3, 0]);
  await row(page, 1).getByRole('button', { name: /^One more/ }).click();
  expect(await boxes(page)).toEqual([2, 1]);
});

test.describe('phone', () => {
  const { viewport, userAgent, hasTouch, isMobile } = devices['Pixel 7'];
  test.use({ viewport, userAgent, hasTouch, isMobile });
  test('rows fit and are easy to tap', async ({ page }) => {
    await mockArt(page);
    const sent = amounts(page);
    await page.goto('/dev/fixtures?f=distribute&trample=2');
    const plus = row(page, 0).getByRole('button', { name: /^One more/ });
    const box = (await plus.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(40);
    for (const b of await panel(page).locator('.dist-row button').all()) {
      const r = (await b.boundingBox())!;
      expect(r.x + r.width).toBeLessThanOrEqual(viewport.width);
    }
    await plus.tap();
    await panel(page).getByRole('button', { name: 'Confirm' }).tap();
    await expect.poll(() => sent).toEqual([[3, 4, 2]]);
  });
});

/** A player without a browser, for the parts of a real game this test isn't about. */
async function seat(origin: string) {
  const ws = new WebSocket(`${origin.replace(/^http/, 'ws')}/ws`);
  let rid = 0;
  let view: GameView | null = null;
  const replies = new Map<number, (m: never) => void>();
  ws.onmessage = (e) => {
    const m = JSON.parse(String(e.data));
    if (m.t === 'gameView') view = m.view;
    replies.get(m.rid)?.(m as never);
  };
  await new Promise((r) => (ws.onopen = r));
  const req = <T,>(m: object) => new Promise<T>((r) => { replies.set(++rid, r as never); ws.send(JSON.stringify({ ...m, rid })); });
  const { token } = await req<{ token: string }>({ t: 'hello' });
  return { req, token, view: () => view, close: () => ws.close() };
}

const creature = (v: GameView, pid: string, name: string) => Object.values(v.objects).find((o) => o.controller === pid && o.zone === 'battlefield' && o.name?.startsWith(name))?.id;

/** The first player attacks with a 4/4 trampler, the second blocks with a 2/2; stops when the damage has to be assigned. */
async function blockedTrampler(origin: string) {
  const seats = [await seat(origin), await seat(origin)];
  const deck = { name: 'Forests', format: 'commander', commanders: ['Kenrith, the Returned King'], cards: [{ name: 'Forest', count: 99 }] };
  const { table } = await seats[0]!.req<{ table: { id: string } }>({ t: 'createTable', format: 'commander', maxPlayers: 2, bracket: null, rated: false, deck });
  await seats[1]!.req({ t: 'joinTable', tableId: table.id, deck });
  for (const s of seats) await s.req({ t: 'ready', tableId: table.id, ready: true });
  await seats[0]!.req({ t: 'startTable', tableId: table.id });
  const ready = new Set<number>();
  await expect.poll(async () => {
    for (const [i, s] of seats.entries()) {
      const v = s.view();
      const p = v?.pending;
      if (!v || !p?.mine) continue;
      const d: Decision = p.decision;
      if (d.kind === 'distribute') return true;
      const send = (input: object) => s.req({ t: 'game', gameId: v.gameId, version: v.version, input });
      if (d.kind === 'priority' && !ready.has(i)) {
        ready.add(i);
        await send({ type: 'manual', op: { op: 'createToken', tokenScript: i ? 'g_2_2_bear' : 'g_4_4_beast_trample', count: 1 } });
        continue;
      }
      const beast = creature(v, v.you!, 'Beast');
      const bear = creature(v, v.you!, 'Bear');
      const foe = v.players.find((x) => x.id !== v.you)!.id;
      let response: DecisionResponse;
      if (d.kind === 'priority') response = { kind: 'action', actionId: d.actions.find((x) => x.type === 'pass')!.id };
      else if (d.kind === 'mulligan') response = { kind: 'mulligan', keep: true };
      else if (d.kind === 'declareAttackers') response = { kind: 'attackers', attacks: ready.size === 2 && d.attackers.some((x) => x.id === beast) ? [{ attacker: beast!, target: { kind: 'player', id: foe } }] : [] };
      else if (d.kind === 'declareBlockers') response = { kind: 'blockers', blocks: bear ? [{ blocker: bear, attacker: d.attackers[0]! }] : [] };
      else if (d.kind === 'chooseCards') response = { kind: 'cards', cards: d.from.slice(0, d.min) };
      else throw new Error(`unexpected ${d.kind}: ${d.prompt}`);
      await send({ type: 'respond', decisionId: d.id, response });
    }
    return false;
  }, { timeout: 30_000, intervals: [20] }).toBe(true);
  return seats;
}

for (const phone of [false, true]) {
  test(`real game on a ${phone ? 'phone' : 'computer'}: the damage lands as shown`, async ({ browser, baseURL }) => {
    const [attacker, blocker] = await blockedTrampler(baseURL!);
    const page = await browser.newPage(phone ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 } : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    const errors = watchErrors(page);
    await mockArt(page);
    await page.addInitScript((t) => localStorage.setItem('commandery.token', t), attacker!.token);
    await page.goto(`${baseURL}/game/${attacker!.view()!.gameId}`);
    await expect(panel(page)).toContainText(/Assign 4 trample damage from Beast/);
    expect(await boxes(page)).toEqual([2, 2]);
    const foe = blocker!.view()!.you!;
    const life = () => blocker!.view()!.players.find((x) => x.id === foe)!.life;
    const before = life();
    await expect(row(page, 1)).toContainText(`Life ${before} → ${before - 2}`);
    await expect(panel(page).getByRole('button', { name: 'Confirm' })).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `e2e/test-results/trample-live-${phone ? 'phone' : 'computer'}.png` });
    await row(page, 0).getByRole('button', { name: /^One more/ }).click();
    expect(await boxes(page)).toEqual([3, 1]);
    await row(page, 1).getByRole('button', { name: /^As much/ }).click();
    await panel(page).getByRole('button', { name: 'Confirm' }).click();
    await expect(panel(page)).toHaveCount(0);
    await expect.poll(life).toBe(before - 2);
    expect(creature(blocker!.view()!, foe, 'Bear')).toBeUndefined();
    expect(errors).toEqual([]);
    attacker!.close();
    blocker!.close();
    await page.close();
  });
}
