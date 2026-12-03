# How many kidneys?

How many kidneys do I need to sell for fuel nowadays? More importantly, am I selling more than folk in the next town over?

The UK's only organ-based fuel price index. Each hexagon is coloured by the average price of the filling stations inside it, measured against the quarter marks of every station price in the UK (motorway services left out):

| Where the area falls | What it costs you |
|---|---|
| Cheapest 25% | No kidneys |
| Next 25% | One kidney |
| Next 25% | Both kidneys |
| Dearest 25% | Both kidneys and your firstborn |

Tap anywhere on the map for a quote: the average price of each fuel within 5 km (widening to 10, then 25 km when fewer than 3 stations are found, which the quote says; the area is drawn on the map as a dashed circle), its kidney count, what a 55-litre tank costs, and the cheapest station nearby.

Lots of stations charge exactly the same price, so the four bands are never exactly 25% each. The page's small print shows the real share. Averages are rounded to 0.1p before ranking, so a quote always lands in the band the legend shows for that price.

## How it works

- `scripts/build-data.mjs` downloads the latest prices and writes `site/data/prices.json`: one row per station, plus national quartiles for each fuel. It has no dependencies and needs Node 20 or later.
- `site/` is a static page using [MapLibre GL JS](https://maplibre.org) (BSD-3) and the [Fredoka](https://github.com/hafontia-zz/Fredoka) font (SIL OFL), both bundled in `site/vendor/`, on an [OpenFreeMap](https://openfreemap.org) basemap. None of them needs an API key.
- `.github/workflows/pages.yml` refreshes the prices and publishes `site/` to GitHub Pages. It runs every Monday, on every push to `main`, and whenever you press **Run workflow** on the Actions tab.

If the price sources are unreachable, the workflow publishes the snapshot already committed in `site/data/prices.json`, and the page's "Prices as of" date shows its age.

## Setting up GitHub Pages (once)

1. In the repository, go to **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Go to **Actions → Refresh prices and publish → Run workflow**.

The site will be at `https://<owner>.github.io/kidneys-for-fuel/`.

## Running locally

```sh
node scripts/build-data.mjs     # optional: refresh the data
cd site && python3 -m http.server 8000
```

Then open http://localhost:8000.

## Data

Prices come from the UK Government's [Fuel Finder](https://www.gov.uk/guidance/access-fuel-price-data) scheme. Since February 2026, every forecourt must report each price change within 30 minutes. The prices are read from the open dataset that [fuelpricetoday.co.uk](https://fuelpricetoday.co.uk/data) builds from that feed. The script tries the site first, for the current month, then its [GitHub mirror](https://github.com/fuelpricetoday/uk-fuel-prices-history), which only holds closed months.

Contains public sector information licensed under the Open Government Licence v3.0.

Only each station's latest price is used. Prices unchanged for over 30 days, and anything outside 100p to 300p a litre, are dropped. Motorway services are left out of both the area averages and the national quarter marks.

The official Fuel Finder API is free too, but needs a GOV.UK One Login and OAuth credentials, so it isn't used here.
