# Service pulse dashboard

A small, dependency free Node dashboard for the supplied 30 day service usage snapshot.

## Run it

Requires Node.js 18 or newer. From this directory:

```sh
npm start
```

Then open [http://localhost:3000](http://localhost:3000). To use another port, set `PORT` before starting the server.

## Public live demo

The `main` branch includes a GitHub Pages workflow that publishes the dashboard files in `public/`. For the static site, the browser falls back to the included normalized `public/usage.json` and applies filters locally; the Node API remains available when running with `npm start`. In repository Settings → Pages, set the source to **GitHub Actions**. GitHub Pages then publishes the next successful workflow run at `https://deepeshdevloper.github.io/Your-take-home/`.

## What it shows

- Request volume, weighted error rate, mean daily p95 latency, and infrastructure spend for the selected period.
- A daily request chart, service breakdown, service filter, date range, and search by service or region.
- A latency notice when a service's recent seven day mean is at least 15% and 20 ms higher than the prior seven day mean (at least four valid readings in each period).

The service breakdown marks a row Watch when its error rate is at least 1.5% or its mean daily p95 is at least 500 ms. These are simple review thresholds, not an SLO.

## Data handling notes

The JSON contains 241 rows over 30 dates. Trimming and lowercasing service names exposes two duplicate `payments-api` service/date rows: an exact repeated row on October 12 and a differently cased row on October 19. The loader keeps one row per service/date (preferring the canonical lowercase service spelling), avoiding double counting; the table calls out both exclusions. This leaves one missing service/day record in the source grid, also shown under the table. The source has two missing p95 values; those remain missing and are left out of latency averages. One cost is negative, so that entry is excluded from spend totals and called out under the table. Requests and errors are summed, and error rate is weighted by request volume.

No records are discarded for missing latency or invalid cost. No synthetic values are filled in.

## API

`GET /api/dashboard?service=all&from=2026-10-01&to=2026-10-30&search=ap-south` returns the filtered records, daily series, summary, service options, and latency notices. `GET /api/health` reports whether the API loaded the file.

## Checks

Run the data handling checks with:

```sh
npm test
```

## One thing I would change

With a production source, I would confirm ownership and meaning of the negative spend and the unusually high `Payments-API` traffic record on October 19 before deciding how those values should affect operational alerts. The dashboard preserves both records instead of silently rewriting them.
