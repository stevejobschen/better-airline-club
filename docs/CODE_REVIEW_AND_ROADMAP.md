# Code Review & Enhancement Roadmap

Review of `Better Airline Club.user.js` (v2.2.1, 2,972 lines) and `instant_negotiations.js` (v1.0.0, 136 lines) verified directly against [`patsonluk/airline`](https://github.com/patsonluk/airline).

---

## 1. Current Architecture Overview

`Better Airline Club.user.js` is a single-file userscript that boots in two phases:
1. **Immediate execution** (top-level code): overrides `unsafeWindow.loadLink`, `editLink`, `cancelPlanLink`, `updateTime`, `onMessage`, `updateAirplaneModelTable`, `updatePlanLinkInfo`, `updateTotalValues`, `updateModelInfo`, `researchFlight`, `researchUpdateModelInfo`, `linkUpdateModelInfo`; mutates `#airplaneModelSortHeader`, `#airplaneModelTable`, `#airplaneCanvas`, `#airplaneModelDetails`; attaches a `MutationObserver` on `#planLinkServiceLevel`.
2. **Delayed `launch()`** (`$(document).ready(() => setTimeout(launch, 1000))`): overrides `plotUnitEnum`, `loadAirplaneModelStats`, `updateCustomLinkTableHeader`, `loadLinksTable`, `updateLinksTable`, `refreshLinkDetails`, `refreshLinkCharts`, `plotLinkCharts`, `plotLinkConsumption`; injects `#researchFlightModelSelect` and `#viewLinkModelSelect`.

### Monkey-Patch Map

| Userscript Override | Original Game File | Behavior |
| --- | --- | --- |
| `loadLinksTable`, `updateLinksTable` | `airline.js:1794-1875` | Full replacement (17 columns, SQ-adjusted profit, transit pax, tier colors) |
| `refreshLinkDetails` + `loadLink` | `airline.js:656-825` | Full replacement (parallel AJAX, H/T/D/T, B/S/L, avg LF/profit, SQ cost, model selector) |
| `editLink`, `cancelPlanLink` | `airline.js:851, 1763` | Wrapped to toggle `#viewLinkModelSelect` |
| `updatePlanLinkInfo`, `updateTotalValues` | `airline.js:951, 1546` | Wrapped to refresh cost preview panel |
| `updateModelInfo` | `airplane.js:531` | Wrapped to inject weekly cost breakdown |
| `updateAirplaneModelTable`, `loadAirplaneModelStats` | `airplane.js:105, 655` | Full replacement (filters, CPP, fuel/pax, weekly profit, payback, circulation cache) |
| `researchFlight` | `search.js:792` | Full replacement (competitor `%` of standard price, model selector & cost preview) |
| `plotLinkCharts`, `plotLinkConsumption`, `plotLinkProfit`, `refreshLinkCharts` | `airline.js:827-849`, `plot-fusioncharts.js:339-418` | Full replacement (adds Week & Year units) |
| `updateTime`, `onMessage` | `main.js:477`, `websocket.js:46` | Full replacement (legacy pre-wall-clock implementation) |
| `negotiationAnimation` (`instant_negotiations.js`) | `airline.js:3045` | Full replacement (`750ms`/`500ms` reduced to `1ms`) |

---

## 2. Verified Bugs & Formula Discrepancies

Every issue below was verified line-by-line against `patsonluk/airline`.

### High-Impact Calculation Bugs

1. **Inflight service cost always defaults to 1-star in Flight Research & Link Details (`Better Airline Club.user.js:2906-2907, 2957, 2962`)**
   - `researchUpdateModelInfo` passes `40` and `linkUpdateModelInfo` passes `routeInfo.rawQuality` (`0..100`) as `serviceLevel` into `_genericUpdateModelInfo`.
   - `_genericUpdateModelInfo` switches on `case 2..5` (1–5 stars) without dividing by `20` (unlike `LinkSimulation.scala:413`: `val star = link.rawQuality / 20`). As a result, `serviceLevelCost` **always falls back to `1`**, severely underestimating inflight supplies cost on 2–5 star routes.

2. **Landing fee uses `Math.min(3, size)` instead of `Math.max(3, size)` (`Better Airline Club.user.js:2571, 2922`)**
   - `Airport.scala:411-420`: `perSeat = if (size <= 3) 3 else size` (`Math.max(3, size)`).
   - BAC computes `(Math.min(3, airportTo.size) + Math.min(3, airportFrom.size)) * model.capacity`, which is inverted for all airports except size 3 (e.g., a size 7 airport is undercharged by `4 * capacity` per flight; a size 1 airport is undercharged by `2 * capacity`).
   - Additionally, **slot fee discounts** (`0.5` for HQ, `0.8` for Base in `Airport.scala:401-408`) are completely omitted from `updateModelInfo` and `_genericUpdateModelInfo`.

3. **Fuel price adjustment in Airplane Market & Cost Preview double-counts fuel (`Better Airline Club.user.js:1884-1890, 2034-2038`)**
   - `computeFuelCost` already calculates accounting fuel cost at `OilPrice.DEFAULT_PRICE = $70/barrel` (`LinkSimulation.scala:271-298`, `OilPrice.scala:6`).
   - `getCostPlusFuelPerPax` then **adds** `(fuelBurn / capacity) * fuelPrice` on top of `cpp` — double-counting fuel and ignoring route distance.
   - Actual game oil mechanics (`AirlineSimulation.scala:213-259`): `barrelsUsed = floor(accountingFuelCost / 70)`, so actual fuel cost at oil price `P` is simply `accountingFuelCost * (P / 70)`.

4. **Maintenance & Depreciation cost previews diverge from simulation (`Better Airline Club.user.js:2023-2025, 2546-2567, 2918-2919`)**
   - **Maintenance**: Uses `capacity * 100 * utilisation` instead of `capacity * 150 * assignmentWeight * (maintenanceQuality / 100) * maintenanceFactor` (`Model.scala:49`, `LinkSimulation.scala:329-331`, `AirplaneMaintenanceUtil.scala`).
   - **Depreciation**:
     - Multiplies `depreciationRate` by `planeUtilisation` instead of `assignmentWeight` (`1.0` when a plane only serves one route), understating depreciation whenever a plane has idle flight minutes (`LinkSimulation.scala:345`).
     - Uses discounted `model.price` instead of undiscounted `model.originalPrice || model.price` (`AirplaneSimulation.scala:176`).

5. **Survey Type (B/S/L) & New Loyalists drop "Carefree" pax and mis-index satisfaction (`Better Airline Club.user.js:593-629`)**
   - `FlightPreference.scala:245` names `SIMPLE` as **`"Carefree"`**, not `"Simple"`. Line 619 checks `=== "Simple"`, so all Carefree passengers are silently dropped.
   - `survey.preferenceType[i]` and `survey.preferenceSatisfaction[i]` are serialized from two different unordered Scala maps (`LinkApplication.scala:1104-1140`), so indexing both arrays with `i` can pair the wrong satisfaction with a passenger type. Match by `title` instead.
   - Also uses undeclared loop variable `for (i = 0; ...)` and omits the low-income airport loyalist boost (up to 3x in `AirportSimulation.scala:222-225`).

6. **Standard Price calculation fails on Ultra Long-Haul & logs errors on Domestic routes (`Better Airline Club.user.js:2668-2744`)**
   - `FlightType.scala:25` emits `"Ultra long-haul Intercontinental"` (lowercase `l`, `h`), while BAC checks `'Ultra Long-Haul Intercontinental'`, causing ultra long-haul routes to miss the `1.1x` `INTERCONTINENTAL_PRICE_MULTIPLIER` (10% error).
   - Domestic types are `"Short-haul Domestic"`, `"Medium-haul Domestic"`, `"Long-haul Domestic"` rather than `'Domestic'`, causing `console.error` spam on every domestic route in Flight Research.

7. **SQ cost uses `serviceQuality` instead of `targetServiceQuality` and caches forever (`Better Airline Club.user.js:99-106, 274-329, 452-457`)**
   - `AirlineSimulation.scala:575-586` computes service funding from **`activeAirline.targetServiceQuality`**, not `activeAirline.serviceQuality`.
   - `cachedFundingProjection` is never invalidated on airline switch, target SQ change, or cycle completion.
   - Algebraically, `fundingProjection` cancels out of `calculateSqCost` (`fundingProjection * (linkPM / (fundingProjection * 4000 / (q * 30))) = linkPM * q * 30 / 4000`), except when the airline is below the `1,000,000` passenger-mile floor.

8. **Office staff calculation misses `EFFICIENCY` specialization and ignores specializations in `updateModelInfo` (`Better Airline Club.user.js:1320-1333, 2578`)**
   - `AirlineBaseSpecialization.scala:111-119` defines `EFFICIENCY` (`0.95` modifier for all flights), which stacks additively around `1.0` with `DOMESTIC_HUB` / `INTERNATIONAL_HUB` (`AirlineBase.scala:101-108`).
   - `updateModelInfo` line 2578 computes `staffTotal` without any base specialization modifier at all.

### Runtime, Regression & UX Bugs

9. **`updatePlanLinkInfo` wrapper drops the `isRefresh` parameter (`Better Airline Club.user.js:2422-2436`)**
   - `airline.js:951` has signature `updatePlanLinkInfo(linkInfo, isRefresh)`. BAC only forwards `linkInfo`, breaking in-place refreshes in Plan Link.

10. **Legacy `updateTime` & `onMessage` overrides regress the official game clock (`Better Airline Club.user.js:785-871`)**
    - Official `main.js:477-528` already uses wall-clock delta (`wallClockStart`) so the clock stays accurate when background tabs throttle timers.
    - BAC replaces it with an older `setTimeout` accumulator that drifts, has a typo `currrentCycle = currrentCycle = cycle`, fails to clear `currentTickTimer` (causing duplicate timers), and formats `< 30s` remaining as `"0 seconds"` (`Math.round(minutesLeft / 60)` where `minutesLeft <= 0`).

11. **Missing game UI behaviors in overridden functions**
    - `loadHistoryForLink` forgets to disable/enable `#linkDetails .button.viewLinkEvent` (`airline.js:769, 811`).
    - `loadCompetitionForLink` removes clickable rival rows (`showRivalsCanvas`) and `populateNavigation` (`airline.js:702, 715`).
    - `updateLinksTable` omits `#linksCanvas .noLinkTips` visibility handling (`airline.js:1868-1872`).
    - `cancelPlanLink` line 756 can throw `TypeError` if no `#viewLinkModelSelect` option matches `[0]`.
    - `#doAutomaticPriceUpdate` (lines 473–483) attaches duplicate click handlers on every route click (`.click(...)` without `.off()`), though the button element itself is never injected into the DOM (dead code).

12. **Metadata & Companion Script Issues**
    - `Better Airline Club.user.js:9-10`: `@downloadURL` and `@updateURL` point to `peakxl/better-airline-club` instead of `stevejobschen/better-airline-club`.
    - `instant_negotiations.js:7`: `@match https://*.airline-club.com/` is missing a trailing `*` (won't run on `/nav-*` URLs).

---

## 3. Performance & Maintainability Issues

1. **Unbounded N+1 HTTP storm in `loadLinksTable` (`Better Airline Club.user.js:1037-1050`)**
   - Fires `GET /airlines/:id/related-link-consumption/:linkId` simultaneously for **every** route via `Promise.all`, blocking table rendering until all requests finish.
   - On large airlines (50–300+ routes), this slows down opening the Links tab and puts unnecessary load on the server's 500-entry global `HistoryUtil.consumptionCache`.
   - **Fix**: Render the routes table immediately from `links-details`, cache transit breakdowns per `(airlineId, currentCycle, linkId)`, and load missing routes in small concurrent batches (e.g., concurrency 4–6) with progressive cell updates.

2. **Duplicate cost calculation code in 3 places**
   - `updateAirplaneModelTable`, `updateModelInfo`, and `_genericUpdateModelInfo` each copy-paste fuel, crew, airport fees, depreciation, maintenance, and inflight cost math — causing bugs to be fixed in one place and missed in the others.
   - **Fix**: Extract a single shared cost-engine helper (`computeRouteCostEstimate({ model, distance, fromAirport, toAirport, frequency, rawQuality, airline, maintenanceFactor, oilPrice, configuration })`).

3. **Fragile initialization timing (`setTimeout(launch, 1000)`) & debug log spam**
   - Top-level DOM mutations (`#airplaneModelSortHeader`, `#airplaneModelDetails`, `#planLinkServiceLevel`) assume DOM readiness immediately at script injection, while `launch()` waits a fixed 1000 ms.
   - `_getOvertimeAndStaffInfoForLink` runs `console.log(staffBreakdown)` for every route on every load.

---

## 4. Prioritized Enhancement Roadmap

### Phase 1 — Correctness & Stability (Completed in v2.3.0)
- [x] Fix verified formula bugs against `patsonluk/airline`:
  - [x] `Math.max(3, size)` landing fee + HQ (50%) / Base (20%) slot fee discounts.
  - [x] `normalizeServiceLevelStar` (`rawQuality / 20` vs `1..5` stars) in `_genericUpdateModelInfo`.
  - [x] Accurate maintenance cost (`capacity * 150`, `maintenanceQuality`, live `GET /airlines/:id/maintenance-factor`) and depreciation (`assignmentWeight`, `originalPrice`).
  - [x] True oil price scaling (`accountingFuelCost * (oilPrice / 70)`) without double-counting, auto-seeded from `activeAirline.oilPrice`.
  - [x] Match `"Carefree"` + lookup satisfaction by `title` in `loadLinkSurvey` + airport low-income loyalist multiplier.
  - [x] Fix `computeStandardPriceJS` flight type strings (exact match with `FlightType.scala`) and intermediate integer truncation (`Pricing.scala`).
  - [x] Fix SQ cost (`targetServiceQuality`, cache keyed by airline/targetSq/cycle and invalidated on `cycleCompleted`).
  - [x] Include `EFFICIENCY` specialization (`0.95` additive stacking) in office staff calculation everywhere, including Plan Link.
  - [x] Consolidate duplicated cost/staff/pricing/flight-time helpers into a single shared set at top of file.
- [x] Remove obsolete `updateTime` / `onMessage` full overrides in favor of a minimal `onMessage` cache-invalidation wrapper.
- [x] Restore `isRefresh` forwarding in `updatePlanLinkInfo`, clickable rival rows (`showRivalsCanvas` + `populateNavigation`), `.viewLinkEvent` button state, `#linksCanvas .noLinkTips`, `cancelPlanLink` null guard, and `#planLinkServiceLevel` observer guard.
- [x] Update `@downloadURL`/`@updateURL` to `stevejobschen/better-airline-club` and fix `instant_negotiations.js` `@match` pattern (`v1.0.1`).

### Phase 2 — Performance & UX *(Completed in `v2.4.0`)*
- [x] Make `loadLinksTable` render immediately and progressively hydrate `Transit Pax` with bounded concurrency (`TRANSIT_PAX_CONCURRENCY = 5`), in-flight deduplication, cycle-scoped caching (shared with `loadLinkSurvey`, cleared on `cycleCompleted`), zero-pax skipping, stale-load cancellation, and single final re-sort when sorted by `transitPax`.
- [x] Replace unbounded Airplane Market circulation stats request storm with bounded-concurrency batching (`MODEL_STATS_CONCURRENCY = 6`), fix `0`-circulation falsy cache miss, and render models immediately with `…` placeholders when `min_circulation === 0`.
- [x] Persist Links Table sort preference (`bac_links_table_sort_v1`) and Airplane Market filter/sort settings (`bac_airplane_market_prefs_v1`, preserving live `activeAirline.oilPrice` auto-fill unless user-edited) in `localStorage`, plus a compact **Reset** button.

### Phase 3a — Smart Pricing & What-If Simulator *(Completed in standalone `smart_pricing.user.js` `v1.0.0`)*
- [x] **Smart Pricing Helper & Optimal Price Estimator (`smart_pricing.user.js`)**:
  - Live `% of standard price` badges and exact airport `expectedQuality` (`Y/J/F`) via `GET /airlines/:id/expectedQuality/:from/:to/:query`.
  - Game-accurate perceived-cost parity vs rivals (`FlightPreference.scala`), affordability ceiling (`PassengerSimulation.scala`), passenger preference weighting (`link-composition`), and historical anchoring + log-log elasticity calibration (`link-consumptions`), with safe `+5%..+10%` probes on `100% LF` demand-censored routes.
- [x] **Interactive Multi-Class Profit & Cost What-If Simulator (`smart_pricing.user.js`)**:
  - Exact multi-class `crewCost` (`1x/2x/3x`), `loungeCost` (`$100`/J+F pax per active lounge), star-tier `inflightCost` comparison (`1★–5★`), oil-adjusted fuel (`0.7 + 0.3 * LF`), SQ cost, exact Breakeven LF, and interactive **Test Oil `$/bbl`**, **Cost Δ `$/wk`**, and **Cost Δ `$/pax`** overrides.

### Phase 3b — Additional Feature Enhancements (Enabled by Game APIs)
- **Routes Table Filtering & Summary Footer**: Filter by hub/base, aircraft model, negative profit, low LF (`< 50%` revocation risk), or high transit share; add totals/averages footer row.
- **Revocation Risk Badges**: Highlight routes with `< 50%` LF and active alerts from `GET /airlines/:id/alerts` before licenses are revoked.
- **Used Airplane Deal Evaluator**: In `#usedAirplaneTable`, compute effective payback / condition-adjusted discount vs new discounted price to surface bargain used aircraft.
- **Base Office Staff Overview**: Surface per-base staff headroom / overtime cost from `GET /airlines/:id/office-capacity` when planning routes or viewing the Routes table.
