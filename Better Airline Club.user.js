// ==UserScript==
// @name         [BETA] BAC with H/T/D/T
// @namespace    http://tampermonkey.net/
// @version      2.4.0
// @description  Enhances airline-club.com and v2.airline-club.com airline management game (protip: Sign into your 2 accounts with one on each domain to avoid extra logout/login). Install this script with automatic updates by first installing TamperMonkey/ViolentMonkey/GreaseMonkey and installing it as a userscript.
// @author       Maintained by Fly or die (BAC by Aphix/Torus @ https://gist.github.com/aphix/fdeeefbc4bef1ec580d72639bbc05f2d) (original "Cost Per PAX" portion by Alrianne @ https://github.com/wolfnether/Airline_Club_Mod/) (SQ cost by Toast @ https://pastebin.com/9QrdnNKr) (Default price % and fuel calculation from bleu0/Pineapple Air) (With help from Gemini 2.0 and 2.5)
// @match        https://*.airline-club.com/*
// @icon         https://www.airline-club.com/favicon.ico
// @downloadURL  https://raw.githubusercontent.com/stevejobschen/better-airline-club/main/Better%20Airline%20Club.user.js
// @updateURL    https://raw.githubusercontent.com/stevejobschen/better-airline-club/main/Better%20Airline%20Club.user.js
// @grant        GM_info
// @grant        unsafeWindow
// ==/UserScript==
/* global $, jQuery, GM_info, unsafeWindow,
   activeAirline, airports, currentCycle, loadedLinks: writable, loadedModelsById,
   loadedModelsOwnerInfo, plotUnit: writable, plotUnitEnum, selectedLink, selectedModelId, tempPath,
   assignAirlineColors, checkDarkTheme, commaSeparateNumber, disableButton, enableButton,
   getAirportSpan, getCountryFlagImg, getCountryRelationshipDescription, getGradeStarsImgs,
   hideActiveDiv, loadAirplaneModels, loadAirportImage, plotPie, populateNavigation,
   selectAirplaneModel, setActiveDiv, sortByProperty, sortPreserveOrder, toLinkClassValueString,
   updateLoadedLinks, updateTopOperatorsTable,
   _getPlotUnit, linkUpdateModelInfo, loadAirplaneModelStats, loadLink, plotLinkCharts,
   plotLinkConsumption, researchUpdateModelInfo, updateAirplaneModelTable,
   updateCustomLinkTableHeader, updateLinksTable, updateModelInfo */

var MIN_PLANES_TO_HIGHLIGHT = 500; // Changes which planes get the gold shadow/highlight on plane purchase table (not affected by filters in table header)

var REMOVE_MOVING_BACKGROUND = true; // perf enhancement, less noisy -- !!! IF YOU ARE A PATREON MEMBER DISABLE THIS FOR YOUR CUSTOM BACKGROUNDS !!!
var SOLID_BACKGROUND_COLOR = `rgb(83, 85, 113)`; // only matters if REMOVE_MOVING_BACKGROUND is true

// Default filter values for plane purchase table header:
var DEFAULT_MIN_PLANES_IN_CIRCULATION_FILTER = 0; // Changes default minimum number of planes in circulation to remove from plane purchase table
var DEFAULT_MIN_FLIGHT_RANGE_FILTER = 0;
var DEFAULT_RUNWAY_LENGTH_FILTER = 3600;
var DEFAULT_MIN_CAPACITY_FILTER = 0;
var DEFAULT_MIN_CAPACITY_PER_ROTATION_FILTER = 0;
var DEFAULT_ASSUMED_ECONOMY_TICKET_PRICE = 120;
var DEFAULT_MAX_SCHEDULED_FILTER = 0;
var DEFAULT_FUEL_PRICE = 60;
var DEFAULT_MARKET_AIRPORT_SIZE = 7; // Assumed airport size on both ends when estimating generic Airplane Market fees
var TRANSIT_PAX_CONCURRENCY = 5; // Max simultaneous related-link-consumption requests during progressive hydration
var MODEL_STATS_CONCURRENCY = 6; // Max simultaneous airplane model circulation stats requests

var MAIN_PANEL_WIDTH = '62%'; // Percent of screen for all the main (left-side) tables with lists (flight/airplane/etc)
var SIDE_PANEL_WIDTH = '38%'; // Percent of screen for all the right-side details (usually linked with whatever is selected in the main/left panel, e.g. flight details)

// Plugin code starts here and goes to the end...
// Feel free to ping me on the Airline Club Discord @bohaska if you have any suggestions.
// Note from Fly or die: I've released v2 of this mod. Thanks continentalysky for the commission!

// Game simulation constants verified against patsonluk/airline
const DEFAULT_OIL_PRICE = 70; // OilPrice.DEFAULT_PRICE
const MAX_FLIGHT_MINUTES = 4 * 24 * 60; // Airplane.MAX_FLIGHT_MINUTES (5760)
const HIGH_INCOME_LEVEL = Math.log(50000 / 500) / Math.log(1.1); // Computation.getIncomeLevel(Country.HIGH_INCOME_THRESHOLD)
const FUEL_UNIT_COST = 0.0043;
const MAX_ASCEND_DISTANCE_1 = 180;
const MAX_ASCEND_DISTANCE_2 = 250;
const MAX_ASCEND_DISTANCE_3 = 1000;
const ASCEND_FUEL_BURN_MULTIPLIER_1 = 32;
const ASCEND_FUEL_BURN_MULTIPLIER_2 = 13;
const ASCEND_FUEL_BURN_MULTIPLIER_3 = 2;
const CREW_UNIT_COST = 12;
const BASE_INFLIGHT_COST = 20;
const BASE_MAINTENANCE_COST_PER_SEAT = 150; // Model.baseMaintenanceCost = capacity * 150

const FLIGHT_TYPE_LABELS = Object.freeze({
    SHORT_HAUL_DOMESTIC: 'Short-haul Domestic',
    MEDIUM_HAUL_DOMESTIC: 'Medium-haul Domestic',
    LONG_HAUL_DOMESTIC: 'Long-haul Domestic',
    SHORT_HAUL_INTERNATIONAL: 'Short-haul International',
    MEDIUM_HAUL_INTERNATIONAL: 'Medium-haul International',
    LONG_HAUL_INTERNATIONAL: 'Long-haul International',
    SHORT_HAUL_INTERCONTINENTAL: 'Short-haul Intercontinental',
    MEDIUM_HAUL_INTERCONTINENTAL: 'Medium-haul Intercontinental',
    LONG_HAUL_INTERCONTINENTAL: 'Long-haul Intercontinental',
    ULTRA_LONG_HAUL_INTERCONTINENTAL: 'Ultra long-haul Intercontinental',
});

const FLIGHT_CATEGORY = Object.freeze({
    DOMESTIC: 'DOMESTIC',
    INTERNATIONAL: 'INTERNATIONAL',
    INTERCONTINENTAL: 'INTERCONTINENTAL',
});

const LINK_CLASS_CONFIG = Object.freeze({
    ECONOMY: { spaceMultiplier: 1, resourceMultiplier: 1, priceMultiplier: 1 },
    BUSINESS: { spaceMultiplier: 2.5, resourceMultiplier: 2, priceMultiplier: 3 },
    FIRST: { spaceMultiplier: 6, resourceMultiplier: 3, priceMultiplier: 9 },
});

const STANDARD_PRICE_BRACKETS = [
    [200, 0.25],
    [800, 0.125],
    [1000, 0.1],
    [Number.MAX_SAFE_INTEGER, 0.05],
];
const INTERNATIONAL_PRICE_MULTIPLIER = 1.05;
const INTERCONTINENTAL_PRICE_MULTIPLIER = 1.1;

const STAFF_SCHEME = (() => {
    const basicLookup = {
        SHORT_HAUL_DOMESTIC: 8,
        MEDIUM_HAUL_DOMESTIC: 10,
        LONG_HAUL_DOMESTIC: 12,
        SHORT_HAUL_INTERNATIONAL: 10,
        MEDIUM_HAUL_INTERNATIONAL: 15,
        LONG_HAUL_INTERNATIONAL: 20,
        SHORT_HAUL_INTERCONTINENTAL: 15,
        MEDIUM_HAUL_INTERCONTINENTAL: 25,
        LONG_HAUL_INTERCONTINENTAL: 30,
        ULTRA_LONG_HAUL_INTERCONTINENTAL: 30,
    };

    const multiplyFactorLookup = {
        SHORT_HAUL_DOMESTIC: 2,
        MEDIUM_HAUL_DOMESTIC: 2,
        LONG_HAUL_DOMESTIC: 2,
        SHORT_HAUL_INTERNATIONAL: 2,
        MEDIUM_HAUL_INTERNATIONAL: 2,
        LONG_HAUL_INTERNATIONAL: 2,
        SHORT_HAUL_INTERCONTINENTAL: 3,
        MEDIUM_HAUL_INTERCONTINENTAL: 3,
        LONG_HAUL_INTERCONTINENTAL: 4,
        ULTRA_LONG_HAUL_INTERCONTINENTAL: 4,
    };

    const lookup = {};
    for (const flightType of Object.keys(FLIGHT_TYPE_LABELS)) {
        const multiplyFactor = multiplyFactorLookup[flightType];
        lookup[flightType] = {
            basic: basicLookup[flightType],
            perFrequencyStaff: (2.0 / 5) * multiplyFactor,
            per1000PaxStaff: 1 * multiplyFactor,
        };
    }
    return lookup;
})();

function normalizeFlightTypeKey(flightType) {
    if (!flightType) {
        return null;
    }
    return String(flightType).trim().toUpperCase().replace(/-/g, '_').replace(/\s+/g, '_');
}

function getFlightCategory(flightType) {
    const key = normalizeFlightTypeKey(flightType);
    if (!key) {
        return undefined;
    }
    if (key.includes('DOMESTIC')) {
        return FLIGHT_CATEGORY.DOMESTIC;
    }
    if (key.includes('INTERCONTINENTAL')) {
        return FLIGHT_CATEGORY.INTERCONTINENTAL;
    }
    if (key.includes('INTERNATIONAL')) {
        return FLIGHT_CATEGORY.INTERNATIONAL;
    }
    return undefined;
}

function getFlightTypeKeyFromAirports(fromAirport, toAirport, distance) {
    if (!fromAirport || !toAirport) {
        return null;
    }
    if (fromAirport.countryCode === toAirport.countryCode) {
        if (distance <= 1000) return 'SHORT_HAUL_DOMESTIC';
        if (distance <= 3000) return 'MEDIUM_HAUL_DOMESTIC';
        return 'LONG_HAUL_DOMESTIC';
    }
    if (fromAirport.zone === toAirport.zone) {
        if (distance <= 2000) return 'SHORT_HAUL_INTERNATIONAL';
        if (distance <= 4000) return 'MEDIUM_HAUL_INTERNATIONAL';
        return 'LONG_HAUL_INTERNATIONAL';
    }
    if (distance <= 2000) return 'SHORT_HAUL_INTERCONTINENTAL';
    if (distance <= 5000) return 'MEDIUM_HAUL_INTERCONTINENTAL';
    if (distance <= 12000) return 'LONG_HAUL_INTERCONTINENTAL';
    return 'ULTRA_LONG_HAUL_INTERCONTINENTAL';
}

function getActiveAirline() {
    if (typeof unsafeWindow !== 'undefined' && unsafeWindow.activeAirline) {
        return unsafeWindow.activeAirline;
    }
    return typeof activeAirline !== 'undefined' ? activeAirline : null;
}

function getCurrentCycle() {
    if (typeof unsafeWindow !== 'undefined' && unsafeWindow.currentCycle !== undefined) {
        return unsafeWindow.currentCycle;
    }
    return typeof currentCycle !== 'undefined' ? currentCycle : null;
}

function getAirlineBaseForAirport(airportId, airline = getActiveAirline()) {
    if (!airline || !Array.isArray(airline.baseAirports)) {
        return null;
    }
    return airline.baseAirports.find(base => base.airportId === airportId) || null;
}

function getAirlineBaseStaffModifier(fromAirportId, flightType, airline = getActiveAirline()) {
    const fromAirportBase = getAirlineBaseForAirport(fromAirportId, airline);
    if (!fromAirportBase || !Array.isArray(fromAirportBase.specializations) || fromAirportBase.specializations.length === 0) {
        return 1.0;
    }

    const flightCategory = getFlightCategory(flightType);
    const isDomestic = flightCategory === FLIGHT_CATEGORY.DOMESTIC;
    const flightTypeModifiers = [];

    for (const spec of fromAirportBase.specializations) {
        if (spec.id === 'DOMESTIC_HUB') {
            flightTypeModifiers.push(isDomestic ? 0.8 : 1.2);
        } else if (spec.id === 'INTERNATIONAL_HUB') {
            flightTypeModifiers.push(isDomestic ? 1.2 : 0.8);
        } else if (spec.id === 'EFFICIENCY') {
            flightTypeModifiers.push(0.95);
        }
    }

    if (flightTypeModifiers.length === 0) {
        return 1.0;
    }

    // AirlineBase.getStaffModifier combines FLIGHT_TYPE specializations additively around 1.0
    return flightTypeModifiers.reduce((sum, mod) => sum + mod, 0) - (flightTypeModifiers.length - 1);
}

function calculateOfficeStaffBreakdown(fromAirportId, flightType, frequency, totalCapacity, airline = getActiveAirline()) {
    const flightTypeKey = normalizeFlightTypeKey(flightType);
    const airlineBaseModifier = getAirlineBaseStaffModifier(fromAirportId, flightTypeKey, airline);

    if (!frequency || frequency <= 0) {
        return {
            basic: 0,
            frequency: 0,
            capacity: 0,
            modifier: airlineBaseModifier,
            total: 0,
        };
    }

    const scheme = STAFF_SCHEME[flightTypeKey];
    if (!scheme) {
        console.error('Could not find staff scheme for flight type:', flightTypeKey);
        return { basic: 0, frequency: 0, capacity: 0, modifier: 0, total: 0 };
    }

    const basicStaff = scheme.basic;
    const frequencyStaff = scheme.perFrequencyStaff * frequency;
    const capacityStaff = (scheme.per1000PaxStaff * totalCapacity) / 1000;
    const total = Math.trunc((basicStaff + frequencyStaff + capacityStaff) * airlineBaseModifier);

    return {
        basic: basicStaff,
        frequency: frequencyStaff,
        capacity: capacityStaff,
        modifier: airlineBaseModifier,
        total: total,
    };
}

function getBaseSlotFeeForSize(airportSize) {
    switch (airportSize) {
        case 1:
        case 2:
            return 50;
        case 3:
            return 80;
        case 4:
            return 150;
        case 5:
            return 250;
        case 6:
            return 350;
        default:
            return 500;
    }
}

function getBaseSlotFeeDiscount(airportId, airline = getActiveAirline()) {
    const base = getAirlineBaseForAirport(airportId, airline);
    if (!base) {
        return 1.0;
    }
    return base.headquarter ? 0.5 : 0.8;
}

function _getPlaneCategoryFor(plane) {
    const type = plane && plane.airplaneType ? plane.airplaneType.toUpperCase() : '';
    switch (type) {
        case 'LIGHT':
        case 'SMALL':
            return 1;
        case 'REGIONAL':
            return 3;
        case 'MEDIUM':
            return 8;
        case 'LARGE':
            return 12;
        case 'EXTRA LARGE':
        case 'X_LARGE':
            return 15;
        case 'JUMBO':
            return 18;
        case 'SUPERSONIC':
            return 12;
    }
    console.error(`BAC+CPP:Error:: Cannot get category for plane ${JSON.stringify(plane)}`);
    return 1;
}

function calcFlightTime(plane, distance) {
    const isSupersonic = plane.airplaneType && plane.airplaneType.toUpperCase() === 'SUPERSONIC';
    const speed = isSupersonic ? Math.floor(plane.speed * 1.5) : plane.speed;
    if (!speed || speed <= 0 || distance <= 0) {
        return 0;
    }

    const speedLimits = [
        [300, 350],
        [400, 500],
        [400, 700],
    ];
    let remainDistance = distance;
    let duration = 0;

    for (const [distanceBucket, maxSpeed] of speedLimits) {
        if (remainDistance <= 0) {
            break;
        }
        const effectiveSpeed = Math.min(maxSpeed, speed);
        const segment = Math.min(distanceBucket, remainDistance);
        duration += Math.floor((segment * 60) / effectiveSpeed);
        remainDistance -= distanceBucket;
    }

    if (remainDistance > 0) {
        duration += Math.floor((remainDistance * 60) / speed);
    }
    return duration;
}

function computeFuelCost(fuelBurn, distance, frequency, loadFactor = 1.0) {
    if (!fuelBurn || !distance || distance <= 0 || !frequency || frequency <= 0) {
        return 0;
    }

    let baseCost = 0;
    if (distance <= MAX_ASCEND_DISTANCE_1 * 2) {
        const ascendDistance = Math.floor(distance / 2);
        const descendDistance = Math.floor(distance / 2);
        baseCost = fuelBurn * ASCEND_FUEL_BURN_MULTIPLIER_1 * ascendDistance + fuelBurn * descendDistance;
    } else if (distance <= MAX_ASCEND_DISTANCE_2 * 2) {
        const ascendDistance1 = MAX_ASCEND_DISTANCE_1;
        const ascendDistance2 = Math.floor(distance / 2) - ascendDistance1;
        const cruiseDescendDistance = distance - ascendDistance1 - ascendDistance2;
        baseCost =
            fuelBurn * ASCEND_FUEL_BURN_MULTIPLIER_1 * ascendDistance1 +
            fuelBurn * ASCEND_FUEL_BURN_MULTIPLIER_2 * ascendDistance2 +
            fuelBurn * cruiseDescendDistance;
    } else if (distance <= MAX_ASCEND_DISTANCE_3 * 2) {
        const ascendDistance1 = MAX_ASCEND_DISTANCE_1;
        const ascendDistance2 = MAX_ASCEND_DISTANCE_2;
        const ascendDistance3 = Math.floor(distance / 2) - ascendDistance1 - ascendDistance2;
        const cruiseDescendDistance = distance - ascendDistance1 - ascendDistance2 - ascendDistance3;
        baseCost =
            fuelBurn * ASCEND_FUEL_BURN_MULTIPLIER_1 * ascendDistance1 +
            fuelBurn * ASCEND_FUEL_BURN_MULTIPLIER_2 * ascendDistance2 +
            fuelBurn * ASCEND_FUEL_BURN_MULTIPLIER_3 * ascendDistance3 +
            fuelBurn * cruiseDescendDistance;
    } else {
        const ascendDistance1 = MAX_ASCEND_DISTANCE_1;
        const ascendDistance2 = MAX_ASCEND_DISTANCE_2;
        const ascendDistance3 = MAX_ASCEND_DISTANCE_3;
        const cruiseDescendDistance = distance - ascendDistance1 - ascendDistance2 - ascendDistance3;
        baseCost =
            fuelBurn * ASCEND_FUEL_BURN_MULTIPLIER_1 * ascendDistance1 +
            fuelBurn * ASCEND_FUEL_BURN_MULTIPLIER_2 * ascendDistance2 +
            fuelBurn * ASCEND_FUEL_BURN_MULTIPLIER_3 * ascendDistance3 +
            fuelBurn * cruiseDescendDistance;
    }

    const totalFuelCost = baseCost * FUEL_UNIT_COST * frequency * (0.7 + 0.3 * loadFactor);
    return Math.floor(totalFuelCost);
}

function computeEffectiveFuelCost(accountingFuelCost, oilPrice) {
    if (!Number.isFinite(accountingFuelCost) || accountingFuelCost <= 0) {
        return 0;
    }
    const effectivePrice = Number.isFinite(oilPrice) && oilPrice >= 0 ? oilPrice : DEFAULT_OIL_PRICE;
    return accountingFuelCost * (effectivePrice / DEFAULT_OIL_PRICE);
}

function normalizeServiceLevelStar(serviceLevelOrRawQuality) {
    const val = Number(serviceLevelOrRawQuality);
    if (!Number.isFinite(val) || val <= 0) {
        return 1;
    }
    // rawQuality is 0..100 (e.g., 20, 40, 60, 80, 100); #planLinkServiceLevel is 1..5 stars
    return val > 5 ? Math.floor(val / 20) : Math.floor(val);
}

function getInflightDurationCostPerHour(serviceLevelOrRawQuality) {
    const star = normalizeServiceLevelStar(serviceLevelOrRawQuality);
    if (star <= 1) return 1;
    if (star === 2) return 4;
    if (star === 3) return 8;
    if (star === 4) return 13;
    return 20;
}

