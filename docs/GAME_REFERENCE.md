# Airline Club Game Internals Reference

Authoritative reference extracted from [`patsonluk/airline`](https://github.com/patsonluk/airline) for developing and verifying userscript calculations, API calls, and UI hooks in `better-airline-club`.

---

## 1. Core Simulation Formulas (Scala Backend)

### 1.1 Flight Duration & Max Weekly Frequency
Source: `airline-data/src/main/scala/com/patson/model/Computation.scala`, `model/airplane/Model.scala`, `model/airplane/Airplane.scala`

- **Max weekly flight minutes**: `Airplane.MAX_FLIGHT_MINUTES = 4 * 24 * 60 = 5760` minutes.
- **Effective speed**: `speed = if (category == SUPERSONIC) (model.speed * 1.5).toInt else model.speed` (supersonic threshold: `speed > 1236 km/h`).
- **Piecewise speed brackets** (`speedLimits = [(300, 350), (400, 500), (400, 700)]`):
  - Each bracket truncates integer division per segment: `duration += segmentDistance * 60 / Math.min(maxSpeed, effectiveSpeed)`, plus remaining distance `remain * 60 / effectiveSpeed`.
- **Turnaround time**:
  - `40 + Math.floor(capacity / 3)` for `LIGHT`, `SMALL`, `REGIONAL`
  - `40 + Math.floor(capacity / 2.5)` for `MEDIUM`, `LARGE`, `X_LARGE`, `JUMBO`, `SUPERSONIC`
- **Round-trip time**: `(duration + turnaroundTime) * 2`
- **Max frequency per plane**: `Math.floor(5760 / roundTripTime)` (or `0` if `model.range < distance`).

### 1.2 Fuel Cost & Oil Price Mechanics
Source: `LinkSimulation.scala:25-31, 271-298`, `AirlineSimulation.scala:213-259`, `model/oil/OilPrice.scala`

- **Per-link accounting fuel cost** (computed at `OilPrice.DEFAULT_PRICE = $70/barrel`):
  - Constants: `FUEL_UNIT_COST = 0.0043`, `MAX_ASCEND_DISTANCE = [180, 250, 1000]`, `ASCEND_MULTIPLIER = [32, 13, 2]`.
  - Piecewise ascend/cruise burn over `distance`:
    - `d <= 360`: `a = d/2`, `burn = fuelBurn * (32*a + (d - a))`
    - `d <= 500`: `a1 = 180, a2 = d/2 - 180`, `burn = fuelBurn * (32*a1 + 13*a2 + (d - a1 - a2))`
    - `d <= 2000`: `a1 = 180, a2 = 250, a3 = d/2 - 430`, `burn = fuelBurn * (32*a1 + 13*a2 + 2*a3 + (d - a1 - a2 - a3))`
    - `d > 2000`: `a1 = 180, a2 = 250, a3 = 1000`, `burn = fuelBurn * (32*a1 + 13*a2 + 2*a3 + (d - 1430))`
  - `accountingFuelCost = floor(burn * 0.0043 * (frequency - cancellationCount) * (0.7 + 0.3 * loadFactor))`
    - At 0% LF: `70%` fuel burn; at 100% LF: `100%` fuel burn.
- **Market oil price / contract adjustment** (applied at airline level in `AirlineSimulation.scala`):
  - `barrelsUsed = floor(accountingFuelCost / 70)`
  - `actualFuelCost` = contract barrels at contract price + remaining barrels at inventory/market price (excess contract barrels sold back at `currentFuelPrice / 2`).
  - `fuelProfit = accountingFuelCost - actualFuelCost` (positive when effective oil price < `$70`, negative when > `$70`).
  - Therefore, a route's effective fuel cost at oil price `P` ($/barrel) is **`accountingFuelCost * (P / 70)`**.

### 1.3 Airport Fees (Slot Fee + Landing Fee)
Source: `LinkSimulation.scala:334-339`, `model/Airport.scala:377-420`

Per flight (`* frequency` for weekly):
```text
airportFees = (from.slotFee(model, airline) + to.slotFee(model, airline)
             + from.landingFee(model) + to.landingFee(model)) * frequency
```

- **Slot Fee** (`Airport.slotFee`):
  - `baseSlotFee` by airport `size`: `1-2 -> 50`, `3 -> 80`, `4 -> 150`, `5 -> 250`, `6 -> 350`, `7+ -> 500`.
  - `multiplier` by `model.airplaneType`: `LIGHT=1`, `SMALL=1`, `REGIONAL=3`, `MEDIUM=8`, `LARGE=12`, `X_LARGE=15`, `JUMBO=18`, `SUPERSONIC=12`.
  - **Base discount**: `0.5` if airline HQ at this airport, `0.8` if airline Base, `1.0` otherwise.
  - `slotFee = floor(baseSlotFee * multiplier * discount)`
- **Landing Fee** (`Airport.landingFee`):
  - `perSeat = Math.max(3, airport.size)` (i.e. `3` for sizes 1–3, `size` for sizes 4+).
  - `landingFee = model.capacity * perSeat`

### 1.4 Crew Cost & Inflight Service Supplies
Source: `LinkSimulation.scala:35, 348-356, 410-429`, `model/Link.scala:321-332`

- **LinkClass multipliers**:
  | Class | `spaceMultiplier` | `resourceMultiplier` | `priceMultiplier` | `priceSensitivity` |
  | --- | --- | --- | --- | --- |
  | Economy (`Y`) | `1` | `1` | `1` | `1.0` |
  | Business (`J`) | `2.5` | `2` | `3` | `0.9` |
  | First (`F`) | `6` | `3` | `9` | `0.8` |
- **Crew Cost** (per class, summed):
  - `floor(linkClass.resourceMultiplier * weeklyClassCapacity * duration / 60 * 12)`
  - Note: uses **capacity**, not sold seats, and integer-divides `duration / 60` after multiplying in Scala: `(resourceMultiplier * capacity * duration / 60 * 12).toInt`.
- **Inflight Service Supplies** (`computeInflightCost`, per class, summed):
  - `star = Math.floor(link.rawQuality / 20)` (`rawQuality` is `0..100`, so `star` is `0..5`).
  - `durationCostPerHour`: `star <= 1 -> 1`, `2 -> 4`, `3 -> 8`, `4 -> 13`, `5 -> 20`.
  - `inflightCost = floor((20 + durationCostPerHour * (duration / 60.0)) * soldSeats * 2)` (roundtrip `× 2`, scales with **sold seats**, not empty seats).

### 1.5 Airplane Depreciation & Maintenance
Source: `AirplaneSimulation.scala:175-198`, `LinkSimulation.scala:312-346`, `model/airplane/Model.scala:48-50`, `model/airplane/AirplaneMaintenanceUtil.scala`

- **Assignment weight** (for each ready airplane assigned to a link):
  - `assignmentWeight = flightMinutesOnThisLink / totalAssignedFlightMinutesAcrossAllLinksForAirplane`
  - If an airplane is only assigned to one route, `assignmentWeight = 1.0` regardless of idle time!
- **Airplane decay & weekly depreciation**:
  - `utilizationRate = totalAssignedFlightMinutes / 5760`
  - `baseDecayRate = 100.0 / model.lifespan` (lifespan is in weeks, e.g. `35 * 52 = 1820`)
  - `decayRate = baseDecayRate / 3 + baseDecayRate * (2.0 / 3) * utilizationRate`
  - `airplane.depreciationRate = floor(model.originalPrice * (decayRate / 100))` (uses undiscounted `model.price`, not discounted purchase price).
  - Link share: `sum(floor(airplane.depreciationRate * assignmentWeight))`.
- **Weekly maintenance cost**:
  - `model.baseMaintenanceCost = model.capacity * 150`
  - `maintenanceFactor = 0.4 + 0.1 * ownedFamilies.size + 0.02 * ownedModels.size` (also available via `GET /airlines/:airlineId/maintenance-factor`).
  - Per-plane raw share: `floor(baseMaintenanceCost * assignmentWeight * airline.maintenanceQuality / 100)`
  - Link total: `floor(sum(rawShares) * maintenanceFactor)`

### 1.6 Service Quality (SQ) Funding Cost
Source: `AirlineSimulation.scala:575-586`, `controllers/AirlineApplication.scala:804-811`

```text
totalPassengerMileCapacity = sum over all links of (link.frequency * model.capacity * link.distance)
passengerMileCapacity      = max(totalPassengerMileCapacity, 1_000_000)
weeklyServiceFunding       = floor((targetServiceQuality / 40.0)^2.5 * (passengerMileCapacity / 4000.0) * 30)
```
- Uses **`targetServiceQuality`** (not `currentServiceQuality`).
- For airlines above the `1,000,000` floor, the marginal weekly SQ cost of a single link is directly:
  `(targetServiceQuality / 40.0)^2.5 * (link.frequency * model.capacity * link.distance / 4000.0) * 30`.
- Note: `model.capacity` equals `eco + biz*2.5 + first*6` for a full-space configuration (up to seat rounding).

### 1.7 Office Staff & Base Specializations
Source: `model/Link.scala:161-175, 208-250`, `model/AirlineBase.scala:69-80, 101-113, 134-149`, `model/AirlineBaseSpecialization.scala`

- **Base staff formula** (for `frequency > 0`):
  - `total = Math.trunc((basic + perFrequency * frequency + per1000Pax * capacity.total / 1000) * airlineBaseModifier)`
  - `perFrequency = 0.4 * multiplyFactor`, `per1000Pax = 1 * multiplyFactor`.
- **FlightType lookup**:
  | Flight Type | Distance / Scope | `basic` | `multiplyFactor` |
  | --- | --- | --- | --- |
  | `Short-haul Domestic` | Same country, `<= 1000 km` | 8 | 2 |
  | `Medium-haul Domestic` | Same country, `<= 3000 km` | 10 | 2 |
  | `Long-haul Domestic` | Same country, `> 3000 km` | 12 | 2 |
  | `Short-haul International` | Same zone, `<= 2000 km` | 10 | 2 |
  | `Medium-haul International` | Same zone, `<= 4000 km` | 15 | 2 |
  | `Long-haul International` | Same zone, `> 4000 km` | 20 | 2 |
  | `Short-haul Intercontinental` | Diff zone, `<= 2000 km` | 15 | 3 |
  | `Medium-haul Intercontinental` | Diff zone, `<= 5000 km` | 25 | 3 |
  | `Long-haul Intercontinental` | Diff zone, `<= 12000 km` | 30 | 4 |
  | `Ultra long-haul Intercontinental` | Diff zone, `> 12000 km` | 30 | 4 |
- **Base specialization modifier** (`AirlineBase.getStaffModifier`):
  - `DOMESTIC_HUB` (scale >= 10): Domestic `0.8`, Non-domestic `1.2`
  - `INTERNATIONAL_HUB` (scale >= 10): Domestic `1.2`, Non-domestic `0.8`
  - `EFFICIENCY` (scale >= 11): All flights `0.95`
  - Multiple `FLIGHT_TYPE` specializations combine **additively around 1.0**:
    `modifier = sum(modifiers) - (count - 1)` (e.g., `DOMESTIC_HUB` + `EFFICIENCY` = `0.8 + 0.95 - 1 = 0.75` for domestic, `1.2 + 0.95 - 1 = 1.15` for international).
- **Office capacity & overtime**:
  - Capacity: HQ = `60 + 80 * scale`; Base = `60 * scale`.
  - Weekly overtime penalty: `(staffRequired - capacity) * (50000 + countryIncome) / 52 * 10`.

### 1.8 Standard Ticket Price
Source: `model/Pricing.scala`, `model/FlightType.scala`

- Base `100.0` + distance brackets: `[(200, 0.25), (800, 0.125), (1000, 0.1), (Inf, 0.05)]`.
- Flight type multiplier: Domestic `1.0`, International `1.05`, Intercontinental `1.10`.
- Exact FlightType label for ultra long-haul is **`"Ultra long-haul Intercontinental"`** (lowercase `l`, `h`).
- Class multiplier: Economy `1`, Business `3`, First `9`.
- Truncation: `intermediate = Math.floor(price * flightTypeMultiplier * classMultiplier)`, then `standardPrice = Math.floor(intermediate * 1.5)`.

### 1.9 Passenger Preferences, Satisfaction & Loyalist Conversion
Source: `model/FlightPreference.scala:235-377`, `AirportSimulation.scala:190-235`, `model/Computation.scala:285-298`

- **Exact `FlightPreferenceType` titles** (returned in `link-composition` survey):
  | Enum | JSON `title` | `loyaltySensitivity` | Loyalist Multiplier (`min(1, sens + 0.3)`) |
  | --- | --- | --- | --- |
  | `BUDGET` | `"Budget"` | `0` | `0.3` |
  | `SIMPLE` | `"Carefree"` *(NOT `"Simple"`!)* | `0` | `0.3` |
  | `SPEED` | `"Swift"` | `0` | `0.3` |
  | `APPEAL` | `"Comprehensive"` | `1.0` | `1.0` |
  | `LOYAL` | `"Brand Conscious"` | `> 1.0` | `1.0` |
  | `ELITE` | `"Elite"` | `>= 1.0` | `1.0` |
- **Loyalist conversion per flight leg**:
  - Neutral satisfaction threshold: `0.6`. If `satisfaction < 0.6`, conversion = `0`.
  - Base ratio: `((satisfaction - 0.6) / 0.4) * Math.min(1, loyaltySensitivity + 0.3)`
  - **Low-income airport boost** (up to 3x): if `fromAirport.incomeLevel < highIncomeLevel`, multiply by `1 + 2 * (highIncomeLevel - fromAirport.incomeLevel) / highIncomeLevel`.
  - **Multi-leg transit reduction**: if `link.distance != routeTotalDistance`, multiply by `0.5 / route.links.length + 0.5 * link.distance / routeTotalDistance`.
- **Satisfaction vs Loyalist display**:
  - Raw `link.satisfaction` is in `[0, 1]`. Converting to loyalist-generation efficiency gives `max(satisfaction - 0.6, 0) * 250` (`0%` at 0.6, `100%` at 1.0).

### 1.10 Related Link Consumption (H/T/D/T Transit Breakdown)
Source: `controllers/HistoryUtil.scala:34-101`

`GET /airlines/:airlineId/related-link-consumption/:linkId?cycleDelta=0&economy=true&business=true&first=true` returns:
- `relatedLinks`: Array of step arrays for forward direction (`fromAirport -> toAirport`):
  `[...feeder steps into fromAirport..., [this link entries (one per PassengerType)], ...onward steps out of toAirport...]`
- `invertedRelatedLinks`: Same structure for reverse direction (`toAirport -> fromAirport`).
- Caution: Server cache (`HistoryUtil.consumptionCache`) holds at most **500 entries globally** across all players and hits the DB on miss.

---

## 2. Key REST API Endpoints (`airline-web/conf/routes`)

### Currently Used by BAC
| Endpoint | Controller | Purpose |
| --- | --- | --- |
| `GET /airlines/:id/links-details` | `LinkApplication.getLinksDetails` | All routes + latest consumption (profit, revenue, soldSeats, capacityHistory, satisfaction, lastUpdate) |
| `GET /airlines/:id/links/:linkId` | `LinkApplication.getLink` | Full link details + assigned airplanes + future capacity |
| `GET /airlines/:id/link-consumptions/:linkId?cycleCount=N` | `LinkApplication.getLinkConsumption` | Up to 300 weeks of per-cycle cost/revenue/delay history |
| `GET /airlines/:id/link-composition/:linkId` | `LinkApplication.getLinkComposition` | Passenger survey (country, origin/dest airports, pax types, preference types & satisfaction, comments) |
| `GET /airlines/:id/related-link-consumption/:linkId` | `LinkApplication.getRelatedLinkConsumption` | Forward & reverse step-grouped feeder/onward transit pax |
| `GET /airports/:fromId/to/:toId` | `Application.getAirportLinkConsumptions` | Competitor links & sold seats on an airport pair |
| `GET /airlines/:id/service-funding-projection` | `AirlineApplication.getServiceFundingProjection` | Projected weekly SQ funding based on `targetServiceQuality` |
| `GET /airlines/:id/airplanes/model/:modelId/stats` | `AirplaneApplication.getAirplaneModelStatsByAirline` | Global circulation (`total`), top operators, favorite eligibility |
| `GET /research-link/:fromId/:toId` | `SearchApplication.researchLink` | Route demand breakdown, distance, flightType, competitor links |
| `PUT /airlines/:id/links` | `LinkApplication.addLink` | Create/update link (price, frequency, airplanes, rawQuality) |

### High-Value Endpoints Available for Enhancements
| Endpoint | What It Unlocks |
| --- | --- |
| `GET /airlines/:id/maintenance-factor` | Exact fleet maintenance multiplier (`0.4 + 0.1*families + 0.02*models`) for accurate maintenance previews |
| `GET /airlines/:id/oil-details` | Active oil contracts, inventory policy, and effective barrel cost (plus `activeAirline.oilPrice` is already on `activeAirline`!) |
| `GET /airlines/:id/office-capacity` | Per-base staff capacity, current/future staff required, and overtime status |
| `GET /airlines/:id/expectedQuality/:from/:to/:query` | Exact passenger expected quality by class (`Y`, `J`, `F`) for a route |
| `GET /airlines/:id/link-rival-details/:linkId?cycleCount=N` | Rival pricing/capacity/sold-seat history for a route |
| `GET /airlines/:id/link-related-event-history/:linkId` | Historical events (competitor entries, HSR, etc.) |
| `GET /airlines/:id/alerts` | Active low-load-factor revocation warnings (`< 50%` LF with `>= 3` airlines on route for 52 cycles) |
| `GET /airlines/:id/airplanes` | Full fleet list (condition, value, sellValue, availableFlightMinutes, homeAirportId, config) |
| `GET /airlines/:id/used-airplanes/models/:modelId` | Second-hand market listings (dealerValue, dealerRatio, condition) |
| `GET /airports/:airportId/loyalist-data` | Airport loyalist counts & champion rankings |

---

## 3. Useful Frontend Globals & Monkey-Patch Targets

Key globals exposed by `airline-web/public/javascripts/`:
- `activeAirline`: Includes `id`, `balance`, `serviceQuality`, `targetServiceQuality`, `maintenanceQuality`, `oilPrice`, `baseAirports[]` (each with `airportId`, `headquarter`, `scale`, `specializations[]`), `headquarterAirport`.
- `airports`: Array of loaded airport objects (`id`, `iata`, `city`, `countryCode`, `zone`, `size`, `runwayLength`, `population`, `incomeLevel`).
- `loadedModelsById` / `loadedModelsOwnerInfo`: Airplane models with airline-specific discounts (`price`, `originalPrice`, `discounts`, `assignedAirplanes`, `availableAirplanes`, `constructingAirplanes`).
- `loadedLinks`, `selectedLink`, `selectedModelId`, `currentCycle`.
- Core UI functions:
  - `airline.js`: `loadLinksTable`, `updateLinksTable`, `refreshLinkDetails`, `editLink`, `cancelPlanLink`, `planLink`, `updatePlanLinkInfo(linkInfo, isRefresh)`, `updateTotalValues`, `plotLinkCharts`, `refreshLinkCharts`, `negotiationAnimation`.
  - `airplane.js`: `updateAirplaneModelTable`, `updateModelInfo`, `loadAirplaneModelStats`, `selectAirplaneModel`.
  - `search.js`: `researchFlight`.
  - `plot-fusioncharts.js`: `plotLinkProfit`, `plotLinkConsumption`.
  - `main.js` / `websocket.js`: `updateTime`, `onMessage`.
