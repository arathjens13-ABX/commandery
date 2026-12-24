# Nightly test games

Bots play random Commander games and everything that breaks goes on one de-duplicated list. Nothing is sent anywhere and no
GitHub Actions minutes are used: it runs wherever you start it.

    npm run nightly -- --minutes 9 --dir <folder>        # play, then update <folder>/fix-list.md
    npm run nightly -- --dir <folder> --repro N12        # play entry N12's saved game again (add --trace for every step)

Options: `--workers N` (default: all cores), `--hang 60` (seconds without progress before a game counts as frozen).

**Games.** Decks favour the cards played least so far (counts are kept from run to run), one seat in four is a precon, most seats are
played by hard bots (the rest normal or easy), and in half
of the games the bots also try random legal plays. Games are deterministic: the saved spec replays the same game on the same code.

**What is checked.** Crashes, freezes, endless turns, refused answers; table rules (cards in two places, vanished cards, creatures
with 0 toughness, illegal target types); undo and replay; cards marked fully automated that still ask for manual handling; and
whether simple sentences ("Draw two cards.", "Destroy target creature.") really happen. Another card on the table can change one
result, so a mismatch is only listed when it happens in at least 2 games and in most games with that card.
"Possibly does nothing" is a hint, not a verdict.

**Entries.** One per root cause, listing the cards. A new problem is retried at once: the same game again, then three games built
around the card. When the code changes, open entries are re-tested and close themselves; they reopen if the problem returns.
Entries that were hard to trigger
move to "Probably fixed" and close after 5 nights without a sighting. Put `N12 reason` in `ignore.txt` to hide a non-bug.

Files: `run.ts` (workers, scheduling), `play.ts` (one game), `checks.ts` (what counts as wrong), `decks.ts`, `store.ts` (the list).
