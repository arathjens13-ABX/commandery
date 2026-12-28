// The action styles in a real game: each plays the block and the damage in its own way, leaves nothing behind on the table,
// lets the player go on at once, and can be changed in the middle of a game.
import { devices, expect, test, type Page } from './base';
import { attacked, bodies, open, send } from './attack';

/** What each style puts on the table while creatures fight. A 4/4 against two bears is a big fight (two blockers). */
const SHOWS: Record<string, string> = {
  mix: '.ax-card .ax-label', cards: '.ax-card .ax-label', lane: '.ax-lane .ax-tile-dead', film: '.ax-set-film .film-sub', live: '.ax-set-live .live-badge-replay',
  arcade: '.ax-set-arcade .arc-red', comic: '.ax-set-comic .com-rip', art: '.ax-set-living .liv-gone', field: '.ax-set-field .fld-card',
};
const setStyle = (page: Page, style: string) => page.addInitScript((s) => localStorage.setItem('commandery.settings.v1', JSON.stringify({ animations: s !== 'none', actionStyle: s === 'none' ? 'mix' : s, look: 2 })), style);
/** Nothing of the show is left: no cards, no stage, no tile still hidden. */
const clean = (page: Page) =>
  expect.poll(() => page.evaluate(() => ({
    left: [...document.querySelectorAll('.ax-layer > :not(style)')].map((e) => e.className),
    strip: document.querySelectorAll('.ax-lane').length,
    hidden: [...document.querySelectorAll<HTMLElement>('.nx-boards .tile, .seats .tile')].filter((e) => getComputedStyle(e).opacity === '0').length,
  })), { timeout: 20_000 }).toEqual({ left: [], strip: 0, hidden: 0 });

const cases = Object.keys(SHOWS).flatMap((s): [string, boolean][] => [[s, false], [s, true]]);
for (const [style, phone] of cases) {
  test(`${style} plays a fight and clears the table${phone ? ' on a phone' : ''}`, async ({ browser, baseURL }) => {
    const { attacker, blocker, ask } = await attacked(baseURL!);
    const { page, errors } = await open(browser, baseURL!, attacker, phone ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } }, (p) => setStyle(p, style));
    await expect(page.locator(phone ? '.nx-bar' : '.nx-now')).toContainText(/You attack .+ with Beast/);
    const foe = blocker.view()!.you!;
    const seen = page.waitForSelector(SHOWS[style]!, { state: 'attached' });
    // a big hit shakes the table, but never the layer the show is drawn on
    await page.evaluate(() => {
      const w = window as unknown as { drift: number };
      w.drift = 0;
      const look = () => {
        const layer = document.querySelector('.ax-layer');
        // My mix moves the layer itself, to come closer
        if (layer && getComputedStyle(layer).transform === 'none') w.drift = Math.max(w.drift, Math.abs(layer.getBoundingClientRect().top));
        requestAnimationFrame(look);
      };
      look();
    });
    await send(blocker, { type: 'respond', decisionId: ask.id, response: { kind: 'blockers', blocks: bodies(blocker.view()!, foe).map((b) => ({ blocker: b, attacker: ask.attackers[0]! })) } });
    await seen;
    await clean(page);
    expect(await page.evaluate(() => (window as unknown as { drift: number }).drift)).toBeLessThan(1);
    expect(errors).toEqual([]);
    attacker.close(); blocker.close();
    await page.close();
  });
}

for (const [style, phone] of [['mix', false], ['mix', true], ['cards', false], ['cards', true], ['lane', false], ['lane', true], ['none', false]] as [string, boolean][]) {
  test(`${style} shows an attack nobody blocks and the life total drops${phone ? ' on a phone' : ''}`, async ({ browser, baseURL }) => {
    const { attacker, blocker, ask } = await attacked(baseURL!);
    const { page, errors } = await open(browser, baseURL!, attacker, phone ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } }, (p) => setStyle(p, style));
    await expect(page.locator(phone ? '.nx-bar' : '.nx-now')).toContainText(/You attack .+ with Beast/);
    const foe = blocker.view()!.you!;
    const life = page.locator(`[data-player="${foe}"]`).locator('.wt-life, .life, .opp-life').locator('visible=true').first();
    await expect(life).toContainText('40');
    // Middle lane sends a bolt down the lane, and No animations tells it in words
    const seen = style === 'none' ? null : page.waitForSelector(style === 'lane' ? '.ax-bolt' : '.ax-card', { state: 'attached' });
    await send(blocker, { type: 'respond', decisionId: ask.id, response: { kind: 'blockers', blocks: [] } });
    await seen;
    await expect(life).toContainText('36', { timeout: 5000 });
    await clean(page);
    expect(errors).toEqual([]);
    attacker.close(); blocker.close();
    await page.close();
  });
}