function computeInflightCost(durationMinutes, soldSeats, serviceLevelOrRawQuality) {
    const durationCostPerHour = getInflightDurationCostPerHour(serviceLevelOrRawQuality);
    const costPerPassenger = BASE_INFLIGHT_COST + durationCostPerHour * (durationMinutes / 60);
    return Math.floor(costPerPassenger * soldSeats * 2);
}

function computeCrewCost(durationMinutes, capacityOrClasses) {
    if (typeof capacityOrClasses === 'number') {
        return Math.floor((capacityOrClasses * durationMinutes) / 60 * CREW_UNIT_COST);
    }
    const eco = Math.floor((LINK_CLASS_CONFIG.ECONOMY.resourceMultiplier * (capacityOrClasses.economy || 0) * durationMinutes) / 60 * CREW_UNIT_COST);
    const biz = Math.floor((LINK_CLASS_CONFIG.BUSINESS.resourceMultiplier * (capacityOrClasses.business || 0) * durationMinutes) / 60 * CREW_UNIT_COST);
    const first = Math.floor((LINK_CLASS_CONFIG.FIRST.resourceMultiplier * (capacityOrClasses.first || 0) * durationMinutes) / 60 * CREW_UNIT_COST);
    return eco + biz + first;
}

function computeAirportFeesPerFlight(model, fromAirport, toAirport, airline = getActiveAirline()) {
    const planeCategory = _getPlaneCategoryFor(model);

    if (fromAirport && toAirport) {
        const fromSlotFee = Math.floor(getBaseSlotFeeForSize(fromAirport.size) * planeCategory * getBaseSlotFeeDiscount(fromAirport.id, airline));
        const toSlotFee = Math.floor(getBaseSlotFeeForSize(toAirport.size) * planeCategory * getBaseSlotFeeDiscount(toAirport.id, airline));
        const fromLandingFee = model.capacity * Math.max(3, fromAirport.size);
        const toLandingFee = model.capacity * Math.max(3, toAirport.size);
        return fromSlotFee + toSlotFee + fromLandingFee + toLandingFee;
    }

    const defaultSize = DEFAULT_MARKET_AIRPORT_SIZE;
    const perAirportSlot = getBaseSlotFeeForSize(defaultSize) * planeCategory;
    const perAirportLanding = model.capacity * Math.max(3, defaultSize);
    return (perAirportSlot + perAirportLanding) * 2;
}

function computeWeeklyDepreciation(model, planeUtilisation, assignmentWeight = 1.0) {
    const basePrice = model.originalPrice || model.price;
    const baseDecayRate = 100 / model.lifespan;
    const decayRate = baseDecayRate / 3 + baseDecayRate * (2 / 3) * planeUtilisation;
    const airplaneWeeklyDepreciation = Math.floor(basePrice * (decayRate / 100));
    return Math.floor(airplaneWeeklyDepreciation * assignmentWeight);
}

function computeWeeklyMaintenance(model, assignmentWeight = 1.0, maintenanceQuality = 100, maintenanceFactor = 1.0) {
    const baseMaintenanceCost = model.capacity * BASE_MAINTENANCE_COST_PER_SEAT;
    const rawMaintenance = Math.floor(baseMaintenanceCost * assignmentWeight * (maintenanceQuality / 100));
    return Math.floor(rawMaintenance * maintenanceFactor);
}

function computeStandardPriceJS(distance, flightTypeString, linkClassKey) {
    let remainDistance = distance;
    let price = 100.0;

    const currentFlightTypeKey = normalizeFlightTypeKey(flightTypeString);
    if (!currentFlightTypeKey || !FLIGHT_TYPE_LABELS[currentFlightTypeKey]) {
        console.error(`computeStandardPriceJS: Unknown flightTypeString: ${flightTypeString}. This might lead to incorrect price calculation.`);
    }

    for (const [bracketDistance, rate] of STANDARD_PRICE_BRACKETS) {
        if (remainDistance <= 0) {
            break;
        }
        if (bracketDistance >= remainDistance) {
            price += remainDistance * rate;
        } else {
            price += bracketDistance * rate;
        }
        remainDistance -= bracketDistance;
    }

    let priceAfterFlightType = price;
    switch (currentFlightTypeKey) {
        case 'SHORT_HAUL_INTERNATIONAL':
        case 'MEDIUM_HAUL_INTERNATIONAL':
        case 'LONG_HAUL_INTERNATIONAL':
            priceAfterFlightType = price * INTERNATIONAL_PRICE_MULTIPLIER;
            break;
        case 'SHORT_HAUL_INTERCONTINENTAL':
        case 'MEDIUM_HAUL_INTERCONTINENTAL':
        case 'LONG_HAUL_INTERCONTINENTAL':
        case 'ULTRA_LONG_HAUL_INTERCONTINENTAL':
            priceAfterFlightType = price * INTERCONTINENTAL_PRICE_MULTIPLIER;
            break;
        default:
            break;
    }

    const linkClassObj = LINK_CLASS_CONFIG[linkClassKey];
    let intermediatePrice;
    if (linkClassObj && typeof linkClassObj.priceMultiplier === 'number') {
        intermediatePrice = Math.floor(priceAfterFlightType * linkClassObj.priceMultiplier);
    } else {
        console.error(`computeStandardPriceJS: Invalid linkClassKey '${linkClassKey}' or missing priceMultiplier.`);
        intermediatePrice = Math.floor(priceAfterFlightType);
    }

    return Math.floor(intermediatePrice * 1.5);
}

function getLoyalistIncomeMultiplier(airport) {
    if (!airport || !Number.isFinite(airport.incomeLevel)) {
        return 1.0;
    }
    if (airport.incomeLevel < HIGH_INCOME_LEVEL) {
        return 1 + (2 * (HIGH_INCOME_LEVEL - airport.incomeLevel)) / HIGH_INCOME_LEVEL;
    }
    return 1.0;
}

function getActiveAirlineTargetSq() {
    const airline = getActiveAirline();
    if (!airline) {
        return 0;
    }
    if (Number.isFinite(airline.targetServiceQuality)) {
        return airline.targetServiceQuality;
    }
    return Number.isFinite(airline.serviceQuality) ? airline.serviceQuality : 0;
}

function getActiveAirlineMaintenanceQuality() {
    const airline = getActiveAirline();
    if (airline && Number.isFinite(airline.maintenanceQuality)) {
        return airline.maintenanceQuality;
    }
    return 100;
}

function reportAjaxError(jqXHR, textStatus, errorThrown) {
    console.error(JSON.stringify(jqXHR));
    console.error("AJAX error: " + textStatus + ' : ' + errorThrown);
    // throw errorThrown;
}

function _request(url, method = 'GET', data = undefined) {
    return new Promise((resolve, reject) => {
        $.ajax({
            url,
            type: method,
            contentType: 'application/json; charset=utf-8',
            data: data ? JSON.stringify(data) : data,
            dataType: 'json',
            success: resolve,
            error: (...args) => {
                reportAjaxError(...args);
                reject(...args);
            }
        })
    })
}

var cachedMaintenanceFactorState = { airlineId: null, cycle: null, factor: null, promise: null };
var originBreakdownCacheState = { airlineId: null, cycle: null, entries: new Map(), inFlight: new Map() };

const LINKS_TABLE_SORT_STORAGE_KEY = 'bac_links_table_sort_v1';
const AIRPLANE_MARKET_PREFS_STORAGE_KEY = 'bac_airplane_market_prefs_v1';

function safeLocalStorageGetJson(key, fallback = null) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) {
            return fallback;
        }
        return JSON.parse(raw);
    } catch (e) {
        return fallback;
    }
}

function safeLocalStorageSetJson(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
        // Ignore storage quota / private-mode errors
    }
}

function safeLocalStorageRemove(key) {
    try {
        localStorage.removeItem(key);
    } catch (e) {
        // Ignore storage errors
    }
}

async function runWithConcurrency(items, concurrency, worker, shouldContinue = () => true) {
    if (!Array.isArray(items) || items.length === 0) {
        return;
    }
    const maxWorkers = Math.max(1, Math.min(concurrency || 1, items.length));
    let nextIndex = 0;

    async function runWorker() {
        while (nextIndex < items.length && shouldContinue()) {
            const currentIndex = nextIndex++;
            await worker(items[currentIndex], currentIndex);
        }
    }

    const workers = [];
    for (let i = 0; i < maxWorkers; i++) {
        workers.push(runWorker());
    }
    await Promise.all(workers);
}

function invalidateAirlineCaches() {
    cachedFundingProjectionState = { airlineId: null, targetSq: null, cycle: null, value: null };
    cachedMaintenanceFactorState = { airlineId: null, cycle: null, factor: null, promise: null };
    originBreakdownCacheState = { airlineId: null, cycle: null, entries: new Map(), inFlight: new Map() };
}

function getCachedMaintenanceFactorSync() {
    const airline = getActiveAirline();
    if (!airline) {
        return 1.0;
    }
    if (cachedMaintenanceFactorState.airlineId === airline.id && Number.isFinite(cachedMaintenanceFactorState.factor)) {
        return cachedMaintenanceFactorState.factor;
    }
    return 1.0;
}

async function getMaintenanceFactor(airlineId) {
    if (!airlineId) {
        return 1.0;
    }
    const cycleKey = getCurrentCycle();
    if (
        cachedMaintenanceFactorState.airlineId === airlineId &&
        cachedMaintenanceFactorState.cycle === cycleKey &&
        Number.isFinite(cachedMaintenanceFactorState.factor)
    ) {
        return cachedMaintenanceFactorState.factor;
    }
    if (
        cachedMaintenanceFactorState.airlineId === airlineId &&
        cachedMaintenanceFactorState.cycle === cycleKey &&
        cachedMaintenanceFactorState.promise
    ) {
        return cachedMaintenanceFactorState.promise;
    }

    const requestPromise = _request(`airlines/${airlineId}/maintenance-factor`)
        .then(result => {
            const factor = result && Number.isFinite(result.factor) ? result.factor : 1.0;
            cachedMaintenanceFactorState = { airlineId, cycle: cycleKey, factor, promise: null };
            return factor;
        })
        .catch(error => {
            console.error('Failed to get airline maintenance factor. Defaulting to 1.0.', error);
            cachedMaintenanceFactorState = { airlineId, cycle: cycleKey, factor: 1.0, promise: null };
            return 1.0;
        });

    cachedMaintenanceFactorState = {
        airlineId,
        cycle: cycleKey,
        factor: cachedMaintenanceFactorState.airlineId === airlineId ? cachedMaintenanceFactorState.factor : null,
        promise: requestPromise,
    };
    return requestPromise;
}

function getFactorPercent(consumption, subType) {
    return (consumption.capacity[subType] > 0)
        ? parseInt(consumption.soldSeats[subType] / consumption.capacity[subType] * 100)
        : null;
}

function getLoadFactorsFor(consumption) {
    var factor = {};
    for (let key in consumption.capacity) {
        factor[key] = getFactorPercent(consumption, key) || '-';
    }
    return factor;
}

function _seekSubVal(val, ...subKeys) {
    if (subKeys.length === 0) {
        return val;
    }
    return _seekSubVal(val[subKeys[0]], ...subKeys.slice(1));
}

function averageFromSubKey(array, ...subKeys) {
    return array.map(obj => _seekSubVal(obj, ...subKeys)).reduce((sum, val) => sum += (val || 0), 0) / array.length;
}

function _populateDerivedFieldsOnLink(link, fundingProjection) {
    link.totalCapacity = link.capacity.economy + link.capacity.business + link.capacity.first
    link.totalCapacityHistory = link.capacityHistory.economy + link.capacityHistory.business + link.capacityHistory.first
    link.totalPassengers = link.passengers.economy + link.passengers.business + link.passengers.first
    link.totalLoadFactor = link.totalCapacityHistory > 0 ? Math.round(link.totalPassengers / link.totalCapacityHistory * 100) : 0
    var assignedModel
    if (link.assignedAirplanes && link.assignedAirplanes.length > 0) {
        assignedModel = link.assignedAirplanes[0].airplane.name
    } else {
        assignedModel = "-"
    }
    link.model = assignedModel //so this can be sorted

    // SQ Cost Calculation and Profit Adjustment (uses targetServiceQuality per AirlineSimulation.scala)
    const targetSq = getActiveAirlineTargetSq();
    if (fundingProjection && targetSq > 0) {
        const capacityForSq = (link.capacityHistory.total > 0) ? link.capacityHistory : link.capacity;
        const tempLinkForSq = { capacity: capacityForSq, distance: link.distance };
        link.sqCost = calculateSqCost(tempLinkForSq, fundingProjection, targetSq);
        link.profit -= link.sqCost;
    } else {
        link.sqCost = 0;
    }

    link.profitMarginPercent = link.revenue === 0
        ? 0
    : ((link.profit + link.revenue) / link.revenue) * 100;

    link.profitMargin = link.profitMarginPercent > 100
        ? link.profitMarginPercent - 100
    : (100 - link.profitMarginPercent) * -1;

    link.profitPerPax = link.totalPassengers === 0
        ? 0
    :link.profit / link.totalPassengers;

    link.profitPerFlight = link.frequency > 0 ? link.profit / link.frequency : 0;
    link.profitPerHour = link.duration > 0 ? link.profit / link.duration : 0;
    link.profitPerStaff = link.staffInfo && link.staffInfo.staffBreakdown.total > 0
        ? link.profit / link.staffInfo.staffBreakdown.total
        : 0;
}

function _getDefaultOriginBreakdown() {
    return {
        homeAirportPax: 0,
        destinationAirportPax: 0,
        homeTransitPax: 0,
        destinationTransitPax: 0,
        totalTransitPax: 0,
    };
}

function _sumRelatedLinkPassengers(relatedLinks) {
    if (!Array.isArray(relatedLinks)) {
        return 0;
    }

    return relatedLinks.reduce((sum, relatedLink) => {
        if (relatedLink && Number.isFinite(relatedLink.passenger)) {
            return sum + relatedLink.passenger;
        }

        return sum;
    }, 0);
}

function _getOriginBreakdownFromPassengerMap(passengerMap, linkId) {
    if (!passengerMap) {
        return _getDefaultOriginBreakdown();
    }

    let departurePax = 0;
    let arrivalPax = 0;
    let homeTransitPax = 0;
    let destinationTransitPax = 0;

    const relatedLinks = Array.isArray(passengerMap.relatedLinks) ? passengerMap.relatedLinks : [];
    for (let i = 0; i < relatedLinks.length; i++) {
        const linkGroup = relatedLinks[i];
        if (!Array.isArray(linkGroup) || linkGroup.length === 0 || linkGroup[0].linkId !== linkId) {
            continue;
        }

        departurePax = _sumRelatedLinkPassengers(linkGroup);
        homeTransitPax = i > 0 ? _sumRelatedLinkPassengers(relatedLinks[i - 1]) : 0;
        break;
    }

    const invertedRelatedLinks = Array.isArray(passengerMap.invertedRelatedLinks) ? passengerMap.invertedRelatedLinks : [];
    for (let i = 0; i < invertedRelatedLinks.length; i++) {
        const linkGroup = invertedRelatedLinks[i];
        if (!Array.isArray(linkGroup) || linkGroup.length === 0 || linkGroup[0].linkId !== linkId) {
            continue;
        }

        arrivalPax = _sumRelatedLinkPassengers(linkGroup);
        destinationTransitPax = i > 0 ? _sumRelatedLinkPassengers(invertedRelatedLinks[i - 1]) : 0;
        break;
    }

    return {
        homeAirportPax: departurePax - homeTransitPax,
        destinationAirportPax: arrivalPax - destinationTransitPax,
        homeTransitPax: homeTransitPax,
        destinationTransitPax: destinationTransitPax,
        totalTransitPax: homeTransitPax + destinationTransitPax,
    };
}

function _ensureOriginBreakdownCacheScope(airlineId) {
    const cycleKey = getCurrentCycle();
    if (originBreakdownCacheState.airlineId !== airlineId || originBreakdownCacheState.cycle !== cycleKey) {
        originBreakdownCacheState = {
            airlineId,
            cycle: cycleKey,
            entries: new Map(),
            inFlight: new Map(),
        };
    }
    return originBreakdownCacheState;
}

function _getCachedOriginBreakdownSync(airlineId, linkId) {
    const cache = _ensureOriginBreakdownCacheScope(airlineId);
    return cache.entries.has(linkId) ? cache.entries.get(linkId) : null;
}

async function _loadOriginBreakdownForLink(airlineId, linkId) {
    const cache = _ensureOriginBreakdownCacheScope(airlineId);
    if (cache.entries.has(linkId)) {
        return cache.entries.get(linkId);
    }
    if (cache.inFlight.has(linkId)) {
        return cache.inFlight.get(linkId);
    }

    const fetchPromise = _request(`airlines/${airlineId}/related-link-consumption/${linkId}?cycleDelta=0&economy=true&business=true&first=true`)
        .then(passengerMap => {
            const breakdown = _getOriginBreakdownFromPassengerMap(passengerMap, linkId);
            if (originBreakdownCacheState === cache) {
                cache.entries.set(linkId, breakdown);
                cache.inFlight.delete(linkId);
            }
            return breakdown;
        })
        .catch(error => {
            if (originBreakdownCacheState === cache) {
                cache.inFlight.delete(linkId);
            }
            throw error;
        });

    cache.inFlight.set(linkId, fetchPromise);
    return fetchPromise;
}

function _formatTransitCellContent(link) {
    if (link.transitPaxLoaded === false) {
        return {
            text: '…',
            title: 'Loading transit pax...',
        };
    }
    const transitPax = Number.isFinite(link.transitPax) ? link.transitPax : 0;
    const transitPaxPercent = link.totalPassengers > 0 ? ((transitPax / link.totalPassengers) * 100) : 0;
    const homeTransitPax = Number.isFinite(link.homeTransitPax) ? link.homeTransitPax : 0;
    const destinationTransitPax = Number.isFinite(link.destinationTransitPax) ? link.destinationTransitPax : 0;
    return {
        text: `${commaSeparateNumber(transitPax)} (${transitPaxPercent.toFixed(1)}%)`,
        title: `Transit pax ${commaSeparateNumber(transitPax)} (${transitPaxPercent.toFixed(1)}% of all pax) | H-T: ${commaSeparateNumber(homeTransitPax)} | D-T: ${commaSeparateNumber(destinationTransitPax)}`,
    };
}

function _getDefaultLinksTableColumnWidths() {
    // [tiers, from, to, model, dist, capacity, pax, transit, lf, sf, revenue, profit, gain, $/pax, $/flight, $/hour, $/staff]
    // Explicitly kept symmetric for readability: From/To are equal, LF/SF are equal.
    return [2, 8, 8, 7, 6, 10, 5, 6, 5, 5, 8, 7, 5, 5, 4, 4, 5];
}


function getAirportText(city, airportCode) {
    if (city) {
        return city + " (" + airportCode + ")"
    } else {
        return airportCode
    }
}

function plotHistory(linkConsumptions) {
    plotLinkCharts(linkConsumptions)
    $("#linkHistoryDetails").show()
}

function getShortModelName(airplaneName) {
    var sections = airplaneName.trim().split(' ').slice(1);

    return sections
        .map(str => (str.includes('-')
                     || str.length < 4
                     || /^[A-Z0-9\-]+[a-z]{0,4}$/.test(str))
             ? str
             : str[0].toUpperCase())
        .join(' ');
}

function getStyleFromTier(tier) {
    const stylesFromGoodToBad = [
        'color:#29FF66;',
        'color:#5AB874;',
        'color:inherit;',

        'color:#FA8282;',
        //'color:#FF3D3D;',
        //'color:#B30E0E;text-shadow:0px 0px 2px #CCC;',

        'color:#FF6969;',
        'color:#FF3D3D;font-weight: bold;',
        // 'color:#FF3D3D;text-decoration:underline',
    ];


    return stylesFromGoodToBad[tier];
}

function getTierFromPercent(val, min = 0, max = 100) {
    var availableRange = max - min;
    var ranges = [
        .95,
        .80,
        .75,
        .6,
        .5
    ].map(multiplier => (availableRange * multiplier) + min);

    var tier;
    if (val > ranges[0]) {
        return 0;
    } else if (val > ranges[1]) {
        return 1;
    } else if (val > ranges[2]) {
        return 2;
    } else if (val > ranges[3]) {
        return 3;
    } else if (val > ranges[4]) {
        return 4;
    }

    return 5;
}

var cachedFundingProjectionState = { airlineId: null, targetSq: null, cycle: null, value: null };

/**
 * Fetches the airline's total SQ cost projection.
 * Caches the result per airline, target SQ, and cycle to avoid stale values or repeated API calls.
 * @param {number} airlineId The ID of the active airline.
 * @returns {Promise<number>} The funding projection amount.
 */
