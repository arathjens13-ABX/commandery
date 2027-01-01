// Game sounds in a real game
import { devices, expect, test, type Page } from './base';
import { attacked, bodies, open, send } from './attack';
import { decision, mockArt, startPracticeGame, untilMyMain, watchErrors } from './helpers';

interface Ears { names: string[]; played: { loud: number; running: boolean }[] }
const listen = (page: Page, settings: object = {}) => page.addInitScript((saved) => {
  if (!localStorage.getItem('commandery.settings.v1')) localStorage.setItem('commandery.settings.v1', JSON.stringify({ look: 2, ...saved }));
  const ears: Ears = { names: [], played: [] };
  (window as unknown as { ears: Ears }).ears = ears;
  window.addEventListener('commandery:sound', (e) => ears.names.push((e as CustomEvent<{ name: string }>).detail.name));
  const start = AudioBufferSourceNode.prototype.start;
  AudioBufferSourceNode.prototype.start = function (this: AudioBufferSourceNode, ...a: [number?]) {
    ears.played.push({ loud: this.buffer!.getChannelData(0).reduce((m, v) => Math.max(m, Math.abs(v)), 0), running: this.context.state === 'running' });
    return start.apply(this, a);
  };
}, settings);
const ears = (page: Page) => page.evaluate(() => (window as unknown as { ears: Ears }).ears);
const names = async (page: Page) => [...new Set((await ears(page)).names)];
test.describe.configure({ mode: 'parallel' });
const wide = { viewport: { width: 1440, height: 900 } };

for (const style of ['mix', 'cards', 'lane', 'film', 'live', 'arcade', 'comic', 'art', 'field', 'none']) {
  for (const defend of [false, true]) test(`${style}: a fight is heard ${defend ? 'defending' : 'attacking'} @chromium`, async ({ browser, baseURL }) => {
    const { attacker, blocker, ask } = await attacked(baseURL!);
    const { page, errors } = await open(browser, baseURL!, defend ? blocker : attacker, wide, (p) => listen(p, { animations: style !== 'none', actionStyle: style === 'none' ? 'mix' : style }));
    await expect(page.locator('.nx-now')).toContainText(/attacks? .*with Beast/);
    await page.locator('.nx-now').click();
    await page.waitForTimeout(1200);
    const bears = bodies(blocker.view()!, blocker.view()!.you!);
    if (defend) {
      for (const [i, b] of bears.entries()) {
        if (i) await page.locator('.pick-list button').nth(i).click();
        else await page.locator(`.nx-seat-me .tile[data-id="${b}"]`).click();
        await page.locator(`.nx-boards .tile[data-id="${ask.attackers[0]}"]`).click();
      }
      await page.getByRole('button', { name: /^Confirm/ }).locator('visible=true').click();
    } else await send(blocker, { type: 'respond', decisionId: ask.id, response: { kind: 'blockers', blocks: bears.map((b) => ({ blocker: b, attacker: ask.attackers[0]! })) } });
    await expect.poll(() => names(page), { timeout: 20_000 }).toEqual(expect.arrayContaining(['block', 'die', expect.stringMatching(/^hit/)]));
    const { played } = await ears(page);
    expect(played.length).toBeGreaterThan(2);
    expect(played.every((p) => p.running && p.loud > 0.01 && p.loud < 0.9)).toBe(true);
    expect(errors).toEqual([]);
    attacker.close(); blocker.close();
    await page.close();
  });
}

