# Better Airline Club (`better-airline-club`)

Tampermonkey/Violentmonkey userscripts that enhance [Airline Club](https://www.airline-club.com/) (open-source game backend/frontend at [patsonluk/airline](https://github.com/patsonluk/airline)).

## Scripts

### `Better Airline Club.user.js`
Main enhancement userscript (`[BETA] BAC with H/T/D/T`). Key features:
- **Enhanced Routes Table (`#linksTable`)**:
  - Adds columns for Aggregated Tier Rank (`#`), Transit Pax (`H-T + D-T` count and `%`), Profit Margin (`Gain`), Profit per Pax (`$/🧍`), Profit per Flight (`$/✈`), Profit per Hour (`$/⏲`), and Profit per Staff (`$/👨‍💼`).
  - Renders immediately and progressively hydrates `Transit Pax` with bounded concurrency (`TRANSIT_PAX_CONCURRENCY`) and cycle-scoped caching (shared with Link Details survey), skipping zero-passenger routes.
  - Deducts estimated per-route Service Quality (SQ) cost from displayed profit and persists your last sort column/order in `localStorage`.
  - Color-codes route metrics by tier and highlights top/bottom routes.
- **Link Details & Survey Enhancements (`#linkDetails`)**:
  - Displays **Origin (H/T/D/T)** (Home, Home Transit, Destination, Destination Transit), **Type (B/S/L)** (Budget/Swift/Loyalist), and estimated **New Loyalists (B/S/L)**.
  - Shows **Avg. Load Factor**, **Avg. Profit**, and per-link **SQ Cost**.
  - Adds **Week / Month / Qtr / Year** chart interval switcher (persisted in `localStorage`) and an aircraft model cost preview dropdown (`#viewLinkModelSelect`).
- **Airplane Market Enhancements (`#airplaneCanvas`)**:
  - Adds a 2-row filter bar: Distance, Runway, Min Weekly Capacity, Min Seats/Rotation, Min Circulation, Max Scheduled, Assumed Eco Ticket Price, Fuel Price (auto-seeded from live oil price until edited), Aircraft Size buckets (`Light`/`Regional`/`Medium`/`Large`), Owned Only, Oil-Adjusted Fuel toggle, and a **Reset** button.
  - Persists Airplane Market filters and sort preference in `localStorage` across sessions.
  - Adds sortable columns for Scheduled Rotations, Cost per Pax (`$/🧍`), Fuel per Pax (`Fuel/🧍`), Expected Weekly Profit (`$/wk`), Payback Time, Discount `%`, and Global Circulation (`#✈`, fetched with bounded concurrency via `MODEL_STATS_CONCURRENCY`).
- **Route Planning & Flight Research Cost Preview**:
  - Injects itemized weekly cost estimates (Fuel, Crew, Airport Fees, Depreciation, Service Supplies, Maintenance, Cost/Pax, Cost/Staff) into `#airplaneModelDetails` and the Flight Research panel (`#researchSearchResult`).
  - Shows competitor prices as percentages of the game's standard price on the Flight Research screen.
- **Visual / Performance Tweaks**:
  - Optional solid background replacement (`REMOVE_MOVING_BACKGROUND = true`) and wider main/side panel proportions.

### `smart_pricing.user.js`
Standalone Tampermonkey/Violentmonkey userscript (`BAC Smart Pricing & What-If Simulator`, works standalone or alongside `Better Airline Club.user.js`) that adds an interactive pricing optimizer and what-if profit simulator inside **Plan Link / Edit Link**:
- **Inline `% of Standard Price` & Expected Quality**: Displays live `% of std` beside Economy/Business/First price inputs and fetches exact airport `expectedQuality` (`Y/J/F`).
- **Multi-Signal Optimal Price Estimator**: Combines exact `FlightPreference.scala` perceived-cost equations, rival perceived-cost parity (`otherLinks`), cross-class downgrade & implicit connecting-network elasticity, `link-composition` passenger preference weights, and up to 52 weeks of `link-consumptions` history (multi-week regime averaging with cancelled-seat normalization, stochastic capped-demand volatility `E[min(D, C)]`, empirical failed-hike ceilings, and log-log elasticity calibration).
- **Interactive What-If Cost & Joint Star Simulator**: Live weekly revenue, total cost delta, net profit, satisfaction, loyalist efficiency, exact **Breakeven Load Factor**, joint **`1★–5★` + Optimal Price** comparison pills, and stress-test inputs for **Test Oil `$/bbl`**, **Cost Δ `$/wk`**, and **Cost Δ `$/pax`**.
- **One-Click Actions**: **Apply Best (`★` + Prices)**, Apply Recommended (Safe Probe), Apply Full Optimal, Match Rival Parity, per-class Apply, or Reset Current.

### `instant_negotiations.js`
Standalone userscript that overrides `window.negotiationAnimation` so route negotiation sessions resolve immediately (1 ms interval instead of 750 ms).

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. Open the raw file URL for `Better Airline Club.user.js` (and optionally `smart_pricing.user.js` and `instant_negotiations.js`) in your browser to install.

## Configuration

Top-of-file constants in `Better Airline Club.user.js` (lines 26–45) can be customized:

| Constant | Default | Purpose |
| --- | --- | --- |
| `MIN_PLANES_TO_HIGHLIGHT` | `500` | Gold highlight threshold for `#✈` in circulation |
| `REMOVE_MOVING_BACKGROUND` | `true` | Replaces animated background with `SOLID_BACKGROUND_COLOR` |
| `SOLID_BACKGROUND_COLOR` | `rgb(83, 85, 113)` | Background color when moving background is disabled |
| `DEFAULT_MIN_FLIGHT_RANGE_FILTER` | `0` | Default distance filter (km) in Airplane Market |
| `DEFAULT_RUNWAY_LENGTH_FILTER` | `3600` | Default max runway filter (m) |
| `DEFAULT_MIN_CAPACITY_FILTER` | `0` | Default min weekly capacity filter |
| `DEFAULT_MIN_CAPACITY_PER_ROTATION_FILTER` | `0` | Default min seats per rotation filter |
| `DEFAULT_ASSUMED_ECONOMY_TICKET_PRICE` | `120` | Default assumed Economy ticket price for weekly profit / payback |
| `DEFAULT_MAX_SCHEDULED_FILTER` | `0` | Optional cap on scheduled rotations (`0` = uncapped) |
| `DEFAULT_FUEL_PRICE` | `60` | Fallback fuel price input (`$/barrel`) when airline oil price is unavailable |
| `DEFAULT_MARKET_AIRPORT_SIZE` | `7` | Assumed airport size on both ends for generic Airplane Market fee estimates |
| `TRANSIT_PAX_CONCURRENCY` | `5` | Max simultaneous `related-link-consumption` requests during progressive hydration |
| `MODEL_STATS_CONCURRENCY` | `6` | Max simultaneous airplane model circulation stats requests |
| `MAIN_PANEL_WIDTH` / `SIDE_PANEL_WIDTH` | `62%` / `38%` | Split width for links/main panels |

## Technical Documentation

- [docs/GAME_REFERENCE.md](docs/GAME_REFERENCE.md) — Verified game formulas, REST endpoints, JSON shapes, and frontend JS hooks from `patsonluk/airline`.
- [docs/CODE_REVIEW_AND_ROADMAP.md](docs/CODE_REVIEW_AND_ROADMAP.md) — Current script architecture, verified bugs/formula discrepancies against the game source, and prioritized enhancement roadmap.