async function getFundingProjection(airlineId) {
    const targetSq = getActiveAirlineTargetSq();
    const cycleKey = getCurrentCycle();

    if (
        cachedFundingProjectionState.airlineId === airlineId &&
        cachedFundingProjectionState.targetSq === targetSq &&
        cachedFundingProjectionState.cycle === cycleKey &&
        cachedFundingProjectionState.value !== null
    ) {
        return cachedFundingProjectionState.value;
    }

    try {
        const result = await _request(`airlines/${airlineId}/service-funding-projection`);
        cachedFundingProjectionState = {
            airlineId,
            targetSq,
            cycle: cycleKey,
            value: result.fundingProjection,
        };
    } catch (e) {
        console.error("Failed to get airline SQ quality. SQ Cost will be 0.", e);
        cachedFundingProjectionState = {
            airlineId,
            targetSq,
            cycle: cycleKey,
            value: 0,
        };
    }
    return cachedFundingProjectionState.value;
}

/**
 * Calculates the marginal Service Quality (SQ) cost for a specific link.
 * Matches AirlineSimulation.getServiceFunding in patsonluk/airline:
 *   Math.pow(targetQuality / 40, 2.5) * (passengerMileCapacity / 4000) * 30
 * @param {object} link The link object, must contain capacity and distance properties.
 * @param {number} fundingProjection The total projected funding for the airline.
 * @param {number} targetSq The target service quality level set by the airline (0-100).
 * @returns {number} The calculated SQ cost for the link.
 */
function calculateSqCost(link, fundingProjection, targetSq) {
    if (!fundingProjection || !targetSq || !link.capacity || !link.distance) {
        return 0;
    }

    const ecoEquivalentTotalCapacity = Math.floor(
        (link.capacity.economy || 0) +
        ((link.capacity.business || 0) * LINK_CLASS_CONFIG.BUSINESS.spaceMultiplier) +
        ((link.capacity.first || 0) * LINK_CLASS_CONFIG.FIRST.spaceMultiplier)
    );
    if (ecoEquivalentTotalCapacity <= 0) {
        return 0;
    }

    const linkPassengerMileFreq = ecoEquivalentTotalCapacity * link.distance;
    const qualityComponent = Math.pow(targetSq / 40, 2.5);
    if (qualityComponent <= 0) {
        return 0;
    }

    return Math.round(qualityComponent * (linkPassengerMileFreq / 4000) * 30);
}


async function loadCompetitionForLink(airlineId, link) {
    const linkConsumptions = await _request(`airports/${link.fromAirportId}/to/${link.toAirportId}`);

    $("#linkCompetitons .data-row").remove()
    $.each(linkConsumptions, function(index, linkConsumption) {
        var row = $("<div class='table-row data-row clickable' onclick='showRivalsCanvas(" + linkConsumption.airlineId + ")' data-link='rival'><div style='display: table-cell;'>" + linkConsumption.airlineName
                + "</div><div style='display: table-cell;'>" + toLinkClassValueString(linkConsumption.price, "$")
                + "</div><div style='display: table-cell; text-align: right;'>" + toLinkClassValueString(linkConsumption.capacity)
                + "</div><div style='display: table-cell; text-align: right;'>" + linkConsumption.quality
                + "</div><div style='display: table-cell; text-align: right;'>" + linkConsumption.frequency + "</div></div>")

        if (linkConsumption.airlineId == airlineId) {
            $("#linkCompetitons .table-header").after(row) //self is always on top
        } else {
            $("#linkCompetitons").append(row)
        }

    })

    if (typeof populateNavigation === 'function') {
        populateNavigation($('#linkCompetitons'));
    }

    if ($("#linkCompetitons .data-row").length == 0) {
        $("#linkCompetitons").append("<div class='table-row data-row'><div style='display: table-cell;'>-</div><div style='display: table-cell;'>-</div><div style='display: table-cell;'>-</div><div style='display: table-cell;'>-</div><div style='display: table-cell;'>-</div></div>")
    }

    $("#linkCompetitons").show()

    assignAirlineColors(linkConsumptions, "airlineId")
    plotPie(linkConsumptions, null, $("#linkCompetitionsPie"), "airlineName", "soldSeats")

    return linkConsumptions;
}

function _isFullPax(link, key) {
    return link.passengers[key] === link.capacity[key];
}

function _getPricesFor(link) {
    var linkPrices = {};
    for (var key in link.price) {
        if (key === 'total') continue;

        linkPrices[key] = link.price[key] - 5;
        // linkPrices[key] = link.price[key] - (_isFullPax(link, key) ? 0 : 5);
    }

    return linkPrices;
}

async function _doAutomaticPriceUpdateFor(link) {
    var priceUpdate = {
        fromAirportId: link.fromAirportId,
        toAirportId: link.toAirportId,
        assignedDelegates: 0,
        airplanes: {},
        airlineId: link.assignedAirplanes[0].airplane.ownerId,
        price: _getPricesFor(link),
        model: link.assignedAirplanes[0].airplane.modelId,
        rawQuality: link.rawQuality
    }

    for (var p of link.assignedAirplanes) {
        if (!p.frequency) continue;

        priceUpdate.airplanes[p.airplane.id] = p.frequency;
    }

    const updateResult = await _request(`/airlines/${priceUpdate.airlineId}/links`, 'PUT', priceUpdate);

}

//load history
async function loadHistoryForLink(airlineId, linkId, cycleCount, link) {
    const fundingProjection = await getFundingProjection(airlineId);
    const linkHistory = await _request(`airlines/${airlineId}/link-consumptions/${linkId}?cycleCount=${cycleCount}`);

    if (jQuery.isEmptyObject(linkHistory)) {
        document.querySelectorAll('#linkHistoryDetails > div > .value').forEach((a) => a.textContent = "-")

        disableButton($("#linkDetails .button.viewLinkHistory"), "Passenger Map is not yet available for this route - please wait for the simulation (time estimation on top left of the screen).")
        disableButton($("#linkDetails .button.viewLinkComposition"), "Passenger Survey is not yet available for this route - please wait for the simulation (time estimation on top left of the screen).")
        disableButton($("#linkDetails .button.viewLinkEvent"), "Event history is not yet available for this route - please wait for the simulation (time estimation on top left of the screen).")

        plotHistory(linkHistory);
        return;
    }


    if (!$("#linkAverageLoadFactor").length) {
        $("#linkLoadFactor").parent().after(`<div class="table-row" style="color:#999">
            <div class="label" style="color:#999"><h5>Avg. Load Factor:</h5></div>
            <div class="value" id="linkAverageLoadFactor"></div>
        </div>`)
    }

    if (!$("#linkAverageProfit").length) {
        $("#linkProfit").parent().after(`<div class="table-row" style="color:#999">
            <div class="label" style="color:#999"><h5>Avg. Profit:</h5></div>
            <div class="value" id="linkAverageProfit"></div>
        </div>`)
    }

    const averageCapacity = {
            economy: averageFromSubKey(linkHistory, 'capacity', 'economy'),
            business: averageFromSubKey(linkHistory, 'capacity', 'business'),
            first: averageFromSubKey(linkHistory, 'capacity', 'first'),
        }

    const averageLoadFactor = getLoadFactorsFor({
        soldSeats: {
            economy: averageFromSubKey(linkHistory, 'soldSeats', 'economy'),
            business: averageFromSubKey(linkHistory, 'soldSeats', 'business'),
            first: averageFromSubKey(linkHistory, 'soldSeats', 'first'),
        },
        capacity: averageCapacity
    });

    var latestLinkData = linkHistory[0]

    // SQ Cost calculation and display (uses targetServiceQuality per AirlineSimulation.scala)
    let sqCost = 0;
    let averageSqCost = 0;
    const targetSq = getActiveAirlineTargetSq();
    if (fundingProjection && targetSq > 0) {
        const tempLinkForSq = { capacity: latestLinkData.capacity, distance: link.distance };
        sqCost = calculateSqCost(tempLinkForSq, fundingProjection, targetSq);
        const averageTempLinkForSq = { capacity: averageCapacity, distance: link.distance };
        averageSqCost = calculateSqCost(averageTempLinkForSq, fundingProjection, targetSq);
    }

    if (!$("#linkSqCost").length) {
        $("#linkServiceSupplies").parent().after(`<div class="table-row">
            <div class="label"><h5>SQ Cost:</h5></div>
            <div class="value" id="linkSqCost"></div>
        </div>`);
    }
    $("#linkSqCost").text('$' + commaSeparateNumber(sqCost));

    // Adjust profit
    latestLinkData.profit -= sqCost;

    $("#linkHistoryPrice").text(toLinkClassValueString(latestLinkData.price, "$"))
    $("#linkHistoryCapacity").text(toLinkClassValueString(latestLinkData.capacity))

    if (latestLinkData.totalLoadFactor !== 100) {
        let originalLink = link;
        $("#doAutomaticPriceUpdate").off("click.bac").on("click.bac", () => {
            _doAutomaticPriceUpdateFor(originalLink);
        });

        $("#doAutomaticPriceUpdate").show();
    } else {
        $("#doAutomaticPriceUpdate").off("click.bac").hide();
    }

    $("#linkLoadFactor").text(toLinkClassValueString(getLoadFactorsFor(latestLinkData), "", "%"))
    $("#linkAverageLoadFactor").text(toLinkClassValueString(averageLoadFactor, "", "%"))

    const dollarValuesByElementId = {
        linkProfit: latestLinkData.profit,
        linkAverageProfit: Math.round(averageFromSubKey(linkHistory, 'profit') - averageSqCost),
        linkRevenue: latestLinkData.revenue,
        linkFuelCost: latestLinkData.fuelCost,
        linkCrewCost: latestLinkData.crewCost,
        linkAirportFees: latestLinkData.airportFees,
        linkDepreciation: latestLinkData.depreciation,
        linkCompensation: latestLinkData.delayCompensation,
        linkLoungeCost: latestLinkData.loungeCost,
        linkServiceSupplies: latestLinkData.inflightCost,
        linkMaintenance: latestLinkData.maintenanceCost,
    };

    for (const elementId in dollarValuesByElementId) {
        $('#'+elementId).text('$' + commaSeparateNumber(dollarValuesByElementId[elementId]));
    }

    if (latestLinkData.minorDelayCount == 0 && latestLinkData.majorDelayCount == 0) {
        $("#linkDelays").removeClass("warning")
        $("#linkDelays").text("-")
    } else {
        $("#linkDelays").addClass("warning")
        $("#linkDelays").text(latestLinkData.minorDelayCount + " minor " + latestLinkData.majorDelayCount + " major")
    }

    if (latestLinkData.cancellationCount == 0) {
        $("#linkCancellations").removeClass("warning")
        $("#linkCancellations").text("-")
    } else {
        $("#linkCancellations").addClass("warning")
        $("#linkCancellations").text(latestLinkData.cancellationCount)
    }
    enableButton($("#linkDetails .button.viewLinkHistory"))
    enableButton($("#linkDetails .button.viewLinkComposition"))
    enableButton($("#linkDetails .button.viewLinkEvent"))

    plotHistory(linkHistory);

    $('#linkEventChart').data('linkConsumptions', linkHistory);
    return linkHistory;
}

async function loadLinkSurvey(airlineId, link) {
    if (!$("#paxOrigin").length) {
        $("#linkProfit").parent().before(`<div class="table-row">
        <div class="label">
        <h5>Origin (H/T/D/T):
        <div class="tooltip">
<img src="/assets/images/icons/information.png">
<span class="tooltiptext below" style="white-space: nowrap;">H: Pax from home airport<br>T: Transit pax going through home airport<br>D: Pax from destination airport<br>T: Transit pax going through destination airport
<br></span>
</div>
        </h5>
        </div>
        <div class="value" id="paxOrigin"></div>
    </div>`);
    };
    if (!$("#paxType").length) {
        $("#paxOrigin").parent().after(`<div class="table-row">
        <div class="label">
        <h5>Type (B/S/L):
        <div class="tooltip">
<img src="/assets/images/icons/information.png">
<span class="tooltiptext below" style="white-space: nowrap;">B: Budget &amp; Carefree pax (Cares about price)<br>S: Swift pax (Cares about frequency &amp; speed)<br>L: Comprehensive + Brand Conscious + Elite pax (Cares about quality &amp; loyalty)<br>L pax convert loyalists at 100% rate vs 30% for B and S pax<br>Check the survey button for more info on pax types
<br></span>
</div>
        </h5>
        </div>
        <div class="value" id="paxType"></div>
    </div>`);
    };
    if (!$("#newLoyalists").length) {
        $("#paxType").parent().after(`<div class="table-row">
        <div class="label">
        <h5>New Loyalists (B/S/L):
        </h5>
        <div class="tooltip">
<img src="/assets/images/icons/information.png">
<span class="tooltiptext below" style="white-space: nowrap;">Estimated new loyalists your airline gains from this route<br>Includes airport low-income conversion boost (up to 3x) weighted by H/D pax<br>Assumes direct flights; conversion rate is reduced for transit pax<br>Budget, Carefree, and Swift pax convert loyalists at 30% of regular rate
<br></span>
</div>
        </div>
        <div class="value" id="newLoyalists"></div>
    </div>`);
    };
    $("#paxOrigin").text(``);
    $("#paxType").text(``);
    $("#newLoyalists").text(``);
    const survey = await _request(`airlines/${airlineId}/link-composition/${link.id}`);
    const originBreakdown = await _loadOriginBreakdownForLink(airlineId, link.id);
    var homeAirportPax = originBreakdown.homeAirportPax;
    var destinationAirportPax = originBreakdown.destinationAirportPax;
    var homeTransitPax = originBreakdown.homeTransitPax;
    var destinationTransitPax = originBreakdown.destinationTransitPax;

    // Match preferenceSatisfaction by title rather than array index (unordered server maps)
    const satisfactionByTitle = {};
    if (Array.isArray(survey.preferenceSatisfaction)) {
        for (const entry of survey.preferenceSatisfaction) {
            if (entry && entry.title) {
                satisfactionByTitle[entry.title] = entry.satisfaction;
            }
        }
    }

    // Weight airport low-income loyalist multiplier (AirportSimulation.scala:222-225) across H & D pax
    let incomeMultiplier = 1.0;
    if (typeof airports !== 'undefined' && Array.isArray(airports)) {
        const fromAp = airports.find(a => a.id == link.fromAirportId);
        const toAp = airports.find(a => a.id == link.toAirportId);
        const fromMult = getLoyalistIncomeMultiplier(fromAp);
        const toMult = getLoyalistIncomeMultiplier(toAp);
        const directPaxTotal = Math.max(0, homeAirportPax) + Math.max(0, destinationAirportPax);
        if (directPaxTotal > 0) {
            incomeMultiplier = (Math.max(0, homeAirportPax) * fromMult + Math.max(0, destinationAirportPax) * toMult) / directPaxTotal;
        } else if (fromAp && toAp) {
            incomeMultiplier = (fromMult + toMult) / 2;
        }
    }

    var cheapPax = 0;
    var swiftPax = 0;
    var loyalistPax = 0;
    var cheapNewLoyalists = 0;
    var swiftNewLoyalists = 0;
    var loyalNewLoyalists = 0;

    const preferenceTypes = Array.isArray(survey.preferenceType) ? survey.preferenceType : [];
    for (let i = 0; i < preferenceTypes.length; i++) {
        const pref = preferenceTypes[i];
        if (!pref) continue;
        const count = pref.passengerCount || 0;
        const satisfaction = Number.isFinite(satisfactionByTitle[pref.title])
            ? satisfactionByTitle[pref.title]
            : (survey.preferenceSatisfaction && survey.preferenceSatisfaction[i] ? survey.preferenceSatisfaction[i].satisfaction : 0);
        const satFactor = Math.max((satisfaction - 0.6) * 2.5, 0) * incomeMultiplier;

        if (pref.title === "Budget" || pref.title === "Carefree" || pref.title === "Simple") {
            cheapPax += count;
            cheapNewLoyalists += Math.floor(count * 0.3 * satFactor);
        } else if (pref.title === "Swift") {
            swiftPax += count;
            swiftNewLoyalists += Math.floor(count * 0.3 * satFactor);
        } else if (pref.title === "Comprehensive" || pref.title === "Brand Conscious" || pref.title === "Elite") {
            loyalistPax += count;
            loyalNewLoyalists += Math.floor(count * satFactor);
        }
    }
    $("#paxOrigin").text(`${homeAirportPax}/${homeTransitPax}/${destinationAirportPax}/${destinationTransitPax}`);
    $("#paxType").text(`${cheapPax}/${swiftPax}/${loyalistPax}`);
    $("#newLoyalists").text(`${cheapNewLoyalists}/${swiftNewLoyalists}/${loyalNewLoyalists}`);
}

let lastPlotUnit;
unsafeWindow._getPlotUnit = function _getPlotUnit() {
    let checkedElem = $('#linkDetails fieldset .switch input:checked')[0];

    if (!checkedElem && lastPlotUnit) {
        return lastPlotUnit;
    }

    return lastPlotUnit = unsafeWindow.plotUnitEnum[checkedElem ? $(checkedElem).val().toUpperCase() : 'MONTH']
}

unsafeWindow.loadLink = async function loadLink(airlineId, linkId) {
    const link = await _request(`airlines/${airlineId}/links/${linkId}`)

    $('#linkEventModal').data('link', link)
    $("#linkFromAirport").attr("onclick", "showAirportDetails(" + link.fromAirportId + ")").html(getCountryFlagImg(link.fromCountryCode) + getAirportText(link.fromAirportCity, link.fromAirportCode))
    $("#linkToAirport").attr("onclick", "showAirportDetails(" + link.toAirportId + ")").html(getCountryFlagImg(link.toCountryCode) + getAirportText(link.toAirportCity, link.toAirportCode))
    $("#linkFlightCode").text(link.flightCode)
    if (link.assignedAirplanes && link.assignedAirplanes.length > 0) {
        $('#linkAirplaneModel').text(link.assignedAirplanes[0].airplane.name + "(" + link.assignedAirplanes.length + ")")
    } else {
        $('#linkAirplaneModel').text("-")
    }
    $("#linkCurrentPrice").text(toLinkClassValueString(link.price, "$"))
    $("#linkDistance").text(link.distance + " km (" + link.flightType + ")")
    $("#linkQuality").html(getGradeStarsImgs(Math.round(link.computedQuality / 10)) + link.computedQuality)
    $("#linkCurrentCapacity").text(toLinkClassValueString(link.capacity))
    if (link.future) {
        $("#linkCurrentDetails .future .capacity").text(toLinkClassValueString(link.future.capacity))
        $("#linkCurrentDetails .future").show()
    } else {
        $("#linkCurrentDetails .future").hide()
    }
    $("#linkCurrentDetails").show()

    $("#linkToAirportId").val(link.toAirportId)
    $("#linkFromAirportId").val(link.fromAirportId)

    const plotUnit = _getPlotUnit();
    const cycleCount = plotUnit.maxWeek;

    const [
        linkCompetition,
        linkHistory,
        linkSurvey,
    ] = await Promise.all([
        loadCompetitionForLink(airlineId, link),
        loadHistoryForLink(airlineId, linkId, cycleCount, link),
        loadLinkSurvey(airlineId, link),
    ])

    var explicitlySelectedModelId = $("#planLinkModelSelect").data('explicitId')
    const assignedModelId = link.modelId
    var selectedModelId
    if (explicitlySelectedModelId) {
        selectedModelId = explicitlySelectedModelId;
    } else {
        selectedModelId = assignedModelId
    }

    if (Object.values(loadedModelsById).length == 0) loadAirplaneModels();
    const fromAirport = airports.find(a => a.id == link.fromAirportId)
    const toAirport = airports.find(a => a.id == link.toAirportId)
    const minRunway = Math.min(fromAirport.runwayLength, toAirport.runwayLength)

    link.fromAirport = fromAirport
    link.toAirport = toAirport
    $("#detailsPanel").data(link)

    var arrayModels = Object.values(loadedModelsById)
    $.each(arrayModels, function(key, modelPlanLinkInfo) {
        if (modelPlanLinkInfo.id == selectedModelId) {
            modelPlanLinkInfo.owned = true
        } else {
            modelPlanLinkInfo.owned = false
        }
    })
    arrayModels = sortPreserveOrder(arrayModels, "owned", false)

    $("#viewLinkModelSelect").children('option').remove()
    $.each(arrayModels, function(id, model) {
        var modelId = model.id
        var modelname = model.name
        if (model.range >= link.distance && model.runwayRequirement <= minRunway) {
            let flightDuration = calcFlightTime(model, link.distance);
            let maxFlightMinutes = 4 * 24 * 60;
            let frequency = Math.floor(maxFlightMinutes / ((flightDuration + model.turnaroundTime) * 2));
            var option = $("<option></option>").attr("value", modelId).text(modelname + " (" + frequency + ")");
            option.appendTo($("#viewLinkModelSelect"));
            if (selectedModelId == modelId) {
                option.prop("selected", true);
                option.addClass("highlight-text");
                linkUpdateModelInfo(modelId);
            }
        }
    });

    $("#viewLinkModelSelect").show()
    setActiveDiv($("#extendedPanel #airplaneModelDetails"))

    return {
        link,
        linkCompetition,
        linkHistory,
        linkSurvey,
    };
}