for (const phone of [false, true]) test(`cards, mana and turns are heard, and the button turns it all off${phone ? ' on a phone @chromium' : ''}`, async ({ browser, baseURL }) => {
  const page = await browser.newPage({ ...(phone ? devices['Pixel 7'] : wide), baseURL: baseURL! });
  const errs = watchErrors(page);
  await mockArt(page);
  await listen(page);
  if (!phone) {
    await startPracticeGame(page, 'Easy');
    await untilMyMain(page);
    // CR 103.8a
    for (let i = 0; i < 2 && !(await names(page)).includes('draw'); i++) {
      await page.waitForTimeout(1500);
      await decision(page).getByRole('button', { name: /^Pass priority/ }).click();
      await untilMyMain(page);
    }
    await expect.poll(async () => (await names(page)).length, { timeout: 30_000 }).toBeGreaterThan(1);
    expect(await names(page)).toContain('draw');
  } else {
    await startPracticeGame(page, 'Easy');
    await expect.poll(async () => (await ears(page)).names.length, { timeout: 60_000 }).toBeGreaterThan(0);
  }
  await expect.poll(async () => (await ears(page)).played.length).toBeGreaterThan(0);
  const off = page.getByRole('button', { name: 'Turn game sounds off' });
  await expect(off).toBeInViewport({ ratio: 1 });
  await off.click();
  const on = page.getByRole('button', { name: 'Turn game sounds on' });
  await expect(on).toBeVisible();
  const before = (await ears(page)).names.length;
  await page.waitForTimeout(3000);
  expect((await ears(page)).names.length).toBe(before);
  await page.reload();
  await expect(on).toBeVisible();
  await on.click();
  await page.getByRole('button', { name: 'Menu' }).click();
  await page.getByRole('combobox', { name: 'Game sounds' }).selectOption('arcade');
  await expect.poll(async () => (await ears(page)).played.length, { timeout: 10_000 }).toBeGreaterThan(0);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('commandery.settings.v1')!) as object)).toMatchObject({ soundOn: true, soundSet: 'arcade', volume: 60 });
  await page.getByLabel('Sound volume').fill('0');
  await expect(on).toBeVisible();
  expect(errs).toEqual([]);
  await page.close();
});

test('Settings: pick a set, hear it, set the volume, and it stays after a reload', async ({ page }) => {
  const errs = watchErrors(page);
  await listen(page);
  await page.goto('/settings');
  await expect(page.getByRole('combobox', { name: 'Game sounds' })).toHaveValue('table');
  await page.getByRole('heading', { name: 'Settings' }).click();
  for (const set of ['spell', 'arcade', 'table']) {
    const n = (await ears(page)).played.length;
    await page.getByRole('combobox', { name: 'Game sounds' }).selectOption(set);
    await expect.poll(async () => (await ears(page)).played.length, { timeout: 10_000 }).toBeGreaterThan(n);
    await page.waitForTimeout(1200);
  }
  await page.getByLabel('Sound volume').fill('25');
  await page.getByRole('combobox', { name: 'Game sounds' }).selectOption('off');
  await expect(page.getByLabel('Sound volume')).toBeDisabled();
  await page.getByLabel(/Play a chime/).check();
  await expect(page.getByLabel('Sound volume')).toBeEnabled();
  await page.reload();
  await expect(page.getByRole('combobox', { name: 'Game sounds' })).toHaveValue('off');
  await expect(page.getByLabel('Sound volume')).toHaveValue('25');
  expect(errs).toEqual([]);
});

for (const [what, break_] of [
  ['a browser without sound', () => { for (const k of ['AudioContext', 'webkitAudioContext']) Object.defineProperty(window, k, { value: undefined }); }],
  ['a browser that blocks workers', () => { const W = window.Worker; window.Worker = class { constructor(u: string | URL, o?: WorkerOptions) { if (/search/.test(String(u))) return new W(u, o); throw new Error('blocked'); } } as unknown as typeof Worker; }],
] as const) test(`${what} still plays the game`, async ({ page }) => {
  const errs = watchErrors(page);
  await mockArt(page);
  await listen(page);
  await page.addInitScript(break_);
  await startPracticeGame(page, 'Easy');
  await expect(decision(page)).toBeVisible();
  if (/workers/.test(what)) await expect.poll(async () => (await ears(page)).played.length, { timeout: 60_000 }).toBeGreaterThan(0);
  else await page.waitForTimeout(2000);
  expect(errs).toEqual([]);
});