for (const phone of [false, true]) {
  test(`Middle lane shows every creature of a large block${phone ? ' on a phone' : ''}`, async ({ browser, baseURL }) => {
    const { attacker, blocker, ask } = await attacked(baseURL!, 9);
    const { page, errors } = await open(browser, baseURL!, attacker, phone ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } }, (p) => setStyle(p, 'lane'));
    await expect(page.locator(phone ? '.nx-bar' : '.nx-now')).toContainText(/You attack .+ with Beast/);
    const crowd = page.waitForFunction(() => document.querySelectorAll('.ax-crowd .ax-tile').length);
    await send(blocker, { type: 'respond', decisionId: ask.id, response: { kind: 'blockers', blocks: bodies(blocker.view()!, blocker.view()!.you!).map((b) => ({ blocker: b, attacker: ask.attackers[0]! })) } });
    expect(await (await crowd).jsonValue()).toBe(9);
    const fallen = page.waitForFunction(() => document.querySelectorAll('.ax-crowd .ax-tile-dead').length, undefined, { timeout: 15_000 });
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    expect(await (await fallen).jsonValue()).toBe(2);
    await clean(page);
    expect(errors).toEqual([]);
    attacker.close(); blocker.close();
    await page.close();
  });
}

for (const phone of [false, true]) {
  test(`every creature of a large block comes to the fight${phone ? ' on a phone' : ''}`, async ({ browser, baseURL }) => {
    const { attacker, blocker, ask } = await attacked(baseURL!, 9);
    const { page, errors } = await open(browser, baseURL!, attacker, phone ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } }, (p) => setStyle(p, 'mix'));
    await expect(page.locator(phone ? '.nx-bar' : '.nx-now')).toContainText(/You attack .+ with Beast/);
    const label = page.waitForFunction(() => [...document.querySelectorAll('.ax-label')].some((e) => e.textContent === 'Blocked ×9') && document.querySelectorAll('.ax-card.ax-blue').length);
    await send(blocker, { type: 'respond', decisionId: ask.id, response: { kind: 'blockers', blocks: bodies(blocker.view()!, blocker.view()!.you!).map((b) => ({ blocker: b, attacker: ask.attackers[0]! })) } });
    expect(await (await label).jsonValue()).toBe(9);
    // 4 damage among nine Bears is the attacker's to divide, and the show leaves the question free to answer
    const confirm = page.getByRole('button', { name: 'Confirm', exact: true });
    await expect(confirm).toBeVisible();
    // on a phone the cards make way for it by themselves
    if (phone) await expect(page.locator('.ax-card')).toHaveCount(0, { timeout: 1400 });
    await confirm.click();
    await expect(page.locator(phone ? '.nx-bar' : '.nx-now')).toContainText(phone ? 'second main phase' : /Bear ×2.* died/);
    await clean(page);
    expect(errors).toEqual([]);
    attacker.close(); blocker.close();
    await page.close();
  });
}