const _editLink = unsafeWindow.editLink
unsafeWindow.editLink = function editLink(linkId) {
    $("#viewLinkModelSelect").hide()
    _editLink(linkId)
}

const _cancelPlanLink = unsafeWindow.cancelPlanLink;
unsafeWindow.cancelPlanLink = function cancelPlanLink() {
    _cancelPlanLink(); // Call original function first
    if (!tempPath) { // Logic from Script 2: if we are cancelling an *edit* (not a new link)
        const viewSelect = document.querySelector("#viewLinkModelSelect");
        const planSelect = document.querySelector("#planLinkModelSelect");
        if (viewSelect && viewSelect.selectedOptions.length > 0) {
            viewSelect.selectedOptions[0].selected = false;
        }
        if (viewSelect && planSelect && planSelect.selectedOptions.length > 0) {
            const targetValue = planSelect.selectedOptions[0].value;
            const matchingOption = $(viewSelect.options).filter(function(i, option) {
                return option.value == targetValue;
            })[0];
            if (matchingOption) {
                matchingOption.selected = true;
            }
        }
        $("#viewLinkModelSelect").show()
        setActiveDiv($('#linkDetails'))
    }
}


function commaSeparateNumberForLinks(val) {
    const over1k = val > 1000 || val < -1000;
    const isNegative = (val < 0);

    if (val !== 0) {
        const withDecimal = Math.abs(over1k ? val / 1000 : val);
        const remainderTenths = Math.round((withDecimal % 1) * 10) / 10;
        val = Math.floor(withDecimal) + remainderTenths;

        while (/(\d+)(\d{3})/.test(val.toString())) {
            val = val.toString().replace(/(\d+)(\d{3})/, '$1'+','+'$2');
        }
    }

    const valWithSuffix = over1k ? val + 'k' : val;

    return isNegative ? '(' + valWithSuffix + ')' : valWithSuffix;
}

// Keep the game's built-in wall-clock updateTime; only wrap onMessage to invalidate caches on new cycles.
const _origOnMessage = unsafeWindow.onMessage;
if (typeof _origOnMessage === 'function') {
    unsafeWindow.onMessage = function onMessage(evt) {
        try {
            const json = JSON.parse(evt.data);
            if (json && json.messageType === 'cycleCompleted') {
                invalidateAirlineCaches();
            }
        } catch (e) {
            // Ignore non-JSON frames and let original handler process them
        }
        return _origOnMessage.apply(this, arguments);
    };
}

function launch(){

    unsafeWindow.plotUnitEnum = {
        "WEEK": {
            "value": 4,
            "maxWeek": 28,
            "weeksPerMark": 1,
            "maxMark": 28
        },
        "MONTH": {
            "value": 1,
            "maxWeek": 104,
            "weeksPerMark": 4,
            "maxMark": 28
        },
        "QUARTER": {
            "value": 2,
            "maxWeek": 168,
            "weeksPerMark": 12,
            "maxMark": 28
        },
        "YEAR": {
            "value": 3,
            "maxWeek": 300,
            "weeksPerMark": 52,
            "maxMark": 28
        }
    }

    unsafeWindow.commaSeparateNumberForLinks = commaSeparateNumberForLinks;

    var cachedTotalsById = unsafeWindow.cachedTotalsById = {};
    unsafeWindow.cachedTotalsById = cachedTotalsById;

    unsafeWindow.loadAirplaneModelStats = async function loadAirplaneModelStats(modelInfo, opts = {}) {
        var url
        var favoriteIcon = $("#airplaneModelDetail .favorite")
        var model = loadedModelsById[modelInfo.id]
        if (activeAirline) {
            url = "airlines/" + activeAirline.id + "/airplanes/model/" + model.id + "/stats",
            favoriteIcon.show()
        } else {
            url = "airplane-models/" + model.id + "/stats"
            favoriteIcon.hide()
        }

        if (opts && opts.totalOnly && Number.isFinite(model.in_use) && model.in_use >= 0) {
            modelInfo.in_use = model.in_use;
            return;
        }

        if (opts && opts.totalOnly && cachedTotalsById[model.id] !== undefined) {
            model.in_use = cachedTotalsById[model.id];
            modelInfo.in_use = cachedTotalsById[model.id];
            return;
        }

        const stats = await _request(url);

        if (opts && opts.totalOnly) {
            cachedTotalsById[model.id] = model.in_use = modelInfo.in_use = stats.total;
            return;
        }

        updateTopOperatorsTable(stats)
        $('#airplaneCanvas .total').text(stats.total)

        cachedTotalsById[model.id] = model.in_use = modelInfo.in_use = stats.total;

        if (stats.favorite === undefined) {
            return;
        }

        favoriteIcon.off() //remove all listeners

        if (stats.favorite.rejection) {
            $("#setFavoriteModal").data("rejection", stats.favorite.rejection)
        } else {
            $("#setFavoriteModal").removeData("rejection")
        }

        if (modelInfo.isFavorite) {
            favoriteIcon.attr("src", "assets/images/icons/heart.png")
            $("#setFavoriteModal").data("rejection", "This is already the Favorite")
        } else {
            favoriteIcon.attr("src", "assets/images/icons/heart-empty.png")
        }

        $("#setFavoriteModal").data("model", model)
    }

    unsafeWindow.updateCustomLinkTableHeader = function updateCustomLinkTableHeader(widths, selectedSortProperty, selectedSortOrder) {
        if ($('#linksTableSortHeader').children().length === 18) {
            return;
        }

        const columnWidths = (Array.isArray(widths) && widths.length === 17)
            ? widths
            : _getDefaultLinksTableColumnWidths();
        const previousSelectedHeader = $('#linksTableSortHeader .cell.selected').first();
        const savedSort = safeLocalStorageGetJson(LINKS_TABLE_SORT_STORAGE_KEY, null);
        const sortProperty = selectedSortProperty || (savedSort && savedSort.sortProperty) || previousSelectedHeader.data('sort-property') || 'profit';
        const sortOrder = selectedSortOrder || (savedSort && savedSort.sortOrder) || previousSelectedHeader.data('sort-order') || 'descending';

        $('#linksCanvas .mainPanel').css({width: MAIN_PANEL_WIDTH});
        $('#linksCanvas .sidePanel').css({width: SIDE_PANEL_WIDTH});

        $('#canvas .mainPanel').css({width: MAIN_PANEL_WIDTH});
        $('#canvas .sidePanel').css({width: SIDE_PANEL_WIDTH});

        const width = index => `${columnWidths[index].toFixed(2)}%`;

        $('#linksTableSortHeader').html(`
            <div class="cell clickable" style="width: ${width(0)}" data-sort-property="tiersRank" data-sort-order="descending" onclick="toggleLinksTableSortOrder($(this))" title="Aggregated Rank">#</div>
            <div class="cell clickable" style="width: ${width(1)}" data-sort-property="fromAirportCode" data-sort-order="descending" onclick="toggleLinksTableSortOrder($(this))">From</div>
            <div class="cell clickable" style="width: 0%" data-sort-property="lastUpdate" data-sort-order="ascending" id="hiddenLinkSortBy"></div> <!--hidden column for last update (cannot be first otherwise the left round corner would not work -->
            <div class="cell clickable" style="width: ${width(2)}" data-sort-property="toAirportCode" data-sort-order="descending" onclick="toggleLinksTableSortOrder($(this))">To</div>
            <div class="cell clickable" style="width: ${width(3)}" data-sort-property="model" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))">Model</div>
            <div class="cell clickable" style="width: ${width(4)}" align="right" data-sort-property="distance" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))">Dist.</div>
            <div class="cell clickable" style="width: ${width(5)}" align="right" data-sort-property="totalCapacity" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))">Capacity (Freq.)</div>
            <div class="cell clickable" style="width: ${width(6)}" align="right" data-sort-property="totalPassengers" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))">Pax</div>
            <div class="cell clickable" style="width: ${width(7)}" align="right" data-sort-property="transitPax" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))" title="Transit Pax (Home T + Destination T) and % of all pax">Transit Pax</div>
            <div class="cell clickable" style="width: ${width(8)}" align="right" data-sort-property="totalLoadFactor" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))" title="Load Factor">LF</div>
            <div class="cell clickable" style="width: ${width(9)}" align="right" data-sort-property="satisfaction" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))" title="Satisfaction Factor">SF</div>
            <div class="cell clickable" style="width: ${width(10)}" align="right" data-sort-property="revenue" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))">Revenue</div>
            <div class="cell clickable" style="width: ${width(11)}" align="right" data-sort-property="profit" data-sort-order="descending" onclick="toggleLinksTableSortOrder($(this))">Profit</div>
            <div class="cell clickable" style="width: ${width(12)}" align="right" data-sort-property="profitMargin" title="Profit Margin" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))">Gain</div>
            <div class="cell clickable" style="width: ${width(13)}" align="right" data-sort-property="profitPerPax" title="Profit PerPax" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))">$/🧍</div>
            <div class="cell clickable" style="width: ${width(14)}" align="right" data-sort-property="profitPerFlight" title="Profit Per Flight" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))">$/✈</div>
            <div class="cell clickable" style="width: ${width(15)}" align="right" data-sort-property="profitPerHour" title="Profit Per Hour" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))">$/⏲</div>
            <div class="cell clickable" style="width: ${width(16)}" align="right" data-sort-property="profitPerStaff" title="Profit Per Staff" data-sort-order="ascending" onclick="toggleLinksTableSortOrder($(this))">$/👨‍💼</div>
        `);

        $('#linksTable .table-header').html(`
            <div class="cell" style="width: ${width(0)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(1)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(2)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(3)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(4)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(5)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(6)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(7)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(8)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(9)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(10)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(11)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(12)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(13)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(14)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(15)}; border-bottom: none;"></div>
            <div class="cell" style="width: ${width(16)}; border-bottom: none;"></div>
        `);

        const selectedHeader = $('#linksTableSortHeader .cell').filter(function() {
            return $(this).data('sort-property') === sortProperty;
        }).first();
        if (selectedHeader.length) {
            selectedHeader.addClass('selected');
            selectedHeader.data('sort-order', sortOrder);
            selectedHeader.attr('data-sort-order', sortOrder);
        }
    }

    let linksTableLoadToken = 0;

    function _updateTransitCellInDom(link) {
        const $cell = $(`#linksCanvas #linksTable .table-row[data-link-id="${link.id}"] .bac-transit-cell`);
        if (!$cell.length) {
            return;
        }
        const transitDisplay = _formatTransitCellContent(link);
        $cell.text(transitDisplay.text).attr('title', transitDisplay.title);
    }

    unsafeWindow.loadLinksTable = async function loadLinksTable() {
        const loadToken = ++linksTableLoadToken;
        const airlineId = activeAirline.id;

        const [fundingProjection, links] = await Promise.all([
            getFundingProjection(airlineId),
            _request(`airlines/${airlineId}/links-details`),
        ]);

        if (loadToken !== linksTableLoadToken) {
            return;
        }

        const linksNeedingTransit = [];

        for (const link of links) {
            link.staffInfo = {
                staffBreakdown: calculateOfficeStaffBreakdown(
                    link.fromAirportId,
                    link.flightType,
                    link.frequency,
                    link.capacity.total,
                    activeAirline
                ),
            };
            _populateDerivedFieldsOnLink(link, fundingProjection);

            const cachedOrigin = _getCachedOriginBreakdownSync(airlineId, link.id);
            if (cachedOrigin) {
                link.homeTransitPax = cachedOrigin.homeTransitPax;
                link.destinationTransitPax = cachedOrigin.destinationTransitPax;
                link.transitPax = cachedOrigin.totalTransitPax;
                link.transitPaxLoaded = true;
            } else if (link.totalPassengers <= 0) {
                link.homeTransitPax = 0;
                link.destinationTransitPax = 0;
                link.transitPax = 0;
                link.transitPaxLoaded = true;
            } else {
                link.homeTransitPax = 0;
                link.destinationTransitPax = 0;
                link.transitPax = 0;
                link.transitPaxLoaded = false;
                linksNeedingTransit.push(link);
            }
        }

        _updateChartOptionsIfNeeded();
        unsafeWindow.updateCustomLinkTableHeader();
        updateLoadedLinks(links);

        var selectedSortHeader = $('#linksTableSortHeader .cell.selected');
        unsafeWindow.updateLinksTable(
            selectedSortHeader.data('sort-property') || 'profit',
            selectedSortHeader.data('sort-order') || 'descending'
        );

        if (linksNeedingTransit.length === 0) {
            return;
        }

        // Progressively hydrate uncached Transit Pax with bounded concurrency and cycle-scoped caching
        runWithConcurrency(
            linksNeedingTransit,
            TRANSIT_PAX_CONCURRENCY,
            async link => {
                const originBreakdown = await _loadOriginBreakdownForLink(airlineId, link.id).catch(error => {
                    console.error(`Unable to load origin breakdown for link ${link.id}`, error);
                    return _getDefaultOriginBreakdown();
                });

                if (loadToken !== linksTableLoadToken) {
                    return;
                }

                link.homeTransitPax = originBreakdown.homeTransitPax;
                link.destinationTransitPax = originBreakdown.destinationTransitPax;
                link.transitPax = originBreakdown.totalTransitPax;
                link.transitPaxLoaded = true;
                _updateTransitCellInDom(link);
            },
            () => loadToken === linksTableLoadToken
        ).then(() => {
            if (loadToken !== linksTableLoadToken) {
                return;
            }
            const activeSortHeader = $('#linksTableSortHeader .cell.selected').first();
            if (activeSortHeader.data('sort-property') === 'transitPax') {
                unsafeWindow.updateLinksTable('transitPax', activeSortHeader.data('sort-order') || 'descending');
            }
        });
    }

    var colorKeyMaps = {};
    unsafeWindow.updateLinksTable = function updateLinksTable(sortProperty, sortOrder) {
        var linksTable = $("#linksCanvas #linksTable")
        linksTable.children("div.table-row").remove()

        if (!sortProperty) {
            sortProperty = $('#linksTableSortHeader .cell.selected').first().data('sort-property') || 'profit';
        }
        if (!sortOrder) {
            sortOrder = $('#linksTableSortHeader .cell.selected').first().data('sort-order') || 'descending';
        }

        safeLocalStorageSetJson(LINKS_TABLE_SORT_STORAGE_KEY, { sortProperty, sortOrder });

        loadedLinks = sortPreserveOrder(loadedLinks, sortProperty, sortOrder == "ascending")
        const columnWidths = _getDefaultLinksTableColumnWidths();
        const linkStyleStats = {};

        function getStyleStatsForKey(keyName) {
            if (linkStyleStats[keyName]) {
                return linkStyleStats[keyName];
            }

            let sum = 0;
            let count = 0;
            let min = Number.POSITIVE_INFINITY;

            for (const link of loadedLinks) {
                const value = link[keyName];
                if (!Number.isFinite(value)) {
                    continue;
                }

                sum += value;
                count += 1;
                if (value < min) {
                    min = value;
                }
            }

            const avg = count > 0 ? sum / count : 0;
            const normalizedMin = count > 0 ? Math.max(min, 0) : 0;

            return linkStyleStats[keyName] = { avg, min: normalizedMin };
        }

        function getKeyedStyleFromLink(link, keyName, minOverride, maxOverride) {
            if (!colorKeyMaps[keyName]) {
                colorKeyMaps[keyName] = new WeakMap();
            } else if (colorKeyMaps[keyName].has(link)) {
                return colorKeyMaps[keyName].get(link);
            }

            let avg = 0;
            let min = 0;
            if (minOverride === undefined || maxOverride === undefined) {
                const stats = getStyleStatsForKey(keyName);
                avg = stats.avg;
                min = stats.min;
            }
            const lowerBound = minOverride !== undefined ? minOverride : min;
            const upperBound = maxOverride !== undefined ? maxOverride : (avg * .618);

            var tier = getTierFromPercent(link[keyName], lowerBound, upperBound);
            if (!link.tiers) {
                link.tiers = {};
            }

            link.tiers[keyName] = tier;

            var colorResult = getStyleFromTier(tier);

            colorKeyMaps[keyName].set(link, colorResult);

            return colorResult;
        }

        function applyColumnWidthsToRow(row) {
            row.children('.cell').each((index, cell) => {
                $(cell).css('width', `${columnWidths[index].toFixed(2)}%`);
            });
        }

        const rows = [];
        $.each(loadedLinks, function(index, link) {
            var row = $("<div class='table-row clickable' data-link-id='" + link.id + "' onclick='selectLinkFromTable($(this), " + link.id + ")'></div>")

            var srcAirportFull = getAirportText(link.fromAirportCity, link.fromAirportCode);
            var destAirportFull = getAirportText(link.toAirportCity, link.toAirportCode);

            // Using Truncated view from Script 1 as default
            row.append("<div class='cell' title='"+ srcAirportFull +"'>" + getCountryFlagImg(link.fromCountryCode) + ' ' + srcAirportFull.slice(-4, -1) + "</div>")
            row.append("<div class='cell' title='"+ destAirportFull +"'>" + getCountryFlagImg(link.toCountryCode) + ' ' + destAirportFull.slice(-4, -1) + "</div>")

            row.append("<div class='cell' style='text-overflow: ellipsis;overflow: hidden;white-space: pre;'>" + getShortModelName(link.model) + "</div>")
            row.append("<div class='cell' align='right'>" + link.distance + "km</div>")
            row.append("<div class='cell' align='right'>" + link.totalCapacity + " (" + link.frequency + ")</div>")
            row.append("<div class='cell' align='right'>" + link.totalPassengers + "</div>")
            const transitDisplay = _formatTransitCellContent(link);
            row.append("<div class='cell bac-transit-cell' align='right' title='" + transitDisplay.title + "'>" + transitDisplay.text + "</div>")

            const lfBreakdown = {
                economy: link.passengers.economy / link.capacity.economy,
                business: link.passengers.business / link.capacity.business,
                first: link.passengers.first / link.capacity.first,
            };

            let lfBreakdownText = link.totalLoadFactor === 100
                ? '100'
                : [lfBreakdown.economy, lfBreakdown.business, lfBreakdown.first].map(v => v ? Math.floor(100 * v) : '-').join('/').replace(/(\/\-)+$/g, '')

            row.append("<div style='"+getKeyedStyleFromLink(link, 'totalLoadFactor', 0, 100)+"' class='cell' align='right'>" + lfBreakdownText + '%' + "</div>")

            row.append("<div style='" + getKeyedStyleFromLink(link, "satisfaction", 0.6, 1) + "' class='cell' align='right'>" + Math.round(Math.max(link.satisfaction - 0.6, 0) * 250) + "%" + "</div>");

            row.append("<div style='"+getKeyedStyleFromLink(link, 'revenue')+"'  class='cell' align='right' title='$"+ commaSeparateNumber(link.revenue) +"'>" + '$' + commaSeparateNumberForLinks(link.revenue) + "</div>")
            row.append("<div style='"+getKeyedStyleFromLink(link, 'profit')+"'  class='cell' align='right' title='$"+ commaSeparateNumber(link.profit) +"'>" + '$' + commaSeparateNumberForLinks(link.profit) +"</div>")

            row.append("<div style='"+getKeyedStyleFromLink(link, 'profitMarginPercent', 0, 136.5)+"' class='cell' align='right'>" + (link.profitMargin > 0 ? '+' : '') + Math.round(link.profitMargin) + "%</div>")

            row.append("<div style='"+getKeyedStyleFromLink(link, 'profitPerPax')+"' class='cell' align='right' title='$"+ commaSeparateNumber(link.profitPerPax) +"'>" + '$' + commaSeparateNumberForLinks(link.profitPerPax) + "</div>")
            row.append("<div style='"+getKeyedStyleFromLink(link, 'profitPerFlight')+"' class='cell' align='right' title='$"+ commaSeparateNumber(link.profitPerFlight) +"'>" + '$' + commaSeparateNumberForLinks(link.profitPerFlight) + "</div>")
            row.append("<div style='"+getKeyedStyleFromLink(link, 'profitPerHour')+"' class='cell' align='right' title='$"+ commaSeparateNumber(link.profitPerHour) +"'>" + '$' + commaSeparateNumberForLinks(link.profitPerHour) + "</div>")
            row.append("<div style='"+getKeyedStyleFromLink(link, 'profitPerStaff')+"' class='cell' align='right' title='$"+ commaSeparateNumber(link.profitPerStaff) +"'>" + '$' + commaSeparateNumberForLinks(link.profitPerStaff) + "</div>")

            if (selectedLink == link.id) {
                row.addClass("selected")
            }

            const tiersRank = link.tiersRank = Object.keys(link.tiers).reduce((sum, key) => sum + link.tiers[key] + (key === 'profit' && link.tiers[key] === 0 ? -1 : 0), 0);

            row.prepend("<div class='cell'>" + link.tiersRank + "</div>")

            if (tiersRank < 2) {
                row.css({'text-shadow': '0 0 3px gold'});
            }

            if (tiersRank > 27) {
                row.css({'text-shadow': '0 0 3px red'});
            }

            applyColumnWidthsToRow(row);
            rows.push(row)
        });

        linksTable.append(rows)
        if (loadedLinks.length == 0) {
            $('#linksCanvas .noLinkTips').show();
        } else {
            $('#linksCanvas .noLinkTips').hide();
        }
    }

    unsafeWindow.refreshLinkDetails = async function refreshLinkDetails(linkId) {
        const airlineId = activeAirline.id

        $("#linkCompetitons .data-row").remove()
        $("#actionLinkId").val(linkId)

        // load link
        const linkDetailsPromise = loadLink(airlineId, linkId); // not awaiting yet so we can kickoff the panel open animation while loading

        setActiveDiv($("#linkDetails"))
        hideActiveDiv($("#extendedPanel #airplaneModelDetails"))
        $('#sidePanel').fadeIn(200);

        const { link, linkCompetition, linkHistory } = await linkDetailsPromise; // link details loaded if needed for something later
    }

    /**
     * Calculates the link's staff info based on the game formula without an API call.
     * Replicates Link.getOfficeStaffBreakdown and AirlineBase.getStaffModifier (including EFFICIENCY).
     */
    async function _getOvertimeAndStaffInfoForLink(link) {
        return {
            staffBreakdown: calculateOfficeStaffBreakdown(
                link.fromAirportId,
                link.flightType,
                link.frequency,
                link.capacity.total,
                activeAirline
            ),
        };
    }

    function _updateChartOptionsIfNeeded() {
        if ($('#linkDetails fieldset .switch #switchYear').length === 1) {
            return
        }

        $('#linkDetails fieldset .switch').parent().html(`
            <div class="switch" style="float: right; width: 160px;margin-right: 16px;">
                <input type="radio" class="switch-input" name="view" value="week" id="switchWeek">
                <label for="switchWeek" class="switch-label switch-label-off">Week</label>
                <input type="radio" class="switch-input" name="view" value="month" id="switchMonth">
                <label for="switchMonth" class="switch-label switch-label-on">Month</label>
                <input type="radio" class="switch-input" name="view" value="quarter" id="switchQuarter">
                <label for="switchQuarter" class="switch-label switch-label-on">Qtr</label>
                <input type="radio" class="switch-input" name="view" value="year" id="switchYear">
                <label for="switchYear" class="switch-label switch-label-on">Year</label>
                <span class="switch-selection"></span>
            </div>`);
        const selectedDuration = localStorage.getItem("linkChartCheckedDuration")
        $(`#${selectedDuration !== null ? selectedDuration : "switchQuarter"}`).attr("checked", true)

        $('#linkDetails fieldset').attr('onchange','refreshLinkCharts($(this))')

         $(`<style>
        /* Added by BetterAirlineClub plugin */
        .switch-input#switchQuarter:checked + .switch-label-on ~ .switch-selection { left: 80px; }
        .switch-input#switchYear:checked + .switch-label-on ~ .switch-selection { left: 120px; }
        </style>`).appendTo('head');
    }


    unsafeWindow.refreshLinkCharts = async function refreshLinkCharts(parentEl) {
        var _checkedElem = $('#linkDetails fieldset .switch input:checked')[0];
        localStorage.setItem("linkChartCheckedDuration", _checkedElem.id)

        $('#linkDetails fieldset .switch input').each((index, childElem) => {
            const same = childElem === _checkedElem;
            $(childElem).attr('checked', same);
        })

        unsafeWindow.plotUnit = plotUnit = plotUnitEnum[$(_checkedElem).val().toUpperCase() || 'MONTH'];

        var cycleCount = plotUnit.maxWeek
        const actionLinkId = $("#actionLinkId").val();
        const linkConsumptions = await _request(`airlines/${activeAirline.id}/link-consumptions/${actionLinkId}?cycleCount=${cycleCount}`);

        plotLinkCharts(linkConsumptions, plotUnit)
        $("#linkHistoryDetails").show();
    }

    unsafeWindow.plotLinkCharts = function plotLinkCharts(linkConsumptions, plotUnit = _getPlotUnit()) {
        plotLinkProfit(linkConsumptions, $("#linkProfitChart"), plotUnit)
        plotLinkConsumption(linkConsumptions, $("#linkRidershipChart"), $("#linkRevenueChart"), $("#linkPriceChart"), plotUnit)
    }

    unsafeWindow.plotLinkConsumption = function plotLinkConsumption(linkConsumptions, ridershipContainer, revenueContainer, priceContainer, plotUnit) {
        ridershipContainer.children(':FusionCharts').each(function(i) { $(this)[0].dispose() });
        revenueContainer.children(':FusionCharts').each(function(i) { $(this)[0].dispose() });
        priceContainer.children(':FusionCharts').each(function(i) { $(this)[0].dispose() });

        var emptySeatsData = []
        var cancelledSeatsData = []
        var soldSeatsData = {
            economy : [],
            business : [],
            first : [],
        };

        var revenueByClass = {
            economy : [],
            business : [],
            first : [],
        };

        var priceByClass = {
            economy : [],
            business : [],
            first : [],
        };

        var category = []

        if (plotUnit === undefined) {
            plotUnit = plotUnitEnum.MONTH
        }

        var maxWeek = plotUnit.maxWeek
        var weeksPerMark = plotUnit.weeksPerMark
        var xLabel
        switch (plotUnit.value) {
          case plotUnitEnum.MONTH.value:
            xLabel = 'Month'
            break;
          case plotUnitEnum.QUARTER.value:
            xLabel = 'Quarter'
            break;
          case plotUnitEnum.YEAR.value:
            xLabel = 'Year'
            break;
          case plotUnitEnum.WEEK.value:
            xLabel = 'Week'
            break;
        }


        if (!jQuery.isEmptyObject(linkConsumptions)) {
            linkConsumptions = $(linkConsumptions).toArray().slice(0, maxWeek)
            var hasCapacity = {} //check if there's any capacity for this link class at all
            hasCapacity.economy = $.grep(linkConsumptions, (entry) => entry.capacity.economy > 0).length !== 0;
            hasCapacity.business = $.grep(linkConsumptions, (entry) => entry.capacity.business > 0).length !== 0;
            hasCapacity.first = $.grep(linkConsumptions, (entry) => entry.capacity.first > 0).length !== 0;

            $.each(linkConsumptions.reverse(), function(key, linkConsumption) {
                var capacity = linkConsumption.capacity.economy + linkConsumption.capacity.business + linkConsumption.capacity.first
                var soldSeats = linkConsumption.soldSeats.economy + linkConsumption.soldSeats.business + linkConsumption.soldSeats.first
                var cancelledSeats = linkConsumption.cancelledSeats.economy + linkConsumption.cancelledSeats.business + linkConsumption.cancelledSeats.first
                emptySeatsData.push({ value : capacity - soldSeats - cancelledSeats  })
                cancelledSeatsData.push({ value : cancelledSeats  })

                soldSeatsData.economy.push({ value : linkConsumption.soldSeats.economy })
                soldSeatsData.business.push({ value : linkConsumption.soldSeats.business })
                soldSeatsData.first.push({ value : linkConsumption.soldSeats.first })

                revenueByClass.economy.push({ value : linkConsumption.price.economy * linkConsumption.soldSeats.economy })
                revenueByClass.business.push({ value : linkConsumption.price.business * linkConsumption.soldSeats.business })
                revenueByClass.first.push({ value : linkConsumption.price.first * linkConsumption.soldSeats.first })

                if (hasCapacity.economy) {
                    priceByClass.economy.push({ value : linkConsumption.price.economy })
                }
                if (hasCapacity.business) {
                    priceByClass.business.push({ value : linkConsumption.price.business })
                }
                if (hasCapacity.first) {
                    priceByClass.first.push({ value : linkConsumption.price.first })
                }

                var mark = Math.floor(linkConsumption.cycle / weeksPerMark)
                //var week = linkConsumption.cycle % 4 + 1
                category.push({ label : mark.toString()})
            })
        }

        var chartConfig = {
            xAxisname: xLabel,
            YAxisName: "Seats Consumption",
            //sYAxisName: "Load Factor %",
            sNumberSuffix: "%",
            sYAxisMaxValue: "100",
            transposeAxis: "1",
            useroundedges: "1",
            animation: "0",
            showBorder: "0",
            toolTipBorderRadius: "2",
            toolTipPadding: "5",
            plotBorderAlpha: "10",
            usePlotGradientColor: "0",
            paletteColors: "#007849,#0375b4,#ffce00,#D46A6A,#bbbbbb",
            bgAlpha: "0",
            showValues: "0",
            canvasPadding: "0",
            labelDisplay: "wrap",
            labelStep: weeksPerMark
        }

        checkDarkTheme(chartConfig, true)

        var ridershipChart = ridershipContainer.insertFusionCharts({
            type: 'stackedarea2d',
            width: '100%',
            height: '100%',
            dataFormat: 'json',
            containerBackgroundOpacity: '0',
            dataSource: {
                "chart": chartConfig,
                "categories": [{
                    "category": category
                }],
                "dataset": [{
                    seriesName: "Sold Seats (Economy)",
                    data: soldSeatsData.economy
                }, {
                    seriesName: "Sold Seats (Business)",
                    data: soldSeatsData.business
                }, {
                    seriesName: "Sold Seats (First)",
                    data: soldSeatsData.first
                }, {
                    seriesName: "Cancelled Seats",
                    data: cancelledSeatsData
                }, {
                    seriesName: "Empty Seats",
                    data: emptySeatsData
                }
                //, {"seriesName": "Load Factor", "renderAs" : "line", "parentYAxis": "S", "data" : loadFactorData}
                ]
            }
        })

        chartConfig = {
            xAxisname: xLabel,
            YAxisName: "Revenue",
            //sYAxisName: "Load Factor %",
            sYAxisMaxValue: "100",
            transposeAxis:"1",
            useroundedges: "1",
            numberPrefix: "$",
            animation: "0",
            showBorder: "0",
            toolTipBorderRadius: "2",
            toolTipPadding: "5",
            plotBorderAlpha: "10",
            usePlotGradientColor: "0",
            paletteColors: "#007849,#0375b4,#ffce00",
            bgAlpha:"0",
            showValues:"0",
            canvasPadding:"0",
            labelDisplay:"wrap",
            labelStep: weeksPerMark,
        };

        checkDarkTheme(chartConfig, true)

        var revenueChart = revenueContainer.insertFusionCharts( {
            type: 'stackedarea2d',
            width: '100%',
            height: '100%',
            dataFormat: 'json',
            containerBackgroundOpacity :'0',
            dataSource: {
                "chart": chartConfig,
                "categories" : [{ "category" : category}],
                "dataset": [{
                    "seriesName": "Revenue (Economy)",
                    "data": revenueByClass.economy
                }, {
                    "seriesName": "Revenue (Business)",
                    "data": revenueByClass.business
                }, {
                    "seriesName": "Revenue (First)",
                    "data": revenueByClass.first
                }]
            }
        })

        chartConfig = {
            "xAxisname": xLabel,
            "YAxisName": "Ticket Price",
            //"sYAxisName": "Load Factor %",
            "numberPrefix": "$",
            "sYAxisMaxValue": "100",
            "useroundedges": "1",
            "transposeAxis": "1",
            "animation": "0",
            "showBorder": "0",
            "drawAnchors": "0",
            "toolTipBorderRadius": "2",
            "toolTipPadding": "5",
            "paletteColors": "#007849,#0375b4,#ffce00",
            "bgAlpha": "0",
            "showValues": "0",
            "canvasPadding": "0",
            "formatNumberScale": "0",
            "labelDisplay": "wrap",
            "labelStep": weeksPerMark
        }

        checkDarkTheme(chartConfig, true)

        var priceChart = priceContainer.insertFusionCharts({
            type: 'msline',
            width: '100%',
            height: '100%',
            dataFormat: 'json',
            containerBackgroundOpacity: '0',
            dataSource: {
                "chart": chartConfig,
                "categories": [{
                    "category": category
                }],
                "dataset": [{
                    "seriesName": "Price (Economy)",
                    "data": priceByClass.economy,
                }, {
                    "seriesName": "Price (Business)",
                    "data": priceByClass.business,
                }, {
                    "seriesName": "Price (First)",
                    "data": priceByClass.first,
                }]
            }
        })
    }

    function plotLinkProfit(linkConsumptions, container, plotUnit) {
        container.children(':FusionCharts').each((function(i) {
              $(this)[0].dispose();
        }))

        var data = []
        var category = []

        var profitByMark = {}
        var markOrder = []

        if (plotUnit === undefined) {
            plotUnit = plotUnitEnum.MONTH
        }

        var maxMark = plotUnit.maxMark
        var xLabel
        var yLabel
        var weeksPerMark = plotUnit.weeksPerMark
        switch (plotUnit.value) {
            case plotUnitEnum.MONTH.value:
                xLabel = 'Month'
                yLabel = 'Monthly Profit'
                break;
            case plotUnitEnum.QUARTER.value:
                xLabel = 'Quarter'
                yLabel = 'Quarterly Profit'
                break;
            case plotUnitEnum.YEAR.value:
                xLabel = 'Year'
                yLabel = 'Yearly Profit'
                break;
            case plotUnitEnum.WEEK.value:
                xLabel = 'Week'
                yLabel = 'Weekly Profit'
                break;
        }

        $.each(linkConsumptions, function(index, linkConsumption) {
            //group in months first
            var mark = Math.floor(linkConsumption.cycle / weeksPerMark)
            if (profitByMark[mark] === undefined) {
                profitByMark[mark] = linkConsumption.profit
                markOrder.push(mark)
            } else {
                profitByMark[mark] += linkConsumption.profit
            }
        })


        markOrder = markOrder.slice(0, maxMark)
        $.each(markOrder.reverse(), function(key, mark) {
            data.push({ value : profitByMark[mark] })
            category.push({ label : mark.toString() })
        })

        var chartConfig = {
                            "xAxisname": xLabel,
                            "yAxisName": yLabel,
                            "numberPrefix": "$",
                            "useroundedges": "1",
                            "animation": "0",
                            "showBorder":"0",
                            "showPlotBorder":"0",
                            "toolTipBorderRadius": "2",
                            "toolTipPadding": "5",
                            "bgAlpha": "0",
                            "showValues":"0"
                            }

        checkDarkTheme(chartConfig)

        var chart = container.insertFusionCharts({
            type: 'mscombi2d',
            width: '100%',
            height: '100%',
            containerBackgroundOpacity :'0',
            dataFormat: 'json',
            dataSource: {
                "chart": chartConfig,
                "categories" : [{ "category" : category}],
                "dataset" : [ {"data" : data}, {"renderas" : "Line", "data" : data} ]

            }
        })
    }

    // For "Flight Research" screen
    $('#researchSearchResult > div.table.data.links').after(`
        <select class="select-css" id="researchFlightModelSelect" onchange="researchUpdateModelInfo($(this).val())" style="margin: 10px auto; float: middle; display: block;"></select>
        <div id="researchExtendedPanel" class="section" style="width: 70%; margin: 10px auto;">
            <div id="researchAirplaneModelDetails" style="width: 100%;" class="active">
                <div class="table">
                    <h4>Airplane Model Details</h4>
                    <div class="table-row">
                        <div class="label"><h5>Model:</h5></div>
                        <div class="value" id="modelName"></div>
                    </div>
                    <div id="cpp-costs-container">
                        <!-- Cost details will be injected here by researchUpdateModelInfo -->
                    </div>
                    <div class="table-row">
                        <div class="label"><h5>Max Lifespan:</h5></div>
                        <div class="value" id="lifespan"></div>
                    </div>
                    <div class="table-row">
                        <div class="label"><h5>Manufacturer:</h5></div>
                        <div class="value manufacturer"></div>
                    </div>
                    <div class="table-row">
                        <div class="label"><h5>Purchase Price:</h5></div>
                        <div class="value price"></div>
                    </div>
                    <div class="table-row">
                        <div class="label"><h5>Delivery Time:</h5></div>
                        <div class="value delivery warning"></div>
                    </div>
                    <div class="button add" onclick="promptBuyNewAirplane($('#researchAirplaneModelDetails .selectedModel').val(), true, activeAirline.headquarterAirport.airportId)">Place Order</div>
                    <div class="button" onclick="showAirplaneBaseFromPlanLink($('#researchAirplaneModelDetails .selectedModel').val())">Base</div>
                    <div class="button" onclick="showAirplaneModelConfigurationsFromPlanLink($('#researchAirplaneModelDetails .selectedModel').val())">Config</div>
                    <input type="hidden" class="selectedModel" value="">
                </div>
            </div>
        </div>
    `);

    // For "Link Planning / Edit Link" screen
    $("#airplaneModelDetails > div").before(`<select class="select-css" id="viewLinkModelSelect" onchange="linkUpdateModelInfo($(this).val())" style="margin: 10px auto; float: middle; display: none;"></select>`);

    _updateChartOptionsIfNeeded();
};

