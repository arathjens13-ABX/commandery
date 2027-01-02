// Bot speed and step by step
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from './base';
import { decision, mockArt, startPracticeGame, watchErrors } from './helpers';

const shots = process.env.STEP_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) { await page.waitForTimeout(700); await page.screenshot({ path: `${shots}/${name}.png` }); } };
const speed = (page: Page) => page.getByRole('group', { name: 'Bot speed' });
const step = (page: Page) => page.getByRole('region', { name: 'Step by step' });
const next = (page: Page) => page.locator('.decision-step:not(.step-going)').getByRole('button', { name: 'Next' });
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem('commandery.settings.v1') ?? '{}').botPace as string);
const stepOn = (page: Page) => page.addInitScript(() => { if (!localStorage.getItem('commandery.settings.v1')) localStorage.setItem('commandery.settings.v1', JSON.stringify({ botPace: 'step' })); });
function sent(page: Page) {
  const out: { t: string; botPace?: string; pace?: string; go?: string; id?: number; input?: { type: string } }[] = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => { try { out.push(JSON.parse(String(f.payload))); } catch {} }));
  return out;
}
/** Passes until the bots wait */
async function untilStep(page: Page) {
  for (let i = 0; i < 200; i++) {
    if (await next(page).isVisible()) return;
    const d = decision(page);
    const b = d.getByRole('button', { name: /^(Pass priority|Yes, pass|No attackers|No blocks|Auto pay|Done|OK|Confirm)/ });
    const pick = page.locator('.modal-backdrop .btn-primary:enabled').first();
    if (await pick.isVisible()) await pick.click({ timeout: 1500 }).catch(() => {});
    else if (await b.count()) await b.first().click({ timeout: 1500 }).catch(() => {});
    else if (await page.locator('.tile.hl-legal').count()) {
      await page.locator('.tile.hl-legal').first().click({ timeout: 1500 }).catch(() => {});
      await d.locator('.btn-primary').first().click({ timeout: 1500 }).catch(() => {});
    }
    await page.waitForTimeout(250);
  }
  throw new Error('the bots never waited');
}

test('every place that starts a bot game has the speed, and it is one setting', async ({ page }) => {
  const errs = watchErrors(page), msgs = sent(page);
  await mockArt(page);
  const precon = (JSON.parse(readFileSync(new URL('../../data/generated/precons.json', import.meta.url), 'utf8')) as { id: string; commanders: string[]; cards: unknown[] }[]).find((p) => p.id === 'scd-token-triumph')!;
  await page.addInitScript((deck) => {
    localStorage.setItem('commandery.decks.v1', JSON.stringify([deck]));
    localStorage.setItem('commandery.currentDeck', JSON.stringify(deck.id));
  }, { id: 'd1', name: 'My tokens', format: 'commander', commanders: precon.commanders, cards: precon.cards, updatedAt: Date.now() });
  const on = (name: string) => expect(speed(page).getByRole('button', { name, exact: true })).toHaveAttribute('aria-pressed', 'true');
  const pick = (name: string) => speed(page).getByRole('button', { name, exact: true }).click();

  await page.goto('/');
  await page.getByRole('button', { name: 'Practice options' }).click();
  await on('Normal');
  await pick('Step by step');
  await shot(page, 'practice');
  await page.reload();
  await expect.poll(() => msgs.filter((m) => m.t === 'hello').at(-1)?.botPace).toBe('step');
  expect(msgs.filter((m) => m.t === 'botPace').map((m) => m.pace)).toEqual(['step']);

  await page.getByRole('button', { name: 'Random battle' }).click();
  await on('Step by step');
  await pick('Fast');
  await shot(page, 'random');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: 'Find a pod' }).click();
  await page.getByRole('button', { name: 'Join the queue' }).click();
  await on('Fast');
  await pick('Relaxed');
  await shot(page, 'queue');
  await page.getByRole('button', { name: 'Leave queue' }).click();

  await page.getByRole('button', { name: 'Host a table' }).first().click();
  await page.getByRole('button', { name: 'Open the table' }).click();
  await on('Relaxed');
  await shot(page, 'room');
  await page.getByRole('button', { name: 'Leave table' }).click();

  await page.goto('/decks');
  await page.getByRole('button', { name: 'Play this deck' }).click();
  await on('Relaxed');
  await shot(page, 'deck');

  await page.goto('/settings');
  await on('Relaxed');
  await pick('Step by step');
  await speed(page).scrollIntoViewIfNeeded();
  await shot(page, 'settings');
  expect(await saved(page)).toBe('step');
  expect(errs).toEqual([]);
});

for (const [size, viewport] of Object.entries({ computer: { width: 1440, height: 900 }, laptop: { width: 1280, height: 720 }, phone: { width: 390, height: 844 }, sideways: { width: 844, height: 390 } })) {
  test(`step by step: Next, Space, play out turn and turning it off (${size})`, async ({ page }) => {
    const errs = watchErrors(page), msgs = sent(page);
    await page.setViewportSize(viewport);
    await mockArt(page);
    await stepOn(page);
    await startPracticeGame(page);
    await untilStep(page);
    await shot(page, `${size}-1`);
    await expect(step(page).locator('.step-line').first()).not.toHaveText('');
    await expect(next(page)).toBeInViewport({ ratio: 1 });
    const steps = () => msgs.filter((m) => m.t === 'botStep');
    const says = step(page).locator('.step-says');
    const text = await says.innerText();
    await page.waitForTimeout(700);
    expect(await says.innerText()).toBe(text);
    await next(page).click();
    await expect.poll(() => steps().length).toBe(1);

    await untilStep(page);
    await shot(page, `${size}-2`);
    const answers = () => msgs.filter((m) => m.t === 'game' && m.input?.type === 'respond').length;
    const before = answers();
    await page.waitForTimeout(400);
    await page.evaluate(async () => {
      const space = () => document.body.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space', bubbles: true, cancelable: true }));
      space();
      await new Promise((r) => setTimeout(r, 200));
      space();
    });
    await expect.poll(() => steps().length).toBe(2);
    expect(answers()).toBe(before);
    expect(steps().map((m) => m.go)).toEqual(['next', 'next']);

    const rest = step(page).getByRole('button', { name: 'Play out turn' });
    for (let i = 0; i < 20 && !(await untilStep(page), await rest.isVisible()); i++) await next(page).click();
    await expect(rest).toBeInViewport({ ratio: 1 });
    await shot(page, `${size}-2b`);
    await step(page).getByRole('button', { name: 'Play out turn' }).click();
    await expect.poll(() => steps().at(-1)?.go).toBe('turn');
    await untilStep(page);
    await shot(page, `${size}-3`);

    await page.reload();
    await expect(next(page)).toBeVisible();
    await page.getByRole('button', { name: 'Menu', exact: true }).click();
    await expect(speed(page).getByRole('button', { name: 'Step by step' })).toHaveAttribute('aria-pressed', 'true');
    await speed(page).scrollIntoViewIfNeeded();
    await shot(page, `${size}-menu`);
    await page.keyboard.press('Escape');
    await step(page).getByRole('button', { name: 'Turn off step by step' }).click();
    await expect(step(page)).toHaveCount(0);
    expect(await saved(page)).toBe('normal');
    expect(errs).toEqual([]);
  });
}
