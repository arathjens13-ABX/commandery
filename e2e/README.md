# Browser checks (Playwright, Python)

Requires the server running on :8080 (`npm start`) and Python Playwright with Chrome.

- `python3 e2e/page_shots.py` — screenshots of the main pages + console errors.
- `python3 e2e/play_vs_bots.py` — imports a precon, opens a 4-seat table with 3 bots, plays through the UI
  (keep, lands, spells, auto-pay, targets, attacks), then concedes. Screenshots go to `e2e/out/`.

`play_vs_bots.py [width height steps tag]` also takes a viewport (`1440 900`, `1920 1080`, `390 844` for the phone layout), saves a screenshot of the first decision of each kind (`<tag>-kind-*.png`) and prints how many steps your own battlefield was visible ("SEAT VISIBLE").

## Playwright browser tests (run in CI)

`e2e/tests/*.spec.ts` drive the real server, engine and built client in Chromium. They run in CI beside the unit tests. New specs import `test` from `./base`, which starts the server.

```bash
npm run build                                   # the tests use the built server and client
npx playwright install chromium                 # once
npm run e2e                                     # four spec files at a time, each with its own server (ports from 8099) and an in-memory database
E2E_WORKERS=1 npm run e2e                       # one at a time, to look into a timing problem
```

`tests/live.spec.ts` also checks the live site after every deploy: `LIVE_URL=https://<host> npm run check:live` runs only that file, against that site (`live.config.ts`).

On failure, CI uploads a `playwright-report` artifact with screenshots and traces (`npx playwright show-trace <trace.zip>`).