$(document).ready(() => setTimeout(() => launch(), 1000));


// Begin Cost per PAX
console.log("Plane score script loading");

let fuelPriceUserEdited = false;

function syncFuelPriceFromActiveAirline() {
    if (fuelPriceUserEdited) {
        return;
    }
    const fuelPriceInput = document.getElementById("fuel_price");
    if (!fuelPriceInput) {
        return;
    }
    const airline = getActiveAirline();
    if (airline && Number.isFinite(airline.oilPrice)) {
        fuelPriceInput.value = formatFuelPriceLabel(airline.oilPrice);
    }
}

function getFuelPriceInputValue() {
    syncFuelPriceFromActiveAirline();
    let fuelPriceInput = document.getElementById("fuel_price");
    if (!fuelPriceInput) {
        const airline = getActiveAirline();
        if (airline && Number.isFinite(airline.oilPrice)) {
            return airline.oilPrice;
        }
        return DEFAULT_FUEL_PRICE;
    }

    let fuelPrice = parseFloat(fuelPriceInput.value);
    return Number.isFinite(fuelPrice) ? fuelPrice : DEFAULT_FUEL_PRICE;
}

function getOilAdjustedCostPerPax(nonFuelWeeklyCost, accountingFuelWeeklyCost, totalWeeklyPax, fuelPrice) {
    if (!totalWeeklyPax || totalWeeklyPax <= 0) {
        return Number.NaN;
    }
    const adjustedFuelCost = computeEffectiveFuelCost(accountingFuelWeeklyCost, fuelPrice);
    return (nonFuelWeeklyCost + adjustedFuelCost) / totalWeeklyPax;
}

function formatFuelPriceLabel(fuelPrice) {
    return Number.isInteger(fuelPrice) ? fuelPrice.toString() : fuelPrice.toFixed(2);
}

function formatPaybackWeeks(weeks) {
    if (!Number.isFinite(weeks) || weeks < 0) {
        return "N/A";
    }
    if (weeks >= 52) {
        return `${(weeks / 52).toFixed(1)}y`;
    }
    return `${weeks.toFixed(1)}w`;
}

const AIRCRAFT_SIZE_BUCKETS = {
    light: { min: 7, max: 68 },
    regional: { min: 72, max: 150 },
    medium: { min: 156, max: 250 },
    large: { min: 266, max: 853 },
};

function getAircraftSizeBucketByCapacity(capacity) {
    if (!Number.isFinite(capacity)) {
        return null;
    }

    if (capacity >= AIRCRAFT_SIZE_BUCKETS.light.min && capacity <= AIRCRAFT_SIZE_BUCKETS.light.max) {
        return 'light';
    }
    if (capacity >= AIRCRAFT_SIZE_BUCKETS.regional.min && capacity <= AIRCRAFT_SIZE_BUCKETS.regional.max) {
        return 'regional';
    }
    if (capacity >= AIRCRAFT_SIZE_BUCKETS.medium.min && capacity <= AIRCRAFT_SIZE_BUCKETS.medium.max) {
        return 'medium';
    }
    if (capacity >= AIRCRAFT_SIZE_BUCKETS.large.min && capacity <= AIRCRAFT_SIZE_BUCKETS.large.max) {
        return 'large';
    }
    return null;
}