/** The styles with a stage of their own for more than one fight, and what they show there. */
const STAGES = [
  { style: 'film', name: 'Film camera', life: '.film-life', crowd: '.film-line .film-shot', most: [9, 6], pane: '.film-pane', dead: '.film-burn' },
  { style: 'live', name: 'Match broadcast', life: '.live-board b', crowd: '.live-world .live-card', most: [10, 9], pane: '.live-ground', dead: '.live-red' },
  { style: 'arcade', name: 'Arcade fighter', life: '.arc-boss b', crowd: '.arc-arena .arc-fighter', most: [10, 9], pane: '.arc-cab', dead: '.arc-ko' },
  { style: 'comic', name: 'Comic book', life: '.com-life b', crowd: '.com-mob .com-face', most: [9, 9], pane: '.com-mob', dead: '.com-rip' },
  { style: 'art', name: 'Living art', life: '.liv-life b', crowd: '.liv-cut', most: [9, 6], pane: '.liv-pane', dead: '.liv-gone' },
] as const;
for (const [look, phone] of STAGES.flatMap((l) => [[l, false], [l, true]] as const)) {
  const size = phone ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } };
  const where = phone ? ' on a phone' : '';
  test(`${look.name} shows a hit nobody blocks when it matters${where}`, async ({ browser, baseURL }) => {
    const { attacker, blocker, ask } = await attacked(baseURL!, 2, 1, 9);
    const foe = blocker.view()!.you!;
    const { page, errors } = await open(browser, baseURL!, attacker, size, (p) => setStyle(p, look.style));
    const life = page.locator(`[data-player="${foe}"]`).locator('.wt-life, .life, .opp-life').locator('visible=true').first();
    await expect(life).toContainText('9');
    const total = page.waitForFunction((q) => document.querySelector(q)?.textContent === '5', `.ax-set ${look.life}`);
    await send(blocker, { type: 'respond', decisionId: ask.id, response: { kind: 'blockers', blocks: [] } });
    await total;
    await expect(life).toContainText('5');
    await clean(page);
    expect(errors).toEqual([]);
    attacker.close(); blocker.close();
    await page.close();
  });

  test(`${look.name} shows a crowd in one shot and makes way for the damage question${where}`, async ({ browser, baseURL }) => {
    const { attacker, blocker, ask } = await attacked(baseURL!, 9);
    const { page, errors } = await open(browser, baseURL!, attacker, size, (p) => setStyle(p, look.style));
    await expect(page.locator(phone ? '.nx-bar' : '.nx-now')).toContainText(/You attack .+ with Beast/);
    const crowd = page.waitForFunction(([q, n]) => { const c = document.querySelectorAll(q).length; return c >= n && c; }, [`.ax-set ${look.crowd}`, look.most[phone ? 1 : 0]] as const);
    await send(blocker, { type: 'respond', decisionId: ask.id, response: { kind: 'blockers', blocks: bodies(blocker.view()!, blocker.view()!.you!).map((b) => ({ blocker: b, attacker: ask.attackers[0]! })) } });
    expect(await (await crowd).jsonValue()).toBe(look.most[phone ? 1 : 0]);
    await page.getByRole('button', { name: 'Confirm', exact: true }).click();
    await page.waitForSelector(look.dead, { state: 'attached' });
    await clean(page);
    expect(errors).toEqual([]);
    attacker.close(); blocker.close();
    await page.close();
  });

  test(`${look.name} splits the screen for several fights${where}`, async ({ browser, baseURL }) => {
    const { attacker, blocker, ask } = await attacked(baseURL!, 3, 2);
    const { page, errors } = await open(browser, baseURL!, attacker, size, (p) => setStyle(p, look.style));
    await expect(page.locator(phone ? '.nx-bar' : '.nx-now')).toContainText(/You attack/);
    const panes = page.waitForFunction((q) => { const n = document.querySelectorAll(q).length; return n > 1 && n; }, `.ax-set ${look.pane}`);
    const burnt = page.waitForSelector(look.style === 'comic' ? look.dead : `${look.pane} ${look.dead}`, { state: 'attached' });
    // two Bears on the first Beast, one on the second
    await send(blocker, { type: 'respond', decisionId: ask.id, response: { kind: 'blockers', blocks: bodies(blocker.view()!, blocker.view()!.you!).map((b, i) => ({ blocker: b, attacker: ask.attackers[i ? i - 1 : 0]! })) } });
    expect(await (await panes).jsonValue()).toBe(2);
    await burnt;
    await clean(page);
    expect(errors).toEqual([]);
    attacker.close(); blocker.close();
    await page.close();
  });
}

const HIT_ON_YOU: Record<string, string> = { lane: '.ax-bolt', film: '.film-life', live: '.live-board b', arcade: '.arc-boss b', comic: '.com-life b', art: '.liv-life b' };
for (const [style, phone] of cases) {
  const size = phone ? devices['Pixel 7'] : { viewport: { width: 1440, height: 900 } };
  test(`${style} works for the player who blocks${phone ? ' on a phone' : ''}`, async ({ browser, baseURL }) => {
    const { attacker, blocker, ask } = await attacked(baseURL!);
    const you = blocker.view()!.you!;
    const { page, errors } = await open(browser, baseURL!, blocker, size, (p) => setStyle(p, style));
    if (phone) await page.getByText('More ▴').click();
    const list = page.locator('.decision-blockers');
    for (const [i, bear] of bodies(blocker.view()!, you).entries()) {
      if (i || phone) await list.locator('.pick-list button').nth(i).click();
      else await page.locator(`.nx-seat-me .tile[data-id="${bear}"]`).click();
      if (phone) await list.locator('.atk-reads .atk-read').first().click();
      else await page.locator(`.nx-boards .tile[data-id="${ask.attackers[0]}"]`).click();
    }
    const seen = page.waitForSelector(SHOWS[style]!, { state: 'attached' });
    await page.getByRole('button', { name: /^Confirm/ }).locator('visible=true').click();
    await seen;
    await clean(page);
    await expect.poll(() => bodies(attacker.view()!, you).length).toBe(0);
    expect(errors).toEqual([]);
    attacker.close(); blocker.close();
    await page.close();
  });

  test(`${style} shows a hit on you${phone ? ' on a phone' : ''}`, async ({ browser, baseURL }) => {
    const { attacker, blocker } = await attacked(baseURL!, 2, 1, 9);
    const you = blocker.view()!.you!;
    const { page, errors } = await open(browser, baseURL!, blocker, size, (p) => setStyle(p, style));
    const life = page.locator(`[data-player="${you}"]`).locator('.wt-life, .life, .opp-life').locator('visible=true').first();
    await expect(life).toContainText('9');
    await page.evaluate(() => {
      const w = window as unknown as { said: string[] };
      w.said = [];
      new MutationObserver(() => { for (const e of document.querySelectorAll('.ax-layer, .ax-lane')) w.said.push((e as HTMLElement).innerText); }).observe(document.body, { childList: true, subtree: true, characterData: true });
    });
    const seen = page.waitForSelector(HIT_ON_YOU[style] ?? '.ax-card', { state: 'attached' });
    await page.getByRole('button', { name: /^(Confirm|No block)/ }).locator('visible=true').first().click();
    await seen;
    await expect(life).toContainText('5', { timeout: 15_000 });
    await clean(page);
    const said = await page.evaluate(() => (window as unknown as { said: string[] }).said.join('\n'));
    expect(said).not.toMatch(/You (takes|goes|is)\b|\b(and|at|Attacking) You\b/);
    expect(errors).toEqual([]);
    attacker.close(); blocker.close();
    await page.close();
  });
}

