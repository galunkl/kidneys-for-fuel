# How many kidneys?

**[Try it: galunkl.github.io/kidneys-for-fuel](https://galunkl.github.io/kidneys-for-fuel/)**

How many kidneys do I need to sell for fuel nowadays? More importantly, am I selling more than folk in the next town over?

The UK's only organ-based fuel price index. Each hexagon is coloured by the average price of the filling stations inside it, measured against the quarter marks of every station price in the UK (motorway services left out):

| Where the area falls | What it costs you |
|---|---|
| Cheapest 25% | No kidneys |
| Next 25% | One kidney |
| Next 25% | Both kidneys |
| Dearest 25% | Both kidneys and your firstborn |

On a first visit, a welcome screen explains the joke (it can feel like you have to sell a kidney to buy fuel nowadays, or your firstborn), shows the four bands and today's typical UK prices, and makes clear nobody should actually sell an organ. It shows once per browser; "The small print" has the full details.

The ⛶ button beside the zoom buttons takes the map back out to the whole UK.

Tap anywhere on the map for a quote: the average price of each fuel within 5 km (widening to 10, then 25 km when fewer than 3 stations are found, which the quote says; the area is drawn on the map as a dashed circle), its kidney count, what a 55-litre tank costs, and the cheapest station nearby.

Each quote also has a **Why so pricey?** (or **Why so cheap?**) section. It sets facts about the area against UK-wide patterns worked out from the same week's prices:

- **Supermarkets:** how many forecourts in the area are supermarkets, and what they charge against the rest. Supermarket forecourts can also be shown on the map.
- **Competition:** how many stations are within 5 km, and what stations with that many rivals typically charge.
- **Brands:** the cheapest and dearest brand in the area.
- **Northern Ireland:** a separate fuel market, usually much cheaper than Great Britain.
- **Rural Fuel Duty Relief:** islands and remote areas where retailers claim back 5p a litre. Stations are matched to the scheme by postcode district (see `scripts/build-data.mjs`), which is close to HMRC's areas but not exact.

These describe what goes with higher or lower prices, not what caused any one price. Distance from a refinery was checked too, but in Great Britain it explains almost none of the variation, so it isn't shown.

Lots of stations charge exactly the same price, so the four bands are never exactly 25% each. The page's small print shows the real share. Averages are rounded to 0.1p before ranking, so a quote always lands in the band the legend shows for that price.

## How it works

- `scripts/build-data.mjs` downloads the latest prices and writes `site/data/prices.json`: one row per station, plus national quartiles for each fuel. It has no dependencies and needs Node 20 or later.
- `site/` is a static page using [MapLibre GL JS](https://maplibre.org) (BSD-3) and the [Fredoka](https://github.com/hafontia-zz/Fredoka) font (SIL OFL), both bundled in `site/vendor/`, on an [OpenFreeMap](https://openfreemap.org) basemap. None of them needs an API key.
- `scripts/build-summary.mjs` writes today's typical UK prices (the medians) into the welcome screen in `site/index.html`, along with structured data (JSON-LD) describing the site and its dataset. Search engines can then read the prices without running the map.
- `.github/workflows/pages.yml` refreshes the prices, runs `build-summary.mjs`, and publishes `site/` to GitHub Pages. It tries every 4 hours and rebuilds about once a day (skipping a slot if a build succeeded in the last 20 hours), and also on every push to `main`, and whenever you press **Run workflow** on the Actions tab.

If the price sources are unreachable, the workflow publishes the snapshot already committed in `site/data/prices.json`, and the page's "Prices as of" date shows its age. The run is then marked as failed, as it is when the prices it got are more than 2 days old, so GitHub emails you (see **Settings → Notifications → Actions** on GitHub).

## Editions

This is the **for Fuel** edition. The "for Fuel" sticker beside the title is kept separate from the "How many kidneys?" name, so a sister site ("for a Home", "for a Train ride") only has to change [`edition.json`](edition.json):

| Field | What it sets |
|---|---|
| `tag` | The sticker beside the title. The app's name is built from it ("How many kidneys? For Fuel"). |
| `searchTitle` | Optional. The browser tab title, and the title in search results and link previews. Say what the page is in the words people search for ("UK petrol & diesel price map"). Left out, the app's name is used. |
| `colour` | The sticker's colour. |
| `tagline` | The line under the title. |
| `description` | What search engines and link previews show under the title. Use the words people search for (petrol, diesel, cheapest). |
| `url` | Where the site lives, for link previews. |

Then run this and commit what it changes:

```sh
node scripts/build-edition.mjs
```

It writes the edition into `site/index.html` (title, description, link-preview tags, sticker and tagline, and then runs `scripts/build-summary.mjs` for the structured data), so the page needs no script to show them, and into `site/manifest.webmanifest`, which names the installed app. It also renders `site/share.png`, the 1200×630 picture that WhatsApp, Slack, iMessage and the like show when someone shares the link. That part needs [Playwright](https://playwright.dev); `--no-image` updates only the page. The picture's address carries a version, so apps that cache link previews pick up a new one when the edition changes.

The welcome screen, the small print and the quotes are still about fuel, so a sister site rewrites those as well.

## Home Screen icons

The site can be added to an iPhone or iPad Home Screen, or installed on Android, like an app. The icons are the kidney from `site/favicon.svg`:

| File | Used by |
|---|---|
| `site/apple-touch-icon.png` (180×180) | iPhone and iPad (iOS ignores SVG icons) |
| `site/icon-192.png`, `site/icon-512.png` | Android and Chrome, through `site/manifest.webmanifest` |

After changing `favicon.svg`, run this (it needs Playwright) and commit the new pictures:

```sh
node scripts/build-icon.mjs
```

The manifest gives the app its name, so `scripts/build-edition.mjs` writes it from `edition.json` along with the page.

## Setting up GitHub Pages (once)

1. In the repository, go to **Settings → Pages**.
2. Under **Build and deployment → Source**, choose **GitHub Actions**.
3. Go to **Actions → Refresh prices and publish → Run workflow**.

The site will be at `https://<owner>.github.io/kidneys-for-fuel/` (this one is at [galunkl.github.io/kidneys-for-fuel](https://galunkl.github.io/kidneys-for-fuel/)).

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
