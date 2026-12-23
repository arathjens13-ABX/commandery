# Card reports

A player presses **Report** at the table (or R with the pointer on a card, right-click / long-press on a card, the Menu, the card inspector, the "This game has ended" page, the replay viewer), optionally adds a note, and the server files a report with the whole game attached.

## What a report holds

The card, the note, what was on the reporter's screen, the seed, every deck, every recorded input, what undo took back, the reporter's view of the table, and why the game crashed if it did. Together these replay the game exactly. Player names and chat are left out; the note is stored as typed.

Because a report reveals every hand and library, nothing in it is ever sent back to a player. Reports live in the `card_reports` table of the server's database: the newest 2000, for 90 days. One player can file 60 an hour, one address 120.

## Reading them

`GET /api/reports?after=<number>` answers only to requests signed with the private half of `REPORTS_PUBLIC_KEY` (Ed25519; `deploy/fly/fly.toml` sets it). Without that variable the address does not exist. The private key is never in this repository.

```bash
npm run reports -w @commandery/server -- pull --url https://<site> --key <private.pem> --dir <folder>   # only new ones
npm run reports -w @commandery/server -- list --dir <folder>
npm run reports -w @commandery/server -- show <folder>/report-00001.json          # replay to what the reporter saw
npm run reports -w @commandery/server -- show <folder>/report-00001.json --end    # replay to the last input
```

Behind an HTTPS proxy, put `NODE_USE_ENV_PROXY=1` in front of `pull`. `show` needs the generated card data (`npm run setup`). It says whether the replay still equals the saved table. Once the engine has changed it may not: check out the commit it prints (`BUILD_SHA`, set by the deploy workflow) to replay it on the code it came from.

To use your own key: `openssl genpkey -algorithm ed25519 -out reader-key.pem`, then set `REPORTS_PUBLIC_KEY` to the output of `openssl pkey -in reader-key.pem -pubout -outform DER | base64 -w0`.
