# Better Airline Club (`better-airline-club`)

Tampermonkey/Violentmonkey userscripts that enhance [Airline Club](https://www.airline-club.com/) (open-source game backend/frontend at [patsonluk/airline](https://github.com/patsonluk/airline)).

## Scripts

### `Better Airline Club.user.js`
Main enhancement userscript (`[BETA] BAC with H/T/D/T`). Key features:
- **Enhanced Routes Table (`#linksTable`)**:
  - Adds columns for Aggregated Tier Rank (`#`), Transit Pax (`H-T + D-T` count and `%`), Profit Margin (`Gain`), Profit per Pax (`$/🧍`), Profit per Flight (`$/✈`), Profit per Hour (`$/⏲`), and Profit per Staff (`$/👨‍💼`).
  - Deducts estimated per-route Service Quality (SQ) cost from displayed profit.
  - Color-codes route metrics by tier and highlights top/bottom routes.
- **Link Details & Survey Enhancements (`#linkDetails`)**:
  - Displays **Origin (H/T/D/T)** (Home, Home Transit, Destination, Destination Transit), **Type (B/S/L)** (Budget/Swift/Loyalist), and estimated **New Loyalists (B/S/L)**.
  - Shows **Avg. Load Factor**, **Avg. Profit**, and per-link **SQ Cost**.
  - Adds **Week / Month / Qtr / Year** chart interval switcher (persisted in `localStorage`) and an aircraft model cost preview dropdown (`#viewLinkModelSelect`).
- **Airplane Market Enhancements (`#airplaneCanvas`)**:
  - Adds a 2-row filter bar: Distance, Runway, Min Weekly Capacity, Min Seats/Rotation, Min Circulation, Max Scheduled, Assumed Eco Ticket Price, Fuel Price, Aircraft Size buckets (`Light`/`Regional`/`Medium`/`Large`), Owned Only, and Flight Fuel Total toggle.
  - Adds sortable columns for Scheduled Rotations, Cost per Pax (`$/🧍`), Fuel per Pax (`Fuel/🧍`), Expected Weekly Profit (`$/wk`), Payback Time, Discount `%`, and Global Circulation (`#✈`).
- **Route Planning & Flight Research Cost Preview**:
  - Injects itemized weekly cost estimates (Fuel, Crew, Airport Fees, Depreciation, Service Supplies, Maintenance, Cost/Pax, Cost/Staff) into `#airplaneModelDetails` and the Flight Research panel (`#researchSearchResult`).
  - Shows competitor prices as percentages of the game's standard price on the Flight Research screen.
- **Visual / Performance Tweaks**:
  - Optional solid background replacement (`REMOVE_MOVING_BACKGROUND = true`) and wider main/side panel proportions.

### `instant_negotiations.js`
Standalone userscript that overrides `window.negotiationAnimation` so route negotiation sessions resolve immediately (1 ms interval instead of 750 ms).

## Installation

1. Install [Tampermonkey](https://www.tampermonkey.net/) or [Violentmonkey](https://violentmonkey.github.io/).
2. Open the raw file URL for `Better Airline Club.user.js` (and optionally `instant_negotiations.js`) in your browser to install.

## Configuration

Top-of-file constants in `Better Airline Club.user.js` (lines 15–31) can be customized:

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
| `DEFAULT_FUEL_PRICE` | `60` | Default fuel price input (`$/barrel`) |
| `MAIN_PANEL_WIDTH` / `SIDE_PANEL_WIDTH` | `62%` / `38%` | Split width for links/main panels |

## Technical Documentation

- [docs/GAME_REFERENCE.md](docs/GAME_REFERENCE.md) — Verified game formulas, REST endpoints, JSON shapes, and frontend JS hooks from `patsonluk/airline`.
- [docs/CODE_REVIEW_AND_ROADMAP.md](docs/CODE_REVIEW_AND_ROADMAP.md) — Current script architecture, verified bugs/formula discrepancies against the game source, and prioritized enhancement roadmap.