function getSelectedAircraftSizeFilters() {
    const lightCheckbox = document.getElementById("size_filter_light");
    const regionalCheckbox = document.getElementById("size_filter_regional");
    const mediumCheckbox = document.getElementById("size_filter_medium");
    const largeCheckbox = document.getElementById("size_filter_large");

    return {
        light: lightCheckbox ? !!lightCheckbox.checked : true,
        regional: regionalCheckbox ? !!regionalCheckbox.checked : true,
        medium: mediumCheckbox ? !!mediumCheckbox.checked : true,
        large: largeCheckbox ? !!largeCheckbox.checked : true,
    };
}

function isAircraftSizeEnabledForCapacity(capacity, selectedAircraftSizes) {
    const bucket = getAircraftSizeBucketByCapacity(capacity);
    if (!bucket) {
        return true;
    }
    return !!selectedAircraftSizes[bucket];
}

const queuedAirplaneModelStatsIds = new Set();
let pendingAirplaneModelStatsQueue = [];
let airplaneModelStatsBatchRunning = false;
let airplaneMarketPrefsInitialized = false;
let suppressNextAirplaneMarketPrefsSave = false;

function flushAirplaneModelStatsQueue() {
    if (airplaneModelStatsBatchRunning || pendingAirplaneModelStatsQueue.length === 0) {
        return;
    }
    if (typeof unsafeWindow.loadAirplaneModelStats !== 'function') {
        return;
    }

    airplaneModelStatsBatchRunning = true;
    const batch = pendingAirplaneModelStatsQueue;
    pendingAirplaneModelStatsQueue = [];

    runWithConcurrency(batch, MODEL_STATS_CONCURRENCY, async (plane) => {
        try {
            await unsafeWindow.loadAirplaneModelStats(plane, { totalOnly: true });
            const cachedTotal = unsafeWindow.cachedTotalsById && unsafeWindow.cachedTotalsById[plane.id];
            if (cachedTotal !== undefined) {
                plane.in_use = cachedTotal;
            }
        } catch (e) {
            // Leave plane.in_use as -1 on failure so it does not retry in an infinite loop
        } finally {
            queuedAirplaneModelStatsIds.delete(plane.id);
        }
    }).then(() => {
        airplaneModelStatsBatchRunning = false;
        if (pendingAirplaneModelStatsQueue.length > 0) {
            flushAirplaneModelStatsQueue();
        } else if (Array.isArray(loadedModelsOwnerInfo) && loadedModelsOwnerInfo.length > 0) {
            unsafeWindow.updateAirplaneModelTable();
        }
    });
}

function queueAirplaneModelStatsLoad(plane) {
    if (!plane || plane.id === undefined || plane.id === null) {
        return false;
    }
    if (typeof unsafeWindow.loadAirplaneModelStats !== 'function') {
        return false;
    }
    if (queuedAirplaneModelStatsIds.has(plane.id)) {
        return true;
    }
    queuedAirplaneModelStatsIds.add(plane.id);
    pendingAirplaneModelStatsQueue.push(plane);
    return true;
}

function applyAirplaneMarketSortHeader(sortProperty, sortOrder) {
    if (!sortProperty || (sortOrder !== 'ascending' && sortOrder !== 'descending')) {
        return;
    }
    const $cells = $('#airplaneModelSortHeader .cell');
    const $target = $cells.filter(function() {
        return $(this).data('sort-property') === sortProperty;
    }).first();
    if ($target.length > 0) {
        $cells.removeClass('selected');
        $target.addClass('selected');
        $target.data('sort-order', sortOrder);
        $target.attr('data-sort-order', sortOrder);
    }
}

function readAirplaneMarketPrefsFromDom(explicitSortProperty, explicitSortOrder) {
    const selectedSortHeader = $('#airplaneModelSortHeader .cell.selected');
    const sortProperty = explicitSortProperty || selectedSortHeader.data('sort-property') || 'price';
    const sortOrder = explicitSortOrder || selectedSortHeader.data('sort-order') || 'ascending';
    const sizes = getSelectedAircraftSizeFilters();
    const ownedEl = document.getElementById('owned_only');
    const oilAdjEl = document.getElementById('use_flight_total');

    const prefs = {
        flightRange: $('#flightRange').val(),
        runway: $('#runway').val(),
        min_capacity: $('#min_capacity').val(),
        min_capacity_per_rotation: $('#min_capacity_per_rotation').val(),
        min_circulation: $('#min_circulation').val(),
        max_scheduled: $('#max_scheduled').val(),
        assumed_economy_ticket_price: $('#assumed_economy_ticket_price').val(),
        fuelPriceUserEdited: !!fuelPriceUserEdited,
        sizes: sizes,
        owned_only: ownedEl ? !!ownedEl.checked : false,
        use_flight_total: oilAdjEl ? !!oilAdjEl.checked : false,
        sortProperty: sortProperty,
        sortOrder: sortOrder,
    };

    if (fuelPriceUserEdited) {
        prefs.fuel_price = $('#fuel_price').val();
    }

    return prefs;
}

function saveAirplaneMarketPrefs(explicitSortProperty, explicitSortOrder) {
    if (!airplaneMarketPrefsInitialized) {
        return;
    }
    safeLocalStorageSetJson(
        AIRPLANE_MARKET_PREFS_STORAGE_KEY,
        readAirplaneMarketPrefsFromDom(explicitSortProperty, explicitSortOrder)
    );
}

function restoreAirplaneMarketPrefs() {
    const saved = safeLocalStorageGetJson(AIRPLANE_MARKET_PREFS_STORAGE_KEY, null);
    if (saved && typeof saved === 'object') {
        const textFieldIds = [
            'flightRange',
            'runway',
            'min_capacity',
            'min_capacity_per_rotation',
            'min_circulation',
            'max_scheduled',
            'assumed_economy_ticket_price',
        ];
        for (const fieldId of textFieldIds) {
            if (saved[fieldId] !== undefined && saved[fieldId] !== null && saved[fieldId] !== '') {
                $(`#${fieldId}`).val(saved[fieldId]);
            }
        }

        if (saved.fuelPriceUserEdited === true && saved.fuel_price !== undefined && saved.fuel_price !== null && saved.fuel_price !== '') {
            fuelPriceUserEdited = true;
            $('#fuel_price').val(saved.fuel_price);
        }

        if (saved.sizes && typeof saved.sizes === 'object') {
            for (const bucket of ['light', 'regional', 'medium', 'large']) {
                const checkbox = document.getElementById(`size_filter_${bucket}`);
                if (checkbox && typeof saved.sizes[bucket] === 'boolean') {
                    checkbox.checked = saved.sizes[bucket];
                }
            }
        }

        const ownedEl = document.getElementById('owned_only');
        if (ownedEl && typeof saved.owned_only === 'boolean') {
            ownedEl.checked = saved.owned_only;
        }
        const oilAdjEl = document.getElementById('use_flight_total');
        if (oilAdjEl && typeof saved.use_flight_total === 'boolean') {
            oilAdjEl.checked = saved.use_flight_total;
        }

        if (saved.sortProperty && (saved.sortOrder === 'ascending' || saved.sortOrder === 'descending')) {
            applyAirplaneMarketSortHeader(saved.sortProperty, saved.sortOrder);
        }
    }
    airplaneMarketPrefsInitialized = true;
}

function resetAirplaneMarketPrefs() {
    safeLocalStorageRemove(AIRPLANE_MARKET_PREFS_STORAGE_KEY);
    fuelPriceUserEdited = false;

    $('#flightRange').val(DEFAULT_MIN_FLIGHT_RANGE_FILTER);
    $('#runway').val(DEFAULT_RUNWAY_LENGTH_FILTER);
    $('#min_capacity').val(DEFAULT_MIN_CAPACITY_FILTER);
    $('#min_capacity_per_rotation').val(DEFAULT_MIN_CAPACITY_PER_ROTATION_FILTER);
    $('#min_circulation').val(DEFAULT_MIN_PLANES_IN_CIRCULATION_FILTER);
    $('#max_scheduled').val(DEFAULT_MAX_SCHEDULED_FILTER);
    $('#assumed_economy_ticket_price').val(DEFAULT_ASSUMED_ECONOMY_TICKET_PRICE);

    const airline = getActiveAirline();
    const defaultFuel = (airline && Number.isFinite(airline.oilPrice))
        ? formatFuelPriceLabel(airline.oilPrice)
        : DEFAULT_FUEL_PRICE;
    $('#fuel_price').val(defaultFuel);

    for (const bucket of ['light', 'regional', 'medium', 'large']) {
        const checkbox = document.getElementById(`size_filter_${bucket}`);
        if (checkbox) {
            checkbox.checked = true;
        }
    }
    const ownedEl = document.getElementById('owned_only');
    if (ownedEl) {
        ownedEl.checked = false;
    }
    const oilAdjEl = document.getElementById('use_flight_total');
    if (oilAdjEl) {
        oilAdjEl.checked = false;
    }

    applyAirplaneMarketSortHeader('price', 'ascending');

    if (Array.isArray(loadedModelsOwnerInfo) && loadedModelsOwnerInfo.length > 0) {
        suppressNextAirplaneMarketPrefsSave = true;
        unsafeWindow.updateAirplaneModelTable('price', 'ascending');
    }
}

unsafeWindow.updateAirplaneModelTable = function(sortProperty, sortOrder) {
    let distance = parseInt($("#flightRange").val(), 10);
    let runway = parseInt($("#runway").val(), 10);
    let min_capacity = parseInt($("#min_capacity").val(), 10);
    let min_capacity_per_rotation = parseInt($("#min_capacity_per_rotation").val(), 10);
    let min_circulation = parseInt($("#min_circulation").val(), 10);
    let assumed_economy_ticket_price = parseFloat($("#assumed_economy_ticket_price").val());
    let max_scheduled = parseInt($("#max_scheduled").val(), 10);

    distance = Number.isFinite(distance) ? Math.max(distance, 0) : DEFAULT_MIN_FLIGHT_RANGE_FILTER;
    runway = Number.isFinite(runway) ? Math.max(runway, 0) : DEFAULT_RUNWAY_LENGTH_FILTER;
    min_capacity = Number.isFinite(min_capacity) ? Math.max(min_capacity, 0) : DEFAULT_MIN_CAPACITY_FILTER;
    min_capacity_per_rotation = Number.isFinite(min_capacity_per_rotation) ? Math.max(min_capacity_per_rotation, 0) : DEFAULT_MIN_CAPACITY_PER_ROTATION_FILTER;
    min_circulation = Number.isFinite(min_circulation) ? Math.max(min_circulation, 0) : DEFAULT_MIN_PLANES_IN_CIRCULATION_FILTER;
    assumed_economy_ticket_price = Number.isFinite(assumed_economy_ticket_price) ? Math.max(assumed_economy_ticket_price, 0) : DEFAULT_ASSUMED_ECONOMY_TICKET_PRICE;
    max_scheduled = Number.isFinite(max_scheduled) ? Math.max(max_scheduled, 0) : DEFAULT_MAX_SCHEDULED_FILTER;

    let owned_only = document.getElementById("owned_only").checked;
    let use_flight_total = document.getElementById("use_flight_total").checked;
    const selectedAircraftSizes = getSelectedAircraftSizeFilters();
    let fuelPrice = getFuelPriceInputValue();

    const currentAirline = getActiveAirline();
    if (
        currentAirline &&
        currentAirline.id &&
        cachedMaintenanceFactorState.airlineId !== currentAirline.id &&
        !cachedMaintenanceFactorState.promise
    ) {
        getMaintenanceFactor(currentAirline.id).then(() => {
            if (Array.isArray(loadedModelsOwnerInfo) && loadedModelsOwnerInfo.length > 0) {
                unsafeWindow.updateAirplaneModelTable();
            }
        });
    }

    const maintenanceQuality = getActiveAirlineMaintenanceQuality();
    const maintenanceFactor = getCachedMaintenanceFactorSync();

    let queuedAnyModelStats = false;
    for (let plane of loadedModelsOwnerInfo) {
        plane.isOwned = ((plane.assignedAirplanes.length + plane.availableAirplanes.length + plane.constructingAirplanes.length) !== 0);
        plane.discountPercent = (plane.originalPrice) ? Math.round(100 - (plane.price / plane.originalPrice * 100)) : 0;

        if (unsafeWindow.cachedTotalsById && unsafeWindow.cachedTotalsById[plane.id] !== undefined) {
            plane.in_use = unsafeWindow.cachedTotalsById[plane.id];
        } else if (plane.in_use === undefined || plane.in_use === null) {
            if (queueAirplaneModelStatsLoad(plane)) {
                plane.in_use = -1;
                queuedAnyModelStats = true;
            }
        }

        if (plane.range < distance || plane.runwayRequirement > runway) {
            plane.max_rotation = 0;
            plane.scheduled_rotation = 0;
            plane.weekly_capacity = 0;
            plane.max_capacity = 0;
            plane.fbpf = 0;
            plane.fuel_total = Number.POSITIVE_INFINITY;
            plane.cpp = Number.POSITIVE_INFINITY;
            plane.cpp_plus_fuel = Number.POSITIVE_INFINITY;
            plane.fuel_per_pax = 0;
            plane.expected_profit_weekly = Number.NaN;
            plane.payback_weeks = Number.POSITIVE_INFINITY;
            plane.shouldShow = false;
            continue;
        }

        const flightDuration = calcFlightTime(plane, distance);
        const frequency = Math.floor(MAX_FLIGHT_MINUTES / ((flightDuration + plane.turnaroundTime) * 2));
        const scheduledRotation = max_scheduled > 0 ? Math.min(frequency, max_scheduled) : frequency;
        const activeFrequency = scheduledRotation;

        const flightTime = activeFrequency * 2 * (flightDuration + plane.turnaroundTime);
        const planeUtilisation = flightTime / MAX_FLIGHT_MINUTES;

        // Dedicated single-route plane pays 100% of its weekly depreciation and maintenance (assignmentWeight = 1.0)
        const depreciationRate = computeWeeklyDepreciation(plane, planeUtilisation, 1.0);
        const maintenance = computeWeeklyMaintenance(plane, 1.0, maintenanceQuality, maintenanceFactor);

        const airportFeesPerFlight = computeAirportFeesPerFlight(plane, null, null, currentAirline);
        const airportFeesWeekly = airportFeesPerFlight * activeFrequency;
        const crewCostWeekly = computeCrewCost(flightDuration, plane.capacity * activeFrequency);
        const inflightCostWeekly = computeInflightCost(flightDuration, plane.capacity * activeFrequency, 3); // 3-star baseline
        const accountingFuelWeekly = computeFuelCost(plane.fuelBurn, distance, activeFrequency, 1.0);
        const effectiveFuelWeekly = computeEffectiveFuelCost(accountingFuelWeekly, fuelPrice);

        const nonFuelWeekly = airportFeesWeekly + inflightCostWeekly + crewCostWeekly + depreciationRate + maintenance;
        const weeklyCapacity = plane.capacity * activeFrequency;

        plane.max_rotation = frequency;
        plane.scheduled_rotation = scheduledRotation;
        plane.weekly_capacity = weeklyCapacity;
        plane.max_capacity = weeklyCapacity;
        plane.fbpf = computeFuelCost(plane.fuelBurn, distance, 1, 1.0);
        plane.fuel_total = nonFuelWeekly + accountingFuelWeekly;
        plane.cpp = weeklyCapacity > 0 ? (plane.fuel_total / weeklyCapacity) : Number.POSITIVE_INFINITY;
        plane.cpp_plus_fuel = getOilAdjustedCostPerPax(nonFuelWeekly, accountingFuelWeekly, weeklyCapacity, fuelPrice);
        plane.fuel_per_pax = weeklyCapacity > 0 ? (effectiveFuelWeekly / weeklyCapacity) : 0;

        const costPerPaxForProfit = use_flight_total ? plane.cpp_plus_fuel : plane.cpp;
        plane.expected_profit_weekly = Number.isFinite(costPerPaxForProfit)
            ? (assumed_economy_ticket_price - costPerPaxForProfit) * plane.weekly_capacity
            : Number.NaN;
        plane.payback_weeks = plane.expected_profit_weekly > 0 ? (plane.price / plane.expected_profit_weekly) : Number.POSITIVE_INFINITY;

        plane.shouldShow = (
            (plane.max_capacity < min_capacity)
            || (plane.capacity < min_capacity_per_rotation)
            || (plane.range < distance)
            || (plane.runwayRequirement > runway)
            || (!isAircraftSizeEnabledForCapacity(plane.capacity, selectedAircraftSizes))
            || (min_circulation > 0 && plane.in_use < min_circulation && !plane.isOwned)
            || (owned_only && !plane.isOwned)
        ) === false;
    }

    if (queuedAnyModelStats) {
        flushAirplaneModelStatsQueue();
    }

    const hasExplicitSort = Boolean(sortProperty && sortOrder);
    if (!sortProperty && !sortOrder) {
        var selectedSortHeader = $('#airplaneModelSortHeader .cell.selected')
        sortProperty = selectedSortHeader.data('sort-property')
        sortOrder = selectedSortHeader.data('sort-order')
    }

    const headerSortProperty = sortProperty;
    const headerSortOrder = sortOrder;
    if (suppressNextAirplaneMarketPrefsSave) {
        suppressNextAirplaneMarketPrefsSave = false;
    } else if (hasExplicitSort) {
        saveAirplaneMarketPrefs(headerSortProperty, headerSortOrder);
    }

    if (sortProperty === 'capacity') {
        sortProperty = 'max_capacity';
    } else if (sortProperty === 'cpp' && use_flight_total) {
        sortProperty = 'cpp_plus_fuel';
    }

    //sort the list
    loadedModelsOwnerInfo.sort(sortByProperty(sortProperty, sortOrder == "ascending"));

    var airplaneModelTable = $("#airplaneModelTable")
    airplaneModelTable.children("div.table-row").remove()

    var cppValues = loadedModelsOwnerInfo
        .filter(l => l.shouldShow)
        .map(l => use_flight_total ? l.cpp_plus_fuel : l.cpp)
        .filter(v => Number.isFinite(v));
    var cppMax = cppValues.length ? Math.max(...cppValues) : 0;
    var cppMin = cppValues.length ? Math.max(Math.min(...cppValues), 0) : 0;
    var fuelPerPaxValues = loadedModelsOwnerInfo
        .filter(l => l.shouldShow)
        .map(l => l.fuel_per_pax)
        .filter(v => Number.isFinite(v));
    var fuelPerPaxMax = fuelPerPaxValues.length ? Math.max(...fuelPerPaxValues) : 0;
    var fuelPerPaxMin = fuelPerPaxValues.length ? Math.max(Math.min(...fuelPerPaxValues), 0) : 0;
    var expectedProfitValues = loadedModelsOwnerInfo
        .filter(l => l.shouldShow)
        .map(l => l.expected_profit_weekly)
        .filter(v => Number.isFinite(v));
    var expectedProfitMax = expectedProfitValues.length ? Math.max(...expectedProfitValues) : 0;
    var expectedProfitMin = expectedProfitValues.length ? Math.min(...expectedProfitValues) : 0;
    var paybackValues = loadedModelsOwnerInfo
        .filter(l => l.shouldShow)
        .map(l => l.payback_weeks)
        .filter(v => Number.isFinite(v) && v >= 0);
    var paybackMax = paybackValues.length ? Math.max(...paybackValues) : 0;
    var paybackMin = paybackValues.length ? Math.min(...paybackValues) : 0;

    function getExpectedProfitStyle(expectedProfit) {
        if (!Number.isFinite(expectedProfit)) {
            return "color: inherit;";
        }
        if (expectedProfitMax === expectedProfitMin) {
            return getStyleFromTier(expectedProfit >= 0 ? 1 : 4);
        }
        return getStyleFromTier(getTierFromPercent(expectedProfit, expectedProfitMin, expectedProfitMax));
    }

    function getPaybackStyle(paybackWeeks) {
        if (!Number.isFinite(paybackWeeks) || paybackWeeks < 0) {
            return getStyleFromTier(5);
        }
        if (paybackMax === paybackMin) {
            return getStyleFromTier(1);
        }
        return getStyleFromTier(getTierFromPercent(-1 * paybackWeeks, -1 * paybackMax, -1 * paybackMin));
    }

    function getFuelPerPaxStyle(fuelPerPax) {
        if (!Number.isFinite(fuelPerPax)) {
            return "color: inherit;";
        }
        if (fuelPerPaxMax === fuelPerPaxMin) {
            return "color: inherit;";
        }
        return getStyleFromTier(getTierFromPercent(-1 * fuelPerPax, -1 * fuelPerPaxMax, -1 * fuelPerPaxMin));
    }

    $.each(loadedModelsOwnerInfo, function(index, modelOwnerInfo) {
        if (!modelOwnerInfo.shouldShow) {
            return;
        }

        var row = $("<div class='table-row clickable' style='"+ (modelOwnerInfo.isOwned ? "background: green;" : '') +"' data-model-id='" + modelOwnerInfo.id + "' onclick='selectAirplaneModel(loadedModelsById[" + modelOwnerInfo.id + "])'></div>")
        if (modelOwnerInfo.isFavorite) {
            row.append("<div class='cell'>" + modelOwnerInfo.name + "<img src='assets/images/icons/heart.png' height='10px'></div>")
        } else {
            row.append("<div class='cell'>" + modelOwnerInfo.name + "</div>")
        }
        row.append("<div class='cell' style='text-overflow: ellipsis;text-wrap: nowrap;overflow: clip;' title='"+modelOwnerInfo.family+"'>" + modelOwnerInfo.family + "</div>")
        row.append("<div class='cell' align='right'>" + commaSeparateNumber(modelOwnerInfo.price) + "</div>")
        row.append("<div class='cell' align='right'>" + modelOwnerInfo.capacity + " (" + modelOwnerInfo.weekly_capacity + ")</div>")
        row.append("<div class='cell' align='right'>" + modelOwnerInfo.range + " km</div>")
        row.append("<div class='cell' align='right'>" + modelOwnerInfo.fuelBurn + "</div>")
        row.append("<div class='cell' align='right'>" + modelOwnerInfo.lifespan / 52 + " yrs</div>")
        row.append("<div class='cell' align='right'>" + modelOwnerInfo.speed + " km/h</div>")
        row.append("<div class='cell' align='right'>" + modelOwnerInfo.runwayRequirement + " m</div>")
        row.append("<div class='cell' align='right'>" + modelOwnerInfo.assignedAirplanes.length + "/" + modelOwnerInfo.availableAirplanes.length + "/" + modelOwnerInfo.constructingAirplanes.length + "</div>")
        let scheduledRotationText = max_scheduled > 0
            ? (modelOwnerInfo.scheduled_rotation + "/" + modelOwnerInfo.max_rotation)
            : modelOwnerInfo.max_rotation.toString();
        row.append("<div class='cell' align='right' title='scheduled/max'>" + scheduledRotationText + "</div>")
        let displayedCpp = use_flight_total ? modelOwnerInfo.cpp_plus_fuel : modelOwnerInfo.cpp;
        let fuelCostPerPax = modelOwnerInfo.fuel_per_pax;
        let cppTooltip = use_flight_total
            ? (`Oil-adjusted @$${formatFuelPriceLabel(fuelPrice)}/bbl (base @$${DEFAULT_OIL_PRICE}: $${commaSeparateNumber(Math.round(modelOwnerInfo.cpp))}, fuel: $${commaSeparateNumber(Math.round(fuelCostPerPax))}/pax)`)
            : (`$${commaSeparateNumber(Math.round(modelOwnerInfo.fuel_total))}/wk ($${commaSeparateNumber(Math.round(modelOwnerInfo.cpp * modelOwnerInfo.capacity))}/flight) at $${DEFAULT_OIL_PRICE}/bbl base oil`);
        row.append("<div class='cell' align='right' style='"+ getStyleFromTier(getTierFromPercent(-1*displayedCpp, -1*cppMax, -1*cppMin)) +"' title='"+ cppTooltip +"'>" + commaSeparateNumber(Math.round(displayedCpp)) + "</div>")
        row.append("<div class='cell' align='right' style='" + getFuelPerPaxStyle(fuelCostPerPax) + "' title='Fuel cost per pax at @$" + formatFuelPriceLabel(fuelPrice) + "/bbl'>" + "$" + commaSeparateNumber(Math.round(fuelCostPerPax)) + "</div>")
        let roundedExpectedProfit = Math.round(modelOwnerInfo.expected_profit_weekly);
        let expectedProfitText = Number.isFinite(roundedExpectedProfit)
            ? ((roundedExpectedProfit < 0 ? "-" : "") + "$" + commaSeparateNumber(Math.abs(roundedExpectedProfit)))
            : "N/A";
        row.append("<div class='cell' align='right' style='" + getExpectedProfitStyle(modelOwnerInfo.expected_profit_weekly) + "' title='All-economy ticket: $" + formatFuelPriceLabel(assumed_economy_ticket_price) + "'>" + expectedProfitText + "</div>")
        row.append("<div class='cell' align='right' style='" + getPaybackStyle(modelOwnerInfo.payback_weeks) + "' title='" + (Number.isFinite(modelOwnerInfo.payback_weeks) ? (modelOwnerInfo.payback_weeks.toFixed(1) + " weeks") : "No payback (non-positive expected profit)") + "'>" + formatPaybackWeeks(modelOwnerInfo.payback_weeks) + "</div>")

        let discountTier;
        if (modelOwnerInfo.discountPercent > 40) {
            discountTier = 0;
        } else if (modelOwnerInfo.discountPercent > 10) {
            discountTier = 1;
        } else if (modelOwnerInfo.discountPercent > 0) {
            discountTier = 2;
        } else {
            discountTier = 3;
        }
        row.append("<div class='cell' align='right' style='"+ getStyleFromTier(discountTier) +"' >" + modelOwnerInfo.discountPercent + "</div>")
        let inUseText = (modelOwnerInfo.in_use === undefined || modelOwnerInfo.in_use === null || modelOwnerInfo.in_use < 0)
            ? '…'
            : modelOwnerInfo.in_use;
        row.append("<div class='cell' style='"+ (modelOwnerInfo.in_use >= MIN_PLANES_TO_HIGHLIGHT ? "text-shadow: gold 0px 0px 3px;" : '') +"'  align='right'>" + inUseText + "</div>")


        if (selectedModelId == modelOwnerInfo.id) {
            row.addClass("selected")
            selectAirplaneModel(modelOwnerInfo)
        }
        airplaneModelTable.append(row)
    });
}

