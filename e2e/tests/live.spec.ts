// Is the site up and can somebody play? Runs against the live site after every deploy (live.config.ts), and here with the other
// browser tests against a server of its own, so a change to the site that would break the check shows up before it is merged.
//
// Real players may be on the live site. So: a guest named "SiteCheck" and no account, one practice table that nobody can join,
// no chat, no queue. Two bots rather than one: with bots left to play on, leaving ends the game without a result, and it stays
// out of the bot statistics.
import { expect, test, type Page } from './base';
import { confirmDialog, decision, mockArt, watchErrors } from './helpers';
import { health, started } from './live';

const live = !!process.env.LIVE_URL;

/** Card pictures come from Scryfall: worth a remark when they are missing, but not a broken deploy. */
const ours = (errs: string[]) => errs.filter((e) => !/scryfall/i.test(e));

test('the new version is running, with the real engine and cards', async ({ appServer }) => {
  let h = await health(appServer, 60_000);
  if (process.env.EXPECT_COMMIT) expect(h.commit || 'an unknown version', 'The site still runs another version than the one just deployed').toBe(process.env.EXPECT_COMMIT);
  expect(h.engine, 'The server runs without the real rules engine').toBe('real');
  expect(h.cardFixture, 'The server runs without the full card list').toBe(false);
  // games that were running are rebuilt first; the practice game below should not get in their way
  await expect.poll(async () => (h = await health(appServer)).restoring, { message: 'Saved games are still not back', timeout: 180_000, intervals: [3000] }).toBe(0);
});

test('every page opens', async ({ page }) => {
  await guest(page);
  const errs = watchErrors(page);
  for (const [path, title] of [['/decks', 'Deck builder'], ['/cards', 'Cards'], ['/formats', 'Formats and brackets'], ['/ladder', /ladder$/], ['/tiers', 'Meta and tiers'], ['/replays', 'Replays'], ['/settings', 'Settings']] as const) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: title }), `${path} does not open`).toBeAttached();
    if (path === '/cards') await expect(page.locator('html'), 'The card list does not load').toHaveAttribute('data-cards', 'ready');
  }
  expect(ours(errs), 'Pages report errors').toEqual([]);
});

test('a visitor can start a game, play and leave', async ({ page }) => {
  await guest(page);
  const errs = watchErrors(page);
  await page.goto('/');
  const options = page.getByRole('button', { name: 'Practice options' });
  await expect(options, 'The lobby does not open').toBeVisible();
  await options.click();
  await page.getByRole('group', { name: 'Opponents' }).getByRole('button', { name: '2' }).click();
  await page.getByRole('group', { name: 'Bot difficulty' }).getByRole('button', { name: 'Easy' }).click();
  const play = page.getByRole('button', { name: 'Play vs 2 easy bots' });
  await expect(play, 'The lobby opens but cannot connect to the server').toBeEnabled();
  await play.click();
  await page.waitForURL(/\/game\//);
  try {
    await expect(decision(page), 'The game does not deal a hand').toContainText(/Keep this hand/, { timeout: 60_000 });
    await expect(page.locator('.hand-card').first(), 'The hand is empty').toBeVisible();
    await decision(page).getByRole('button', { name: /^Keep hand/ }).click();
    // the game goes on: my turn, or a bot's
    await expect(decision(page), 'The game does not go on after keeping the hand').not.toContainText(/Keep this hand/);
    await expect(page.locator('.wt-turn-who'), 'The game does not start after keeping the hand').toContainText(/turn/i);
    if (live) await cardPictures(page);
  } catch (e) {
    await leave(page).catch(() => {}); // what went wrong first is what counts; the server ends a game nobody is in after two minutes
    throw e;
  }
  await leave(page);
  await expect(options, 'Leaving the game does not lead back to the lobby').toBeVisible();
  expect(ours(errs), 'The page reports errors').toEqual([]);
});

test('the server has not restarted in the meantime', async ({ appServer }) => {
  test.skip(!live, 'only for a site that was already running');
  const latest = Number(process.env.LIVE_STARTED_AT);
  expect(latest, 'The site did not answer when the check began').toBeGreaterThan(0);
  expect(started(await health(appServer)).from, 'The server stopped and started again during the check: it is crashing').toBeLessThanOrEqual(latest);
});

async function leave(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Concede' }).first().click();
  await confirmDialog(page);
  await page.getByRole('button', { name: 'Leave table' }).first().click();
}

/** A visitor the other players can tell apart. */
async function guest(page: Page): Promise<void> {
  if (!live) await mockArt(page);
  await page.addInitScript(() => { if (!localStorage.getItem('commandery.guestName')) localStorage.setItem('commandery.guestName', 'SiteCheck'); });
}

async function cardPictures(page: Page): Promise<void> {
  const loaded = () => page.locator('.hand-card img').evaluateAll((els) => els.filter((e) => (e as HTMLImageElement).naturalWidth > 0).length);
  await expect.poll(loaded, { timeout: 20_000 }).toBeGreaterThan(0).catch(() => {
    console.log(`${process.env.CI ? '::warning::' : ''}No card picture loaded within 20 seconds. The game works; Scryfall may be slow, down or refusing this machine.`);
  });
}
