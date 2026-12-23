// Bot difficulty: the choice has to reach the server from every place a bot can be added, and be remembered.
// Each place is checked twice: normally, and with the card art service blocked (a work VPN, an ad blocker).
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { decision, mockArt, watchErrors } from './helpers';

interface Sent { t: string; level?: string; botId?: string }
/** Everything the page sends to the server. */
function sent(page: Page): Sent[] {
  const out: Sent[] = [];
  page.on('websocket', (ws) => ws.on('framesent', (f) => { try { out.push(JSON.parse(String(f.payload)) as Sent); } catch { /* not ours */ } }));
  return out;
}
const added = (msgs: Sent[]) => msgs.filter((m) => m.t === 'addBot').map((m) => m.level);
const pick = (page: Page, name: 'Easy' | 'Normal' | 'Hard', group: string | RegExp = 'Bot difficulty') => page.getByRole('group', { name: group }).getByRole('button', { name }).click();
const inGame = async (page: Page) => { await page.waitForURL(/\/game\//); await expect(decision(page)).toContainText(/Keep this hand/, { timeout: 30_000 }); };

const blockArt = (page: Page) => page.route(/scryfall\.(com|io)/, (r) => r.abort());
/** A blocked request is itself logged as a console error by the browser; anything else is ours. */
const ours = (errs: string[]) => errs.filter((e) => !/^console: .*(Failed to load resource|Cross-Origin Request Blocked|access control checks|scryfall)/i.test(e));

for (const [name, art] of [['art loads', mockArt], ['art blocked', blockArt]] as const) test.describe(name, () => {
  test('lobby practice: the picker sets every bot, shows on the button and survives a reload', async ({ page }) => {
    const errs = watchErrors(page), msgs = sent(page);
    await art(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Practice options' }).click();
    await expect(page.getByRole('group', { name: 'Bot difficulty' }).getByRole('button', { name: 'Normal' })).toHaveAttribute('aria-pressed', 'true');
    await pick(page, 'Hard');
    await expect(page.getByRole('button', { name: 'Play vs 3 hard bots' })).toBeVisible();
    await page.reload();
    await page.getByRole('button', { name: 'Play vs 3 hard bots' }).click();
    await inGame(page);
    expect(added(msgs)).toEqual(['hard', 'hard', 'hard']);
    expect(ours(errs)).toEqual([]);
  });

  test('queue: "Play bots instead" uses the level picked while waiting', async ({ page }) => {
    const errs = watchErrors(page), msgs = sent(page);
    await art(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Find a pod' }).click();
    await page.getByRole('button', { name: 'Join the queue' }).click();
    await pick(page, 'Easy', 'Bots difficulty');
    await page.getByRole('button', { name: 'Play bots instead' }).click();
    await inGame(page);
    expect(added(msgs)).toEqual(['easy', 'easy', 'easy']);
    expect(ours(errs)).toEqual([]);
  });

  test('Decks page: the play dialog has the picker too', async ({ page }) => {
    const errs = watchErrors(page), msgs = sent(page);
    await art(page);
    const precon = (JSON.parse(readFileSync(new URL('../../data/generated/precons.json', import.meta.url), 'utf8')) as { id: string; commanders: string[]; cards: unknown[] }[]).find((p) => p.id === 'scd-token-triumph')!;
    await page.addInitScript((deck) => {
      localStorage.setItem('commandery.decks.v1', JSON.stringify([deck]));
      localStorage.setItem('commandery.currentDeck', JSON.stringify(deck.id));
    }, { id: 'd1', name: 'My tokens', format: 'commander', commanders: precon.commanders, cards: precon.cards, updatedAt: Date.now() });
    await page.goto('/decks');
    await page.getByRole('button', { name: 'Play this deck' }).click();
    await pick(page, 'Hard');
    await page.getByRole('button', { name: /^Play vs 3 hard bots/ }).click();
    await inGame(page);
    expect(added(msgs)).toEqual(['hard', 'hard', 'hard']);
    expect(ours(errs)).toEqual([]);
  });

  test('table room: seat, add and fill use the chosen level, and a seated bot can be changed', async ({ page }) => {
    const errs = watchErrors(page), msgs = sent(page);
    await art(page);
    await page.goto('/');
    await page.getByRole('button', { name: 'Host a table' }).first().click();
    await page.getByRole('button', { name: 'Open the table' }).click();
    await pick(page, 'Easy', 'New bots difficulty');
    await page.getByRole('button', { name: 'Seat a bot' }).first().click();
    await expect(page.getByLabel('Bot 1 difficulty')).toHaveValue('easy');
    await pick(page, 'Hard', 'New bots difficulty');
    await page.getByRole('button', { name: 'Add bot', exact: true }).click();
    await expect(page.getByLabel('Bot 2 difficulty')).toHaveValue('hard');
    await expect(page.getByLabel('Bot 1 difficulty')).toHaveValue('easy'); // only new bots follow the picker
    await pick(page, 'Normal', 'New bots difficulty');
    await page.getByRole('button', { name: 'Fill with bots' }).click();
    await expect(page.getByLabel('Bot 3 difficulty')).toHaveValue('normal');
    expect(added(msgs)).toEqual(['easy', 'hard', 'normal']);
    await page.getByLabel('Bot 1 difficulty').selectOption('hard');
    await expect.poll(() => msgs.filter((m) => m.t === 'setBotLevel').map((m) => m.level)).toEqual(['hard']);
    await expect(page.getByLabel('Bot 1 difficulty')).toHaveValue('hard');
    await page.getByRole('button', { name: 'Start the game' }).click();
    await inGame(page);
    expect(ours(errs)).toEqual([]);
  });
});