const columnWidthPercents = [
    12,
    8,
    6,
    7,
    6,
    5,
    4,
    6,
    5,
    4,
    4,
    5,
    5,
    8,
    6,
    4,
    5
];

if (columnWidthPercents.reduce((sum, val) => sum += val, 0) !== 100) {
    console.warn('Column widths do not equal 100%, widths:', columnWidthPercents);
}


$("#airplaneModelSortHeader").append("<div class=\"cell clickable\" title=\"Scheduled flights per week (capped by Max Scheduled when set)\" data-sort-property=\"scheduled_rotation\" data-sort-order=\"ascending\" onclick=\"toggleAirplaneModelTableSortOrder($(this))\" align=\"right\">Sched</div>");
$("#airplaneModelSortHeader").append("<div class=\"cell clickable\" title=\"Cost Per Pax\" data-sort-property=\"cpp\" data-sort-order=\"ascending\" onclick=\"toggleAirplaneModelTableSortOrder($(this))\" align=\"right\">$/🧍</div>");
$("#airplaneModelSortHeader").append("<div class=\"cell clickable\" title=\"Fuel cost per pax (uses Fuel input $/bbl and Dist)\" data-sort-property=\"fuel_per_pax\" data-sort-order=\"ascending\" onclick=\"toggleAirplaneModelTableSortOrder($(this))\" align=\"right\">Fuel/🧍</div>");
$("#airplaneModelSortHeader").append("<div class=\"cell clickable\" title=\"Expected weekly profit (assumes all economy ticket price)\" data-sort-property=\"expected_profit_weekly\" data-sort-order=\"descending\" onclick=\"toggleAirplaneModelTableSortOrder($(this))\" align=\"right\">$/wk</div>");
$("#airplaneModelSortHeader").append("<div class=\"cell clickable\" title=\"Payback time in weeks\" data-sort-property=\"payback_weeks\" data-sort-order=\"ascending\" onclick=\"toggleAirplaneModelTableSortOrder($(this))\" align=\"right\">Payback</div>");
$("#airplaneModelSortHeader").append("<div class=\"cell clickable\" title=\"Discount Percent (influcenced by demand & brand loyalties)\" data-sort-property=\"discountPercent\" data-sort-order=\"descending\" onclick=\"toggleAirplaneModelTableSortOrder($(this))\" align=\"right\">%🔽</div>");
$("#airplaneModelSortHeader").append("<div class=\"cell clickable\" title=\"Total number in circulation (all players, game wide)\" data-sort-property=\"in_use\" data-sort-order=\"ascending\" onclick=\"toggleAirplaneModelTableSortOrder($(this))\" align=\"right\">#✈</div>");

const headerCells = document.querySelectorAll('#airplaneModelSortHeader .cell');
for (var i = 0; i < headerCells.length; i++) {
    headerCells[i].style = `width: ${columnWidthPercents[i]}%`
}

$('#airplaneModelTable .table-header').html(`
    <div class="cell" style="width: ${columnWidthPercents[0]}%; border-bottom: none;"></div>
    <div class="cell" style="width: ${columnWidthPercents[1]}%; border-bottom: none;"></div>
    <div class="cell" style="width:  ${columnWidthPercents[2]}%; border-bottom: none;"></div>
    <div class="cell" style="width:  ${columnWidthPercents[3]}%; border-bottom: none;"></div>
    <div class="cell" style="width:  ${columnWidthPercents[4]}%; border-bottom: none;"></div>
    <div class="cell" style="width:  ${columnWidthPercents[5]}%; border-bottom: none;"></div>
    <div class="cell" style="width:  ${columnWidthPercents[6]}%; border-bottom: none;"></div>
    <div class="cell" style="width:  ${columnWidthPercents[7]}%; border-bottom: none;"></div>
    <div class="cell" style="width:  ${columnWidthPercents[8]}%; border-bottom: none;"></div>
    <div class="cell" style="width:  ${columnWidthPercents[9]}%; border-bottom: none;"></div>
    <div class="cell" style="width:  ${columnWidthPercents[10]}%; border-bottom: none;"></div><!-- New columns -->
    <div class="cell" style="width:  ${columnWidthPercents[11]}%; border-bottom: none;"></div><!-- New columns -->
    <div class="cell" style="width:  ${columnWidthPercents[12]}%; border-bottom: none;"></div><!-- New columns -->
    <div class="cell" style="width:  ${columnWidthPercents[13]}%; border-bottom: none;"></div><!-- New columns -->
    <div class="cell" style="width:  ${columnWidthPercents[14]}%; border-bottom: none;"></div><!-- New columns -->
    <div class="cell" style="width:  ${columnWidthPercents[15]}%; border-bottom: none;"></div><!-- New columns -->
    <div class="cell" style="width:  ${columnWidthPercents[16]}%; border-bottom: none;"></div><!-- New columns -->
`);

const $marketFilterHeader = $("#airplaneCanvas .mainPanel .section .table .table-header:first");
$marketFilterHeader.addClass("bac-market-filter-header");

if (!document.getElementById("bac-market-filter-style")) {
    $(`<style id="bac-market-filter-style">
        #airplaneCanvas .bac-market-filter-header {
            display: block;
            padding: 4px 0;
        }
        #airplaneCanvas .bac-market-filter-header .cell {
            border-bottom: none !important;
        }
        #airplaneCanvas .bac-market-filter-header .bac-market-filter-row {
            display: flex;
            flex-wrap: nowrap;
            align-items: center;
            gap: 6px 10px;
            width: 100%;
            overflow-x: auto;
            overflow-y: hidden;
        }
        #airplaneCanvas .bac-market-filter-header .bac-market-filter-row + .bac-market-filter-row {
            margin-top: 6px;
        }
        #airplaneCanvas .bac-market-filter-header .bac-market-filter-item {
            width: auto !important;
            min-width: 0;
            display: inline-flex;
            align-items: center;
            gap: 4px;
            white-space: nowrap;
        }
        #airplaneCanvas .bac-market-filter-header .bac-market-filter-item input[type="text"] {
            width: 64px;
        }
        #airplaneCanvas .bac-market-filter-header .bac-market-size-cell {
            display: inline-flex;
            align-items: center;
            flex-wrap: nowrap;
            gap: 4px 8px;
            min-width: 360px;
        }
        #airplaneCanvas .bac-market-filter-header .bac-market-size-cell label,
        #airplaneCanvas .bac-market-filter-header .bac-market-toggle-cell label {
            display: inline-flex;
            align-items: center;
            gap: 3px;
            margin: 0;
        }
        #airplaneCanvas .bac-market-filter-header .bac-market-toggle-cell {
            margin-left: auto;
            gap: 8px;
        }
        #airplaneCanvas .bac-market-filter-header .bac-market-reset-btn {
            padding: 1px 6px;
            font-size: 11px;
            line-height: 1.4;
            cursor: pointer;
            border: 1px solid rgba(255, 255, 255, 0.3);
            border-radius: 3px;
            background: rgba(255, 255, 255, 0.1);
            color: inherit;
        }
        #airplaneCanvas .bac-market-filter-header .bac-market-reset-btn:hover {
            background: rgba(255, 255, 255, 0.22);
        }
        @media (max-width: 1450px) {
            #airplaneCanvas .bac-market-filter-header .bac-market-toggle-cell {
                margin-left: 0;
            }
            #airplaneCanvas .bac-market-filter-header .bac-market-size-cell {
                min-width: 240px;
            }
        }
    </style>`).appendTo("head");
}

$marketFilterHeader.append(`
    <div class="bac-market-filter-row bac-market-filter-row-1">
        <div class="cell detailsSelection bac-market-filter-item">Dist: <input type="text" id="flightRange" value="${DEFAULT_MIN_FLIGHT_RANGE_FILTER}" /></div>
        <div class="cell detailsSelection bac-market-filter-item">Runway: <input type="text" id="runway" value="${DEFAULT_RUNWAY_LENGTH_FILTER}" /></div>
        <div class="cell detailsSelection bac-market-filter-item">Min Cap Total: <input type="text" id="min_capacity" value="${DEFAULT_MIN_CAPACITY_FILTER}" /></div>
        <div class="cell detailsSelection bac-market-filter-item">Min Seats/Rot: <input type="text" id="min_capacity_per_rotation" value="${DEFAULT_MIN_CAPACITY_PER_ROTATION_FILTER}" /></div>
        <div class="cell detailsSelection bac-market-filter-item">Min Circ: <input type="text" id="min_circulation" value="${DEFAULT_MIN_PLANES_IN_CIRCULATION_FILTER}" /></div>
        <div class="cell detailsSelection bac-market-filter-item">Max Scheduled: <input type="text" id="max_scheduled" value="${DEFAULT_MAX_SCHEDULED_FILTER}" /></div>
    </div>
    <div class="bac-market-filter-row bac-market-filter-row-2">
        <div class="cell detailsSelection bac-market-filter-item">Ticket (Eco): <input type="text" id="assumed_economy_ticket_price" value="${DEFAULT_ASSUMED_ECONOMY_TICKET_PRICE}" /></div>
        <div class="cell detailsSelection bac-market-filter-item" title="Oil price ($/barrel); auto-filled from current market oil price">Fuel: <input type="text" id="fuel_price" value="${DEFAULT_FUEL_PRICE}" /></div>
        <div class="cell detailsSelection bac-market-filter-item bac-market-size-cell">
            Size:
            <label for="size_filter_light" title="7-68 pax">Light <input type="checkbox" id="size_filter_light" checked /></label>
            <label for="size_filter_regional" title="72-150 pax">Regional <input type="checkbox" id="size_filter_regional" checked /></label>
            <label for="size_filter_medium" title="156-250 pax">Medium <input type="checkbox" id="size_filter_medium" checked /></label>
            <label for="size_filter_large" title="266-853 pax">Large <input type="checkbox" id="size_filter_large" checked /></label>
        </div>
        <div class="cell detailsSelection bac-market-filter-item bac-market-toggle-cell">
            <label for="owned_only">Owned <input type="checkbox" id="owned_only" /></label>
            <label for="use_flight_total" title="Re-price fuel from $70/bbl accounting base to the Fuel input ($/bbl)">Oil-Adj Fuel <input type="checkbox" id="use_flight_total" /></label>
            <button type="button" id="bac_market_reset_filters" class="bac-market-reset-btn" title="Reset Airplane Market filters and sort to defaults">Reset</button>
        </div>
    </div>
`);

restoreAirplaneMarketPrefs();


$("#airplaneCanvas .mainPanel").css({width: "72%"});
$("#airplaneCanvas .sidePanel").css({width: "28%"});
$("#airplaneCanvas .mainPanel .section .detailsGroup .market.details").attr({style: 'width: 100%; height: calc(100% - 30px); display: block;'});

$('[data-sort-property="totalOwned"]').text('Owned')
$('[data-sort-property="totalOwned"]').attr({style: 'width: 6%;'});


var newDataFilterElements = [
    '#flightRange',
    '#runway',
    '#min_capacity',
    '#min_capacity_per_rotation',
    '#min_circulation',
    '#max_scheduled',
    '#assumed_economy_ticket_price',
    '#size_filter_light',
    '#size_filter_regional',
    '#size_filter_medium',
    '#size_filter_large',
    '#fuel_price',
    '#owned_only',
    '#use_flight_total',
]

$('#fuel_price').on('input change', function() {
    fuelPriceUserEdited = true;
    saveAirplaneMarketPrefs();
});

$('#bac_market_reset_filters').on('click', function() {
    resetAirplaneMarketPrefs();
});

for (var el of newDataFilterElements) {
    $(el).change(function() {
        saveAirplaneMarketPrefs();
        unsafeWindow.updateAirplaneModelTable();
    });
}

//* Link Cost Preview

let _updatePlanLinkInfo = unsafeWindow.updatePlanLinkInfo;
let _updateTotalValues = unsafeWindow.updateTotalValues;

unsafeWindow.latestActiveLink = null;

let activeLink;
let idFrom = -1;
let idTo = -1;
let airportFrom;
let airportTo;
let _modelId = -1;
let queuedModelInfoRefresh = false;

let observer = new MutationObserver(function(mutations) {
    if (queuedModelInfoRefresh) {
        return;
    }

    queuedModelInfoRefresh = true;
    requestAnimationFrame(() => {
        queuedModelInfoRefresh = false;
        updateModelInfo(_modelId);
    });
});

const planLinkServiceLevelEl = document.getElementById('planLinkServiceLevel');
if (planLinkServiceLevelEl) {
    observer.observe(
        planLinkServiceLevelEl, {
            attributes: true,
            attributeFilter: ['value']
        }
    );
}

unsafeWindow.updateTotalValues = function(){
    _updateTotalValues();
    unsafeWindow.updateModelInfo(_modelId);
}

unsafeWindow.updatePlanLinkInfo = function(linkInfo, isRefresh){
    //console.log(linkInfo);
    unsafeWindow.latestActiveLink = activeLink = linkInfo;

    for (let model of activeLink.modelPlanLinkInfo){
        for (let airplane of model.airplanes){
            airplane.airplane.frequency = airplane.frequency;
        }
    }

    airportFrom = airports.find(a => a.id == linkInfo.fromAirportId)
    airportTo = airports.find(a => a.id == linkInfo.toAirportId)

    const currentAirline = getActiveAirline();
    if (
        currentAirline &&
        currentAirline.id &&
        cachedMaintenanceFactorState.airlineId !== currentAirline.id &&
        !cachedMaintenanceFactorState.promise
    ) {
        getMaintenanceFactor(currentAirline.id).then(() => {
            if (_modelId !== -1 && activeLink) {
                unsafeWindow.updateModelInfo(_modelId);
            }
        });
    }

    _updatePlanLinkInfo(linkInfo, isRefresh);
}

let _updateModelInfo = unsafeWindow.updateModelInfo;