test('No animations explains with lines and words only', async ({ browser, baseURL }) => {
  const { attacker, blocker, ask } = await attacked(baseURL!);
  const { page, errors } = await open(browser, baseURL!, attacker, { viewport: { width: 1440, height: 900 } }, (p) => setStyle(p, 'none'));
  await expect(page.locator('.nx-now')).toContainText('Beast');
  // count everything a show would put on the table, from before the blocks until after the damage
  await page.evaluate(() => {
    const w = window as unknown as { shown: number };
    w.shown = 0;
    new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => {
      if (n instanceof HTMLElement && n.matches('.ax-layer > :not(style), .ax-lane')) w.shown++;
    }))).observe(document.body, { childList: true, subtree: true });
  });
  const line = page.waitForSelector('.cl-block', { state: 'attached' });
  await send(blocker, { type: 'respond', decisionId: ask.id, response: { kind: 'blockers', blocks: bodies(blocker.view()!, blocker.view()!.you!).map((b) => ({ blocker: b, attacker: ask.attackers[0]! })) } });
  await line;
  await expect(page.locator('.nx-now')).toContainText(/Bear ×2.* died/);
  expect(await page.evaluate(() => (window as unknown as { shown: number }).shown)).toBe(0);
  expect(errors).toEqual([]);
  attacker.close(); blocker.close();
  await page.close();
});

test('a tap ends a show at once', async ({ browser, baseURL }) => {
  const { attacker, blocker, ask } = await attacked(baseURL!);
  const { page, errors } = await open(browser, baseURL!, attacker, { viewport: { width: 1440, height: 900 } }, (p) => setStyle(p, 'comic'));
  await expect(page.locator('.nx-now')).toContainText('Beast');
  const up = page.waitForSelector('.ax-set-comic', { state: 'attached' });
  await send(blocker, { type: 'respond', decisionId: ask.id, response: { kind: 'blockers', blocks: bodies(blocker.view()!, blocker.view()!.you!).map((b) => ({ blocker: b, attacker: ask.attackers[0]! })) } });
  await up;
  await page.mouse.click(700, 200);
  await expect(page.locator('.ax-set')).toHaveCount(0, { timeout: 1500 });
  await clean(page);
  expect(errors).toEqual([]);
  attacker.close(); blocker.close();
  await page.close();
});

test('the style is picked in the settings and in the menu of a game', async ({ page, browser, baseURL }) => {
  await page.goto('/settings');
  const pick = page.getByLabel('Action style');
  await expect(pick).toHaveValue('mix');
  await expect(pick.locator('option')).toHaveCount(10);
  await pick.selectOption('none');
  await expect(page.getByText('Nothing moves.')).toBeVisible();
  await page.reload();
  await expect(pick).toHaveValue('none');

  const { attacker, blocker } = await attacked(baseURL!);
  const game = await open(browser, baseURL!, attacker, { viewport: { width: 1440, height: 900 } });
  await expect(game.page.locator('.ax-layer')).toHaveAttribute('data-style', 'mix');
  await game.page.getByRole('button', { name: 'Menu', exact: true }).click();
  await game.page.getByLabel('Action style').selectOption('film');
  await expect(game.page.locator('.ax-layer')).toHaveAttribute('data-style', 'film');
  // off and on again in the same game: the table has to survive both
  for (const [choice, moving] of [['none', false], ['mix', true]] as const) {
    await game.page.getByLabel('Action style').selectOption(choice);
    await expect(game.page.locator('.table-root.wt-motion')).toHaveCount(moving ? 1 : 0);
    await expect(game.page.locator('.table-root')).toHaveCount(1);
  }
  expect(game.errors).toEqual([]);
  attacker.close(); blocker.close();
  await game.page.close();
});