unsafeWindow.updateModelInfo = function(modelId) {
    if (_modelId != modelId){
        _updateModelInfo(modelId);
    }
    _modelId = modelId;

    let model = loadedModelsById[modelId];
    if (!model || !activeLink || !airportFrom || !airportTo) {
        return;
    }
    let linkModel = activeLink.modelPlanLinkInfo.find(plane => plane.modelId == modelId);
    if (!linkModel) {
        return;
    }

    let serviceLevel = parseInt($("#planLinkServiceLevel").val(), 10);
    let frequency = 0;

    const maintenanceQuality = getActiveAirlineMaintenanceQuality();
    const maintenanceFactor = getCachedMaintenanceFactorSync();

    let maintenance = 0;
    let depreciationRate = 0;
    let classWeeklyCapacity = { economy: 0, business: 0, first: 0 };
    let hasClassCapacity = false;

    for (let row of $(".frequencyDetail .airplaneRow")) {
        let airplane = $(row).data("airplane");
        if (!airplane) {
            continue;
        }
        let freq = parseInt($(row).children(".frequency").val(), 10) || 0;
        if (freq <= 0) {
            continue;
        }
        let futureFreq = freq - (airplane.frequency || 0);
        let flightTime = freq * 2 * (linkModel.duration + model.turnaroundTime);

        let availableFlightMinutes = airplane.availableFlightMinutes - (futureFreq * 2 * (linkModel.duration + model.turnaroundTime));
        let totalUsedMinutes = airplane.maxFlightMinutes - availableFlightMinutes;
        if (totalUsedMinutes <= 0) {
            continue;
        }

        let assignmentWeight = flightTime / totalUsedMinutes;
        let planeUtilisation = totalUsedMinutes / airplane.maxFlightMinutes;

        depreciationRate += computeWeeklyDepreciation(model, planeUtilisation, assignmentWeight);
        maintenance += computeWeeklyMaintenance(model, assignmentWeight, maintenanceQuality, maintenanceFactor);

        if (airplane.configuration) {
            hasClassCapacity = true;
            classWeeklyCapacity.economy += (airplane.configuration.economy || 0) * freq;
            classWeeklyCapacity.business += (airplane.configuration.business || 0) * freq;
            classWeeklyCapacity.first += (airplane.configuration.first || 0) * freq;
        }

        frequency += freq;
    }

    if (frequency === 0) {
        frequency = Math.floor(MAX_FLIGHT_MINUTES / ((linkModel.duration + model.turnaroundTime) * 2));

        let flightTime = frequency * 2 * (linkModel.duration + model.turnaroundTime);
        let planeUtilisation = flightTime / MAX_FLIGHT_MINUTES;

        depreciationRate += computeWeeklyDepreciation(model, planeUtilisation, 1.0);
        maintenance += computeWeeklyMaintenance(model, 1.0, maintenanceQuality, maintenanceFactor);
    }

    const totalWeeklySeats = hasClassCapacity
        ? (classWeeklyCapacity.economy + classWeeklyCapacity.business + classWeeklyCapacity.first)
        : (model.capacity * frequency);

    const fuelCost = computeFuelCost(model.fuelBurn, activeLink.distance, frequency, 1.0);
    const crewCost = hasClassCapacity
        ? computeCrewCost(linkModel.duration, classWeeklyCapacity)
        : computeCrewCost(linkModel.duration, totalWeeklySeats);
    const airportFees = computeAirportFeesPerFlight(model, airportFrom, airportTo, activeAirline) * frequency;
    const servicesCost = computeInflightCost(linkModel.duration, totalWeeklySeats, serviceLevel);
    const nonFuelCost = crewCost + airportFees + depreciationRate + servicesCost + maintenance;
    const cost = fuelCost + nonFuelCost;
    const costPerPax = totalWeeklySeats > 0 ? (cost / totalWeeklySeats) : 0;
    const fuelPrice = getFuelPriceInputValue();
    const oilAdjustedCostPerPax = getOilAdjustedCostPerPax(nonFuelCost, fuelCost, totalWeeklySeats, fuelPrice);

    const flightTypeKey = activeLink.flightType
        ? normalizeFlightTypeKey(activeLink.flightType)
        : getFlightTypeKeyFromAirports(airportFrom, airportTo, activeLink.distance);
    const staffBreakdown = calculateOfficeStaffBreakdown(
        airportFrom.id,
        flightTypeKey,
        frequency,
        totalWeeklySeats,
        activeAirline
    );
    const staffTotal = staffBreakdown.total;

    $('#airplaneModelDetails #FCPF').text("$" + commaSeparateNumber(Math.floor(fuelCost)));
    $('#airplaneModelDetails #CCPF').text("$" + commaSeparateNumber(Math.floor(crewCost)));
    $('#airplaneModelDetails #AFPF').text("$" + commaSeparateNumber(airportFees));
    $('#airplaneModelDetails #depreciation').text("$" + commaSeparateNumber(Math.floor(depreciationRate)));
    $('#airplaneModelDetails #SSPF').text("$" + commaSeparateNumber(Math.floor(servicesCost)));
    $('#airplaneModelDetails #maintenance').text("$" + commaSeparateNumber(Math.floor(maintenance)));
    $('#airplaneModelDetails #cpp').text("$" + commaSeparateNumber(Math.floor(costPerPax)) + " * " + totalWeeklySeats);
    $('#airplaneModelDetails #cpp_with_fuel').text("$" + commaSeparateNumber(Math.floor(oilAdjustedCostPerPax)) + " (oil @$" + formatFuelPriceLabel(fuelPrice) + "/bbl)");
    $('#airplaneModelDetails #cps').text(staffTotal > 0 ? ("$" + commaSeparateNumber(Math.floor(cost / staffTotal)) + " * " + staffTotal) : "-");
}

$("#airplaneModelDetails #speed").parent().after(`
<div class="table-row">
    <div class="label">&#8205;</div>
</div>
<div class="table-row">
    <div class="label">
        <h5>--  Costs  --</h5>
    </div>
</div>
<div class="table-row">
    <div class="label">
        <h5>Fuel cost:</h5>
    </div>
    <div class="value" id="FCPF"></div>
</div>
<div class="table-row">
    <div class="label">
        <h5>Crew cost:</h5>
    </div>
    <div class="value" id="CCPF"></div>
</div>
<div class="table-row">
    <div class="label">
        <h5>Airport fees:</h5>
    </div>
    <div class="value" id="AFPF"></div>
</div>
<div class="table-row">
    <div class="label">
        <h5>Depreciation:</h5>
    </div>
    <div class="value" id="depreciation"></div>
</div>
<div class="table-row">
    <div class="label">
        <h5>Service supplies:</h5>
    </div>
    <div class="value" id="SSPF"></div>
</div>
<div class="table-row">
    <div class="label">
        <h5>Maintenance:</h5>
    </div>
    <div class="value" id="maintenance"></div>
</div>
<div class="table-row">
    <div class="label">
        <h5>Cost per PAX:</h5>
    </div>
    <div class="value" id="cpp"></div>
</div>
<div class="table-row">
    <div class="label">
        <h5>Cost/PAX (oil-adj):</h5>
    </div>
    <div class="value" id="cpp_with_fuel"></div>
</div>
<div class="table-row">
    <div class="label">
        <h5>Cost per staff:</h5>
    </div>
    <div class="value" id="cps"></div>
</div>
<div class="table-row">
    <div class="label">&#8205;</div>
</div>`);

(function() {
    'use strict';

    unsafeWindow.researchFlight = async function researchFlight(fromAirportId, toAirportId) {
        if (fromAirportId && toAirportId) {
            $('body .loadingSpinner').show();
            const result = await _request("research-link/" + fromAirportId + "/" + toAirportId).finally(() => $('body .loadingSpinner').hide());

            $("#searchCanvas").data(result);
            var fromAirport = result.fromAirport;
            var toAirport = result.toAirport;
            loadAirportImage(fromAirport.id, $('#researchSearchResult img.fromAirport'));
            loadAirportImage(toAirport.id, $('#researchSearchResult img.toAirport'));
            $("#researchSearchResult .fromAirportText").text(result.fromAirportText).attr("onclick", `showAirportDetails(${fromAirport.id})`);
            $("#researchSearchResult .fromAirport .population").text(commaSeparateNumber(result.fromAirport.population));
            $("#researchSearchResult .fromAirport .incomeLevel").text(result.fromAirport.incomeLevel);
            $("#researchSearchResult .toAirportText").text(result.toAirportText).attr("onclick", `showAirportDetails(${toAirport.id})`);
            populateNavigation($("#researchSearchResult"));
            $("#researchSearchResult .toAirport .population").text(commaSeparateNumber(result.toAirport.population));
            $("#researchSearchResult .toAirport .incomeLevel").text(result.toAirport.incomeLevel);
            $("#researchSearchResult .relationship").html(getCountryFlagImg(result.fromAirport.countryCode) + "&nbsp;vs&nbsp;" + getCountryFlagImg(result.toAirport.countryCode) + getCountryRelationshipDescription(result.mutualRelationship));
            $("#researchSearchResult .distance").text(result.distance);
            $("#researchSearchResult .flightType").text(result.flightType);
            $("#researchSearchResult .demand").text(toLinkClassValueString(result.directDemand));

            var $breakdown = $("#researchSearchResult .directDemandBreakdown");
            $breakdown.find(".fromAirport .airportLabel").empty().append(getAirportSpan(fromAirport));
            $breakdown.find(".fromAirport .businessDemand").text(toLinkClassValueString(result.fromAirportBusinessDemand));
            $breakdown.find(".fromAirport .touristDemand").text(toLinkClassValueString(result.fromAirportTouristDemand));
            $breakdown.find(".toAirport .airportLabel").empty().append(getAirportSpan(toAirport));
            $breakdown.find(".toAirport .businessDemand").text(toLinkClassValueString(result.toAirportBusinessDemand));
            $breakdown.find(".toAirport .touristDemand").text(toLinkClassValueString(result.toAirportTouristDemand));

            $("#researchSearchResult .table.links").empty();
            const $headerRow = $(`
                <div class='table-header'>
                    <div class="cell" style="width: 25%;"><h5>Airline</h5></div>
                    <div class="cell" style="width: 25%;"><h5>Aircraft</h5></div>
                    <div class="cell" style="width: 15%;"><h5>Price</h5></div>
                    <div class="cell" style="width: 15%;"><h5>Capacity</h5></div>
                    <div class="cell" style="width: 10%;"><h5>Quality</h5></div>
                    <div class="cell" style="width: 10%;"><h5>Freq.</h5></div>
                </div>
            `);
            $('#researchSearchResult .table.links').append($headerRow);

            if (Object.values(loadedModelsById).length == 0) {
                await loadAirplaneModels();
            }

            const usedModels = [];

            $.each(result.links, function(index, link) {
                const defaultPriceEconomy = computeStandardPriceJS(result.distance, result.flightType, 'ECONOMY');
                const defaultPriceBusiness = computeStandardPriceJS(result.distance, result.flightType, 'BUSINESS');
                const defaultPriceFirst = computeStandardPriceJS(result.distance, result.flightType, 'FIRST');

                let displayedPriceString = toLinkClassValueString(link.price, "$");
                let pricesArray = displayedPriceString
                                    .replace(/\$/g, '')
                                    .split(' / ')
                                    .map(p => parseFloat(p.trim()));

                let actualPriceEconomy = pricesArray[0];
                let actualPriceBusiness = pricesArray[1];
                let actualPriceFirst = pricesArray[2];

                let percentageString = "";
                if (pricesArray.length === 3 && Number.isFinite(actualPriceEconomy) && Number.isFinite(actualPriceBusiness) && Number.isFinite(actualPriceFirst) &&
                    defaultPriceEconomy > 0 && defaultPriceBusiness > 0 && defaultPriceFirst > 0) {

                    const percEconomy = ((actualPriceEconomy / defaultPriceEconomy) * 100).toFixed(0) + '%';
                    const percBusiness = ((actualPriceBusiness / defaultPriceBusiness) * 100).toFixed(0) + '%';
                    const percFirst = ((actualPriceFirst / defaultPriceFirst) * 100).toFixed(0) + '%';
                    percentageString = `<br><span class='price-percentage'>${percEconomy} / ${percBusiness} / ${percFirst}</span>`;
                } else {
                    percentageString = `<br><span class='price-percentage'>N/A</span>`;
                }

                var $row = $("<div class='table-row'>" +
                    "<div class='cell' style='width: 25%;'>" + link.airlineName + "</div>" +
                    "<div class='cell' style='width: 25%;'>" + link.modelName + "</div>" +
                    "<div class='cell' style='width: 15%;'>" + displayedPriceString + percentageString + "</div>" +
                    "<div class='cell' style='width: 15%;'>" + toLinkClassValueString(link.capacity) + "</div>" +
                    "<div class='cell' style='width: 10%;'>" + link.computedQuality + "</div>" +
                    "<div class='cell' style='width: 10%;'>" + link.frequency + "</div>" +
                    "</div>");
                $('#researchSearchResult .table.links').append($row);
                usedModels.push(link.modelId);
            });

            if (result.links.length == 0) {
                $('#researchSearchResult .table.links').append("<div class='table-row'><div class='cell' style='width: 25%;'>-</div><div class='cell' style='width: 25%;'>-</div><div class='cell' style='width: 15%;'>-</div><div class='cell' style='width: 15%;'>-</div><div class='cell' style='width: 10%;'>-</div><div class='cell' style='width: 10%;'>-</div></div>");
            }
            assignAirlineColors(result.consumptions, "airlineId");
            plotPie(result.consumptions, null, $("#researchSearchResult .linksPie"), "airlineName", "soldSeats");
            $('#researchSearchResult').show();

            const minRunway = Math.min(fromAirport.runwayLength, toAirport.runwayLength);
            const distance = result.distance;

            var arrayModels = Object.values(loadedModelsById).map(model => ({ ...model, used: usedModels.includes(model.id) }));
            arrayModels = sortPreserveOrder(arrayModels, "used", false);

            var $select = $("#researchFlightModelSelect").empty();
            var selectedModelId = result.links.length > 0 ? result.links[0].modelId : null;
            $.each(arrayModels, function(id, model) {
                if (model.range >= distance && model.runwayRequirement <= minRunway) {
                    if (selectedModelId === null) selectedModelId = model.id;
                    let flightDuration = calcFlightTime(model, distance);
                    let frequency = Math.floor(MAX_FLIGHT_MINUTES / ((flightDuration + model.turnaroundTime) * 2));
                    var $option = $("<option></option>").attr("value", model.id).text(model.name + " (" + frequency + ")");
                    if(model.used) $option.addClass("highlight-text");
                    $select.append($option);
                }
            });
            if (selectedModelId) {
                $select.val(selectedModelId);
                researchUpdateModelInfo(selectedModelId);
            }
        }
    }
})();

function _genericUpdateModelInfo(modelId, routeInfo, containerSelector, serviceLevel) {
    let model = loadedModelsById[modelId];
    if (!model || !routeInfo || !routeInfo.fromAirport || !routeInfo.toAirport) {
        return;
    }
    let $container = $(containerSelector);

    const currentAirline = getActiveAirline();
    if (
        currentAirline &&
        currentAirline.id &&
        cachedMaintenanceFactorState.airlineId !== currentAirline.id &&
        !cachedMaintenanceFactorState.promise
    ) {
        getMaintenanceFactor(currentAirline.id).then(() => {
            _genericUpdateModelInfo(modelId, routeInfo, containerSelector, serviceLevel);
        });
    }

    $container.find('.selectedModel').val(modelId);
    $container.find('#modelName').text(model.name);
    // Basic model details
    let detailsHtml = `
        <div class="table-row"><div class="label"><h5>Family:</h5></div><div class="value modelFamily">${model.family}</div></div>
        <div class="table-row"><div class="label"><h5>Max Capacity:</h5></div><div class="value" id="capacity">${model.capacity}</div></div>
        <div class="table-row"><div class="label"><h5>Max Flying Range:</h5></div><div class="value" id="range">${model.range}km</div></div>
        <div class="table-row"><div class="label"><h5>Fuel Burn:</h5></div><div class="value" id="fuelBurn">${model.fuelBurn}</div></div>
        <div class="table-row"><div class="label"><h5>Category:</h5></div><div class="value" id="airplaneType">${model.airplaneType}</div></div>
        <div class="table-row"><div class="label"><h5>Turnaround Time:</h5></div><div class="value"><span class="turnaroundTime">${model.turnaroundTime}</span>&nbsp;min</div></div>
        <div class="table-row"><div class="label"><h5>Runway requirement:</h5></div><div class="value"><span class="runwayRequirement">${model.runwayRequirement}</span>&nbsp;m</div></div>
        <div class="table-row"><div class="label"><h5>Speed:</h5></div><div class="value" id="speed">${model.speed}km/h</div></div>
        <div class="table-row"><div class="label">&#8205;</div></div>
        <div class="table-row"><div class="label"><h5>-- Costs --</h5></div></div>`;

    // Cost calculations using verified game formulas
    const duration = calcFlightTime(model, routeInfo.distance);
    const frequency = Math.floor(MAX_FLIGHT_MINUTES / ((duration + model.turnaroundTime) * 2));
    const flightTime = frequency * 2 * (duration + model.turnaroundTime);
    const planeUtilisation = flightTime / MAX_FLIGHT_MINUTES;
    const totalWeeklySeats = model.capacity * frequency;

    const maintenanceQuality = getActiveAirlineMaintenanceQuality();
    const maintenanceFactor = getCachedMaintenanceFactorSync();

    const depreciationRate = computeWeeklyDepreciation(model, planeUtilisation, 1.0);
    const maintenance = computeWeeklyMaintenance(model, 1.0, maintenanceQuality, maintenanceFactor);
    const fuelCost = computeFuelCost(model.fuelBurn, routeInfo.distance, frequency, 1.0);
    const crewCost = computeCrewCost(duration, totalWeeklySeats);
    const airportFees = computeAirportFeesPerFlight(model, routeInfo.fromAirport, routeInfo.toAirport, activeAirline) * frequency;
    const servicesCost = computeInflightCost(duration, totalWeeklySeats, serviceLevel);

    const nonFuelCost = crewCost + airportFees + depreciationRate + servicesCost + maintenance;
    const totalCost = fuelCost + nonFuelCost;
    const costPerPax = totalWeeklySeats > 0 ? (totalCost / totalWeeklySeats) : 0;
    const fuelPrice = getFuelPriceInputValue();
    const oilAdjustedCostPerPax = getOilAdjustedCostPerPax(nonFuelCost, fuelCost, totalWeeklySeats, fuelPrice);

    detailsHtml += `
        <div class="table-row"><div class="label"><h5>Fuel cost:</h5></div><div class="value" id="FCPF">$${commaSeparateNumber(Math.floor(fuelCost))}</div></div>
        <div class="table-row"><div class="label"><h5>Crew cost:</h5></div><div class="value" id="CCPF">$${commaSeparateNumber(Math.floor(crewCost))}</div></div>
        <div class="table-row"><div class="label"><h5>Airport fees:</h5></div><div class="value" id="AFPF">$${commaSeparateNumber(airportFees)}</div></div>
        <div class="table-row"><div class="label"><h5>Depreciation:</h5></div><div class="value" id="depreciation">$${commaSeparateNumber(Math.floor(depreciationRate))}</div></div>
        <div class="table-row"><div class="label"><h5>Service supplies:</h5></div><div class="value" id="SSPF">$${commaSeparateNumber(Math.floor(servicesCost))}</div></div>
        <div class="table-row"><div class="label"><h5>Maintenance:</h5></div><div class="value" id="maintenance">$${commaSeparateNumber(Math.floor(maintenance))}</div></div>
        <div class="table-row"><div class="label"><h5>Cost per PAX:</h5></div><div class="value" id="cpp">$${commaSeparateNumber(Math.floor(costPerPax))}</div></div>
        <div class="table-row"><div class="label"><h5>Cost/PAX (oil-adj):</h5></div><div class="value" id="cpp_with_fuel">$${commaSeparateNumber(Math.floor(oilAdjustedCostPerPax))} (oil @$${formatFuelPriceLabel(fuelPrice)}/bbl)</div></div>
        <div class="table-row"><div class="label">&#8205;</div></div>`;

    $container.find('#cpp-costs-container').html(detailsHtml);

    $container.find('.manufacturer').html(`<span>${model.manufacturer}&nbsp;</span>`).append(getCountryFlagImg(model.countryCode));
    $container.find('.price').text("$" + commaSeparateNumber(model.price));
    $container.find('#lifespan').text(model.lifespan / 52 + " years");
    if (model.constructionTime == 0) {
        $container.find('.delivery').text("immediate").removeClass('warning');
        $container.find('.add').text('Purchase');
    } else {
        $container.find('.delivery').text(model.constructionTime + " weeks").addClass('warning');
        $container.find('.add').text('Place Order');
    }
    model.rejection ? disableButton($container.find('.add'), model.rejection) : enableButton($container.find('.add'));
}

unsafeWindow.researchUpdateModelInfo = function(modelId) {
    let routeInfo = $("#searchCanvas").data();
    _genericUpdateModelInfo(modelId, routeInfo, '#researchAirplaneModelDetails', 40); // 40 is default service level
};

unsafeWindow.linkUpdateModelInfo = function(modelId) {
    let routeInfo = $("#detailsPanel").data();
    _genericUpdateModelInfo(modelId, routeInfo, '#airplaneModelDetails', routeInfo.rawQuality);
};

if (REMOVE_MOVING_BACKGROUND === true) {
    setTimeout(() => {
        $('body').attr({style:`background: ${SOLID_BACKGROUND_COLOR};background-color: ${SOLID_BACKGROUND_COLOR};background-image: none;`});
    },1500);
}

console.log(`${GM_info.script.name} (${GM_info.script.version}) loaded`);
