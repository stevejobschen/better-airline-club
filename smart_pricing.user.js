// ==UserScript==
// @name         BAC Smart Pricing & What-If Simulator
// @namespace    http://tampermonkey.net/
// @version      1.1.0
// @description  Game-accurate Optimal Price Estimator & What-If Profit/Cost Simulator for Airline Club Plan/Edit Link
// @author       stevejobschen
// @match        https://*.airline-club.com/*
// @grant        unsafeWindow
// @downloadURL  https://raw.githubusercontent.com/stevejobschen/better-airline-club/main/smart_pricing.user.js
// @updateURL    https://raw.githubusercontent.com/stevejobschen/better-airline-club/main/smart_pricing.user.js
// ==/UserScript==

/* global
   $, GM_info, unsafeWindow,
   activeAirline, airports, commaSeparateNumber, currentCycle,
   loadedModelsById, planLinkInfo, planLinkInfoByModel, selectedModelId
*/

(function() {
    'use strict';

    // =========================================================================
    // Configuration & Verified Airline Club Simulation Constants
    // =========================================================================

    const STORAGE_KEY_COLLAPSED = 'bac_smart_pricing_collapsed_v1';
    const HISTORY_CYCLE_COUNT = 52;

    // Exact constants verified against patsonluk/airline Scala backend
    const DEFAULT_OIL_PRICE = 70; // OilPrice.DEFAULT_PRICE
    const MAX_FLIGHT_MINUTES = 4 * 24 * 60; // Airplane.MAX_FLIGHT_MINUTES (5760)
    const FUEL_UNIT_COST = 0.0043; // LinkSimulation.FUEL_UNIT_COST
    const BASE_INFLIGHT_COST = 20; // LinkSimulation.BASE_INFLIGHT_COST
    const LOUNGE_PER_VISITOR_CHARGE = 100; // Lounge.PER_VISITOR_CHARGE
    const LINK_COST_TOLERANCE_FACTOR = 0.9; // PassengerSimulation.LINK_COST_TOLERANCE_FACTOR
    const MAX_SATISFACTION_RATIO = 0.7; // Computation.MAX_SATISFACTION_PRICE_RATIO_THRESHOLD
    const MIN_SATISFACTION_RATIO = LINK_COST_TOLERANCE_FACTOR + 0.05; // 0.95
    const LOW_INCOME_THRESHOLD = 20000; // Country.LOW_INCOME_THRESHOLD

    const CLASSES = ['economy', 'business', 'first'];
    const CLASS_META = {
        economy: { key: 'economy', code: 'Y', label: 'Eco (Y)', inputId: '#planLinkEconomyPrice', spaceMultiplier: 1, resourceMultiplier: 1, priceMultiplier: 1, priceSensitivity: 1.0, durSensAppeal: 0.25 },
        business: { key: 'business', code: 'J', label: 'Biz (J)', inputId: '#planLinkBusinessPrice', spaceMultiplier: 2.5, resourceMultiplier: 2, priceMultiplier: 3, priceSensitivity: 0.9, durSensAppeal: 0.40 },
        first: { key: 'first', code: 'F', label: 'First (F)', inputId: '#planLinkFirstPrice', spaceMultiplier: 6, resourceMultiplier: 3, priceMultiplier: 9, priceSensitivity: 0.8, durSensAppeal: 0.55 },
    };

    const INFLIGHT_COST_PER_HOUR_BY_STAR = {
        0: 1,
        1: 1,
        2: 4,
        3: 8,
        4: 13,
        5: 20,
    };

    const BASE_SLOT_FEES_BY_SIZE = { 1: 50, 2: 50, 3: 80, 4: 150, 5: 250, 6: 350 };
    const SLOT_FEE_MULTIPLIER_BY_TYPE = {
        LIGHT: 1,
        SMALL: 1,
        REGIONAL: 3,
        MEDIUM: 8,
        LARGE: 12,
        X_LARGE: 15,
        JUMBO: 18,
        SUPERSONIC: 12,
    };

    // Representative FlightPreference archetypes matching FlightPreference.scala
    const PREFERENCE_ARCHETYPES = {
        Budget: {
            title: 'Budget',
            priceSensitivity: 1.35,
            qualitySensitivity: 0.5,
            loyaltySensitivity: 0,
            frequencyThreshold: 3,
            frequencySensitivity: 0.02,
            flightDurationSensitivity: 0,
            loungeLevelRequired: 0,
            meanNoise: 0.8,
            noiseSpread: 0.14,
            isElite: false,
        },
        Carefree: {
            title: 'Carefree',
            priceSensitivity: 0.75,
            qualitySensitivity: 0.5,
            loyaltySensitivity: 0,
            frequencyThreshold: 3,
            frequencySensitivity: 0.02,
            flightDurationSensitivity: 0,
            loungeLevelRequired: 0,
            meanNoise: 0.8,
            noiseSpread: 0.14,
            isElite: false,
        },
        Swift: {
            title: 'Swift',
            priceSensitivity: 0.9,
            qualitySensitivity: 0.5,
            loyaltySensitivity: 0,
            frequencyThreshold: 14,
            frequencySensitivity: 0.15,
            flightDurationSensitivity: 0.85,
            loungeLevelRequired: 0,
            meanNoise: 0.9,
            noiseSpread: 0.18,
            isElite: false,
        },
        Comprehensive: {
            title: 'Comprehensive',
            priceSensitivity: null, // uses class priceSensitivity
            qualitySensitivity: 1.0,
            loyaltySensitivity: 1.0,
            frequencyThreshold: 14,
            frequencySensitivity: 0.05,
            flightDurationSensitivity: null, // uses class durSensAppeal
            loungeLevelRequired: 0,
            meanNoise: 0.9,
            noiseSpread: 0.18,
            isElite: false,
        },
        'Brand Conscious': {
            title: 'Brand Conscious',
            priceSensitivity: null,
            qualitySensitivity: 1.0,
            loyaltySensitivity: 1.5,
            frequencyThreshold: 14,
            frequencySensitivity: 0.05,
            flightDurationSensitivity: null,
            loungeLevelRequired: 0,
            meanNoise: 0.9,
            noiseSpread: 0.18,
            isElite: false,
        },
        Elite: {
            title: 'Elite',
            priceSensitivity: null,
            qualitySensitivity: 1.0,
            loyaltySensitivity: 1.0,
            frequencyThreshold: 14,
            frequencySensitivity: 0.05,
            flightDurationSensitivity: null,
            loungeLevelRequired: 1,
            meanNoise: 0.9,
            noiseSpread: 0.18,
            isElite: true,
        },
    };

    const DEFAULT_PREFERENCE_WEIGHTS_BY_CLASS = {
        economy: { Budget: 0.30, Carefree: 0.25, Swift: 0.15, Comprehensive: 0.20, 'Brand Conscious': 0.10, Elite: 0.00 },
        business: { Budget: 0.05, Carefree: 0.10, Swift: 0.25, Comprehensive: 0.30, 'Brand Conscious': 0.15, Elite: 0.15 },
        first: { Budget: 0.00, Carefree: 0.05, Swift: 0.20, Comprehensive: 0.25, 'Brand Conscious': 0.15, Elite: 0.35 },
    };

    // =========================================================================
    // Safe Page-Global & Storage Helpers
    // =========================================================================

    function getActiveAirline() {
        if (typeof unsafeWindow !== 'undefined' && unsafeWindow.activeAirline !== undefined) {
            return unsafeWindow.activeAirline;
        }
        return typeof activeAirline !== 'undefined' ? activeAirline : null;
    }

    function getCurrentCycle() {
        if (typeof unsafeWindow !== 'undefined' && Number.isFinite(unsafeWindow.currentCycle)) {
            return unsafeWindow.currentCycle;
        }
        return (typeof currentCycle !== 'undefined' && Number.isFinite(currentCycle)) ? currentCycle : null;
    }

    function getAirportsList() {
        if (typeof unsafeWindow !== 'undefined' && Array.isArray(unsafeWindow.airports)) {
            return unsafeWindow.airports;
        }
        return (typeof airports !== 'undefined' && Array.isArray(airports)) ? airports : [];
    }

    function getModelsById() {
        if (typeof unsafeWindow !== 'undefined' && unsafeWindow.loadedModelsById) {
            return unsafeWindow.loadedModelsById;
        }
        return (typeof loadedModelsById !== 'undefined' && loadedModelsById) ? loadedModelsById : {};
    }

    function getAirportById(airportId) {
        const list = getAirportsList();
        return list.find(a => a && a.id == airportId) || null;
    }

    function getAirlineBaseForAirport(airportId, airline) {
        const current = airline || getActiveAirline();
        if (!current || !Array.isArray(current.baseAirports)) {
            return null;
        }
        return current.baseAirports.find(b => b && b.airportId == airportId) || null;
    }

    function clamp(val, min, max) {
        return Math.min(max, Math.max(min, val));
    }

    function formatCurrency(value, showSign = false) {
        if (!Number.isFinite(value)) {
            return 'N/A';
        }
        const rounded = Math.round(value);
        const absStr = typeof commaSeparateNumber === 'function'
            ? commaSeparateNumber(Math.abs(rounded))
            : Math.abs(rounded).toLocaleString('en-US');
        if (rounded < 0) {
            return `-$${absStr}`;
        }
        return (showSign && rounded > 0 ? '+' : '') + `$${absStr}`;
    }

    function safeStorageGet(key, fallback) {
        try {
            const v = localStorage.getItem(key);
            return v === null ? fallback : v;
        } catch (e) {
            return fallback;
        }
    }

    function safeStorageSet(key, val) {
        try {
            localStorage.setItem(key, String(val));
        } catch (e) {
            // Ignore storage errors
        }
    }

    function _request(url) {
        return new Promise((resolve, reject) => {
            $.ajax({
                type: 'GET',
                url: url,
                contentType: 'application/json; charset=utf-8',
                dataType: 'json',
                success: resolve,
                error: (...args) => reject(args),
            });
        });
    }

    // =========================================================================
    // Cycle-Scoped API Caches
    // =========================================================================

    const routeCache = {
        cycle: null,
        airlineId: null,
        expectedQuality: new Map(), // `${fromId}:${toId}:${queryId}` -> { Y, J, F }
        history: new Map(), // linkId -> LinkConsumptionDetails[]
        composition: new Map(), // linkId -> composition payload
        maintenanceFactor: null,
        maintenancePromise: null,
    };

    function ensureCacheScope(airlineId) {
        const cycle = getCurrentCycle();
        if (routeCache.cycle !== cycle || routeCache.airlineId !== airlineId) {
            routeCache.cycle = cycle;
            routeCache.airlineId = airlineId;
            routeCache.expectedQuality.clear();
            routeCache.history.clear();
            routeCache.composition.clear();
            routeCache.maintenanceFactor = null;
            routeCache.maintenancePromise = null;
        }
    }

    async function fetchExpectedQuality(airlineId, fromId, toId, queryId) {
        ensureCacheScope(airlineId);
        const key = `${fromId}:${toId}:${queryId}`;
        if (routeCache.expectedQuality.has(key)) {
            return routeCache.expectedQuality.get(key);
        }
        try {
            const data = await _request(`airlines/${airlineId}/expectedQuality/${fromId}/${toId}/${queryId}`);
            const normalized = {
                economy: Number.isFinite(data && data.Y) ? data.Y : 50,
                business: Number.isFinite(data && data.J) ? data.J : 65,
                first: Number.isFinite(data && data.F) ? data.F : 80,
            };
            routeCache.expectedQuality.set(key, normalized);
            return normalized;
        } catch (e) {
            return { economy: 50, business: 65, first: 80 };
        }
    }

    async function fetchLinkHistory(airlineId, linkId) {
        ensureCacheScope(airlineId);
        if (!linkId) {
            return [];
        }
        if (routeCache.history.has(linkId)) {
            return routeCache.history.get(linkId);
        }
        try {
            const data = await _request(`airlines/${airlineId}/link-consumptions/${linkId}?cycleCount=${HISTORY_CYCLE_COUNT}`);
            const list = Array.isArray(data) ? data : [];
            routeCache.history.set(linkId, list);
            return list;
        } catch (e) {
            return [];
        }
    }

    async function fetchLinkComposition(airlineId, linkId) {
        ensureCacheScope(airlineId);
        if (!linkId) {
            return null;
        }
        if (routeCache.composition.has(linkId)) {
            return routeCache.composition.get(linkId);
        }
        try {
            const data = await _request(`airlines/${airlineId}/link-composition/${linkId}`);
            routeCache.composition.set(linkId, data);
            return data;
        } catch (e) {
            return null;
        }
    }

    async function fetchMaintenanceFactor(airlineId) {
        ensureCacheScope(airlineId);
        if (Number.isFinite(routeCache.maintenanceFactor)) {
            return routeCache.maintenanceFactor;
        }
        if (routeCache.maintenancePromise) {
            return routeCache.maintenancePromise;
        }
        routeCache.maintenancePromise = _request(`airlines/${airlineId}/maintenance-factor`)
            .then(res => {
                const factor = (res && Number.isFinite(res.factor)) ? res.factor : 1.0;
                routeCache.maintenanceFactor = factor;
                routeCache.maintenancePromise = null;
                return factor;
            })
            .catch(() => {
                routeCache.maintenanceFactor = 1.0;
                routeCache.maintenancePromise = null;
                return 1.0;
            });
        return routeCache.maintenancePromise;
    }

    // =========================================================================
    // Core Game Physics & Cost Math (Verified against patsonluk/airline)
    // =========================================================================

    function computeStandardPrice(distance, flightType, linkClassKey) {
        let remain = Math.max(0, Number(distance) || 0);
        let price = 100.0;
        const brackets = [
            [200, 0.25],
            [800, 0.125],
            [1000, 0.1],
            [Number.POSITIVE_INFINITY, 0.05],
        ];
        for (const [bracketDist, rate] of brackets) {
            if (remain <= 0) {
                break;
            }
            const seg = Math.min(remain, bracketDist);
            price += seg * rate;
            remain -= seg;
        }

        const ft = String(flightType || '').toLowerCase();
        let flightTypeMultiplier = 1.0;
        if (ft.includes('intercontinental')) {
            flightTypeMultiplier = 1.1;
        } else if (ft.includes('international')) {
            flightTypeMultiplier = 1.05;
        }

        const classMultiplier = (CLASS_META[linkClassKey] && CLASS_META[linkClassKey].priceMultiplier) || 1;
        const intermediate = Math.floor(price * flightTypeMultiplier * classMultiplier);
        return Math.floor(intermediate * 1.5);
    }

    function computeFlightDuration(speed, distance, isSupersonic = false) {
        if (!speed || speed <= 0 || !distance || distance <= 0) {
            return 0;
        }
        const effectiveSpeed = isSupersonic ? Math.floor(speed * 1.5) : speed;
        let remain = distance;
        let duration = 0;
        const speedLimits = [[300, 350], [400, 500], [400, 700]];
        for (const [bracketDist, maxSpeed] of speedLimits) {
            if (remain <= 0) {
                break;
            }
            const seg = Math.min(remain, bracketDist);
            duration += Math.floor(seg * 60 / Math.min(maxSpeed, effectiveSpeed));
            remain -= seg;
        }
        if (remain > 0) {
            duration += Math.floor(remain * 60 / effectiveSpeed);
        }
        return duration;
    }

    function computeStandardFlightDuration(distance) {
        const standardSpeed = distance <= 1000 ? 400 : (distance <= 2000 ? 600 : 800);
        return computeFlightDuration(standardSpeed, distance, false);
    }

    function computeLinkQuality(rawQuality, serviceQuality, avgCondition) {
        const rq = clamp(Number(rawQuality) || 0, 0, 100);
        const sq = clamp(Number(serviceQuality) || 0, 0, 100);
        const cond = clamp(Number.isFinite(avgCondition) ? avgCondition : 100, 0, 100);
        return Math.floor((rq / 100) * 30 + (sq / 100) * 50 + (cond / 100) * 20);
    }

    function computeQualityAdjustRatio(computedQuality, expectedQuality, qualitySensitivity) {
        const delta = computedQuality - expectedQuality;
        const GOOD_QUALITY_DELTA = 20;
        let priceAdjust;
        if (delta < 0) {
            priceAdjust = 1 - (delta / 100);
        } else if (delta < GOOD_QUALITY_DELTA) {
            priceAdjust = 1 - (delta / 100) * 0.5;
        } else {
            const extraDelta = delta - GOOD_QUALITY_DELTA;
            priceAdjust = 1 - (GOOD_QUALITY_DELTA / 100) * 0.5 - (extraDelta / 100) * 0.3;
        }
        return 1 + (priceAdjust - 1) * qualitySensitivity;
    }

    function computeTripDurationAdjustRatio(frequency, duration, distance, pref, linkClassKey) {
        const freq = Math.max(0, Number(frequency) || 0);
        const freqDelta = Math.max(-1, (pref.frequencyThreshold - freq) / pref.frequencyThreshold) * pref.frequencySensitivity;

        const durSens = pref.flightDurationSensitivity !== null
            ? pref.flightDurationSensitivity
            : CLASS_META[linkClassKey].durSensAppeal;

        let durDelta = 0;
        if (durSens > 0 && duration > 0 && distance > 0) {
            const stdDuration = computeStandardFlightDuration(distance);
            if (stdDuration > 0) {
                durDelta = Math.min(durSens, ((duration - stdDuration) / stdDuration) * durSens);
            }
        }
        return 1 + Math.max(-0.75, freqDelta + durDelta);
    }

    function computeLoungeAdjustRatio(distance, linkClassKey, pref, fromLoungeLevel, toLoungeLevel) {
        if (pref.loungeLevelRequired <= 0 || linkClassKey === 'economy') {
            return 1.0;
        }
        const req = pref.loungeLevelRequired;
        const distFactor = Math.max(0.5, Math.min(1.0, (distance || 0) / 10000));
        const reduceRate = (level) => {
            if (!level || level <= 0) {
                return 0;
            }
            // Lounge baseReduceRate in Airline Club: L1 ~ 0.05, L2 ~ 0.08, L3 ~ 0.11
            const base = level === 1 ? 0.05 : (level === 2 ? 0.08 : 0.11);
            return -1 * base * distFactor;
        };

        let fromDelta;
        if (fromLoungeLevel < req) {
            const step = distance <= 2000 ? 0.03 : (distance <= 5000 ? 0.10 : 0.15);
            fromDelta = (req - fromLoungeLevel) * step;
        } else {
            fromDelta = reduceRate(fromLoungeLevel);
        }

        let toDelta;
        if (toLoungeLevel < req) {
            const step = distance <= 2000 ? 0.05 : (distance <= 5000 ? 0.10 : 0.15);
            toDelta = (req - toLoungeLevel) * step;
        } else {
            toDelta = reduceRate(toLoungeLevel);
        }

        return Math.max(0.5, 1 + fromDelta + toDelta);
    }

    function computePerceivedCostForPref({
        price,
        standardPrice,
        linkClassKey,
        computedQuality,
        expectedQuality,
        frequency,
        duration,
        distance,
        fromLoungeLevel = 0,
        toLoungeLevel = 0,
        loyalty = 50,
    }, pref) {
        const stdP = Math.max(1, standardPrice);
        const priceSens = pref.priceSensitivity !== null
            ? pref.priceSensitivity
            : CLASS_META[linkClassKey].priceSensitivity;

        const priceAdjust = 1 + ((price - stdP) * priceSens) / stdP;
        let cost = stdP * priceAdjust;

        cost = cost * computeQualityAdjustRatio(computedQuality, expectedQuality, pref.qualitySensitivity);
        cost = cost * computeTripDurationAdjustRatio(frequency, duration, distance, pref, linkClassKey);

        if (pref.loyaltySensitivity > 0) {
            const loyalBase = 1 + (-0.1 + (clamp(loyalty, 0, 100) / 100) / 2.25) * pref.loyaltySensitivity;
            cost = cost / Math.max(0.5, loyalBase);
        }

        cost = cost * computeLoungeAdjustRatio(distance, linkClassKey, pref, fromLoungeLevel, toLoungeLevel);

        if (pref.isElite && computedQuality > 80) {
            const luxuryDiscount = 0.4 * (computedQuality - 80) / 20.0;
            cost = cost * (1 - luxuryDiscount);
        }

        const meanPerceived = Math.max(0, cost * pref.meanNoise);
        return {
            baseCost: Math.max(0, cost),
            meanPerceived,
            noiseSpread: pref.noiseSpread,
        };
    }

    function computeIncomeAdjustedFactor(airport) {
        if (!airport) {
            return 1.0;
        }
        let income = airport.income;
        if (!Number.isFinite(income) && Number.isFinite(airport.incomeLevel)) {
            income = 500 * Math.pow(1.1, airport.incomeLevel);
        }
        if (!Number.isFinite(income) || income >= LOW_INCOME_THRESHOLD) {
            return 1.0;
        }
        return clamp(1 - ((LOW_INCOME_THRESHOLD - income) / LOW_INCOME_THRESHOLD) * 0.2, 0.8, 1.0);
    }

    function computePassengerSatisfaction(perceivedCost, standardPrice) {
        if (!standardPrice || standardPrice <= 0) {
            return 0;
        }
        const ratio = perceivedCost / standardPrice;
        return clamp((MIN_SATISFACTION_RATIO - ratio) / (MIN_SATISFACTION_RATIO - MAX_SATISFACTION_RATIO), 0, 1);
    }

    function computeFuelBurnFactor(distance) {
        if (distance <= 360) {
            const a = distance / 2;
            return 32 * a + (distance - a);
        }
        if (distance <= 500) {
            const a1 = 180;
            const a2 = distance / 2 - 180;
            return 32 * a1 + 13 * a2 + (distance - a1 - a2);
        }
        if (distance <= 2000) {
            const a1 = 180;
            const a2 = 250;
            const a3 = distance / 2 - 430;
            return 32 * a1 + 13 * a2 + 2 * a3 + (distance - a1 - a2 - a3);
        }
        return 32 * 180 + 13 * 250 + 2 * 1000 + (distance - 1430);
    }

    function computeAccountingFuelCost(fuelBurn, distance, frequency, loadFactor = 1.0) {
        if (!fuelBurn || !distance || !frequency) {
            return 0;
        }
        const burn = fuelBurn * computeFuelBurnFactor(distance);
        return Math.floor(burn * FUEL_UNIT_COST * frequency * (0.7 + 0.3 * clamp(loadFactor, 0, 1)));
    }

    function computeInflightCostPerPax(rawQuality, duration) {
        const star = clamp(Math.floor((Number(rawQuality) || 0) / 20), 0, 5);
        const perHour = INFLIGHT_COST_PER_HOUR_BY_STAR[star] || 1;
        return (BASE_INFLIGHT_COST + perHour * ((Number(duration) || 0) / 60)) * 2;
    }

    function computeMultiClassCrewCost(duration, capacityByClass) {
        const dur = Number(duration) || 0;
        let total = 0;
        for (const cls of CLASSES) {
            const seats = Math.max(0, Number(capacityByClass[cls]) || 0);
            const mult = CLASS_META[cls].resourceMultiplier;
            total += Math.floor((mult * seats * dur / 60) * 12);
        }
        return total;
    }

    function computeAirportFeesWeekly(model, fromAirport, toAirport, frequency, airline) {
        if (!model || !frequency) {
            return 0;
        }
        const typeKey = String(model.airplaneType || 'MEDIUM').toUpperCase();
        const slotMult = SLOT_FEE_MULTIPLIER_BY_TYPE[typeKey] || 8;
        const calcOneEnd = (airport) => {
            const size = (airport && Number.isFinite(airport.size)) ? airport.size : 5;
            const baseSlot = BASE_SLOT_FEES_BY_SIZE[size] || 500;
            const base = airport ? getAirlineBaseForAirport(airport.id, airline) : null;
            const discount = base ? (base.headquarter ? 0.5 : 0.8) : 1.0;
            const slotFee = Math.floor(baseSlot * slotMult * discount);
            const landingFee = (model.capacity || 0) * Math.max(3, size);
            return slotFee + landingFee;
        };
        return (calcOneEnd(fromAirport) + calcOneEnd(toAirport)) * frequency;
    }

    function computeMarginalSqCost(frequency, modelCapacity, distance, targetSq) {
        if (!frequency || !modelCapacity || !distance || !targetSq || targetSq <= 0) {
            return 0;
        }
        const paxMileCap = frequency * modelCapacity * distance;
        return Math.floor(Math.pow(targetSq / 40.0, 2.5) * (paxMileCap / 4000.0) * 30);
    }

    function computeVariableCostPerPax({
        linkClassKey,
        rawQuality,
        duration,
        fullLfAccountingFuel,
        totalCapacity,
        oilPrice,
        activeLoungeCount,
    }) {
        const inflightPerPax = computeInflightCostPerPax(rawQuality, duration);
        const oilRatio = (Number.isFinite(oilPrice) && oilPrice > 0 ? oilPrice : DEFAULT_OIL_PRICE) / DEFAULT_OIL_PRICE;
        const fuelPerPax = totalCapacity > 0
            ? (0.3 * (fullLfAccountingFuel / totalCapacity) * oilRatio)
            : 0;
        const loungePerPax = (linkClassKey === 'business' || linkClassKey === 'first')
            ? (Math.max(0, activeLoungeCount || 0) * LOUNGE_PER_VISITOR_CHARGE)
            : 0;
        return inflightPerPax + fuelPerPax + loungePerPax;
    }

    function computeBreakevenLoadFactor(currentLf, currentPrice, testPrice, varCostPerPax) {
        const currentMargin = currentPrice - varCostPerPax;
        const testMargin = testPrice - varCostPerPax;
        if (testMargin <= 0) {
            return Number.POSITIVE_INFINITY;
        }
        if (currentLf <= 0 || currentMargin <= 0) {
            return 0;
        }
        return currentLf * (currentMargin / testMargin);
    }

    // =========================================================================
    // Preference Weights & Perceived-Cost Parity Engine
    // =========================================================================

    function getPreferenceWeightsForClass(composition, linkClassKey) {
        const fallback = DEFAULT_PREFERENCE_WEIGHTS_BY_CLASS[linkClassKey];
        if (!composition || !Array.isArray(composition.preferenceType) || composition.preferenceType.length === 0) {
            return fallback;
        }
        const weights = {};
        let total = 0;
        for (const entry of composition.preferenceType) {
            if (!entry || !entry.title || !Number.isFinite(entry.passengerCount) || entry.passengerCount <= 0) {
                continue;
            }
            if (PREFERENCE_ARCHETYPES[entry.title]) {
                // Elite doesn't apply to economy
                if (linkClassKey === 'economy' && entry.title === 'Elite') {
                    continue;
                }
                weights[entry.title] = (weights[entry.title] || 0) + entry.passengerCount;
                total += entry.passengerCount;
            }
        }
        if (total <= 0) {
            return fallback;
        }
        const normalized = {};
        for (const key of Object.keys(PREFERENCE_ARCHETYPES)) {
            normalized[key] = (weights[key] || 0) / total;
        }
        return normalized;
    }

    function computeWeightedPerceivedCost(linkParams, weights) {
        let weightedMean = 0;
        let weightedSpread = 0;
        let totalW = 0;
        const byPref = {};

        for (const [prefName, weight] of Object.entries(weights)) {
            if (!weight || weight <= 0 || !PREFERENCE_ARCHETYPES[prefName]) {
                continue;
            }
            const pref = PREFERENCE_ARCHETYPES[prefName];
            const res = computePerceivedCostForPref(linkParams, pref);
            byPref[prefName] = res;
            weightedMean += res.meanPerceived * weight;
            weightedSpread += res.noiseSpread * weight;
            totalW += weight;
        }

        if (totalW <= 0) {
            return { meanPerceived: linkParams.price, noiseSpread: 0.16, byPref };
        }
        return {
            meanPerceived: weightedMean / totalW,
            noiseSpread: weightedSpread / totalW,
            byPref,
        };
    }

    /**
     * Exact price where our link's weighted perceived cost equals a rival's perceived cost,
     * given differences in computedQuality, frequency, duration, and lounges.
     */
    function solveRivalParityPrice(ourBaseParams, rivalParams, weights) {
        const rivalPerceived = computeWeightedPerceivedCost(rivalParams, weights).meanPerceived;
        const pAt1 = computeWeightedPerceivedCost({ ...ourBaseParams, price: ourBaseParams.standardPrice }, weights).meanPerceived;
        const pAt2 = computeWeightedPerceivedCost({ ...ourBaseParams, price: ourBaseParams.standardPrice * 2 }, weights).meanPerceived;
        const slope = (pAt2 - pAt1) / Math.max(1, ourBaseParams.standardPrice);
        if (!Number.isFinite(slope) || slope <= 1e-6) {
            return rivalParams.price;
        }
        const parityPrice = ourBaseParams.standardPrice + (rivalPerceived - pAt1) / slope;
        return Math.max(1, Math.round(parityPrice));
    }

    // =========================================================================
    // Stochastic Capped-Demand Helpers (Normal CDF / PDF & E[min(D, C)])
    // =========================================================================

    function normalPdf(z) {
        return Math.exp(-0.5 * z * z) / Math.sqrt(2 * Math.PI);
    }

    // Abramowitz & Stegun 7.1.26 approximation (error < 1.5e-7)
    function normalCdf(z) {
        const sign = z < 0 ? -1 : 1;
        const x = Math.abs(z) / Math.sqrt(2);
        const t = 1 / (1 + 0.3275911 * x);
        const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
        return 0.5 * (1 + sign * y);
    }

    /**
     * Exact expected sold seats E[min(D, C)] when weekly demand D ~ N(mean, (sigmaRel * mean)^2)
     * is capped by seat capacity C. Captures real Airline Club sawtooth dips when demand hovers near capacity.
     */
    function expectedCappedDemand(meanDemand, capacity, sigmaRel = 0.08) {
        if (!capacity || capacity <= 0 || !meanDemand || meanDemand <= 0) {
            return 0;
        }
        const sr = clamp(Number.isFinite(sigmaRel) ? sigmaRel : 0.08, 0.01, 0.35);
        const sigma = meanDemand * sr;
        if (sigma <= 1e-6) {
            return Math.min(meanDemand, capacity);
        }
        const z = (capacity - meanDemand) / sigma;
        const expected = meanDemand * normalCdf(z) + capacity * (1 - normalCdf(z)) - sigma * normalPdf(z);
        return clamp(expected, 0, capacity);
    }

    /**
     * Inverts E[min(D, C)] = observedAvgSold to recover underlying unconstrained mean demand mu.
     */
    function invertCappedDemand(observedAvgSold, capacity, sigmaRel = 0.08) {
        if (!capacity || capacity <= 0 || !observedAvgSold || observedAvgSold <= 0) {
            return 0;
        }
        const target = clamp(observedAvgSold, 0, capacity * 0.996);
        let lo = target * 0.5;
        let hi = capacity * 2.5;
        for (let i = 0; i < 28; i++) {
            const mid = 0.5 * (lo + hi);
            if (expectedCappedDemand(mid, capacity, sigmaRel) < target) {
                lo = mid;
            } else {
                hi = mid;
            }
        }
        return 0.5 * (lo + hi);
    }

    // =========================================================================
    // Historical Elasticity & Price Change Analyzer
    // =========================================================================

    function analyzeClassHistory(historyList, linkClassKey) {
        const emptyResult = {
            points: [],
            regimes: [],
            latest: null,
            currentRegime: null,
            overallAvgLf: null,
            sigmaRel: 0.08,
            lastPriceChange: null,
            fittedElasticity: null,
            empiricalUpperPriceBound: null,
            historicalBest: null,
        };

        if (!Array.isArray(historyList) || historyList.length === 0) {
            return emptyResult;
        }

        // Sort oldest -> newest by cycle
        const valid = historyList
            .filter(h => h && h.capacity && (h.capacity[linkClassKey] || 0) > 0 && h.price && (h.price[linkClassKey] || 0) > 0)
            .slice()
            .sort((a, b) => (a.cycle || 0) - (b.cycle || 0));

        if (valid.length === 0) {
            return emptyResult;
        }

        const points = valid.map(h => {
            const cap = h.capacity[linkClassKey];
            const cancelled = (h.cancelledSeats && Number.isFinite(h.cancelledSeats[linkClassKey]))
                ? Math.max(0, h.cancelledSeats[linkClassKey])
                : 0;
            const effectiveCap = Math.max(0, cap - cancelled);
            const sold = (h.soldSeats && Number.isFinite(h.soldSeats[linkClassKey])) ? h.soldSeats[linkClassKey] : 0;
            const price = h.price[linkClassKey];
            const majorCancellation = effectiveCap < cap * 0.5;
            const lf = effectiveCap > 0 ? clamp(sold / effectiveCap, 0, 1) : 0;
            const normalizedSold = lf * cap;
            return {
                cycle: h.cycle,
                price,
                quality: Number.isFinite(h.quality) ? h.quality : 0,
                capacity: cap,
                cancelled,
                effectiveCap,
                majorCancellation,
                sold,
                normalizedSold,
                lf,
                censored: lf >= 0.99,
                revenue: price * normalizedSold,
                rawRevenue: price * sold,
                totalProfit: Number.isFinite(h.profit) ? h.profit : 0,
                satisfaction: Number.isFinite(h.satisfaction) ? h.satisfaction : 0,
            };
        });

        // Collapse consecutive identical-price, identical-capacity cycles into regimes
        const regimes = [];
        for (const pt of points) {
            const prev = regimes[regimes.length - 1];
            if (prev && prev.price === pt.price && prev.capacity === pt.capacity) {
                prev.cycles.push(pt);
                prev.endCycle = pt.cycle;
            } else {
                regimes.push({
                    price: pt.price,
                    capacity: pt.capacity,
                    startCycle: pt.cycle,
                    endCycle: pt.cycle,
                    cycles: [pt],
                });
            }
        }

        // Compute multi-week regime statistics (excluding major cancellation weeks when clean weeks exist)
        for (const r of regimes) {
            const cleanCycles = r.cycles.filter(x => !x.majorCancellation);
            const used = cleanCycles.length > 0 ? cleanCycles : r.cycles;
            // For long-running regimes, focus on the most recent 16 clean weeks so old world states don't dominate
            const recentUsed = used.slice(-16);
            const n = recentUsed.length;
            r.weekCount = n;
            r.avgSold = recentUsed.reduce((s, x) => s + x.normalizedSold, 0) / n;
            r.avgLf = recentUsed.reduce((s, x) => s + x.lf, 0) / n;
            r.avgRevenue = recentUsed.reduce((s, x) => s + x.revenue, 0) / n;
            r.avgProfit = recentUsed.reduce((s, x) => s + x.totalProfit, 0) / n;
            r.avgQuality = recentUsed.reduce((s, x) => s + x.quality, 0) / n;
            r.fullWeeksRatio = recentUsed.filter(x => x.lf >= 0.99).length / n;
            const variance = recentUsed.reduce((s, x) => s + Math.pow(x.lf - r.avgLf, 2), 0) / Math.max(1, n);
            r.lfStd = Math.sqrt(variance);
            // Truly censored ONLY when nearly every week hits 99-100% AND multi-week average >= 98.5%
            r.censored = r.avgLf >= 0.985 && r.fullWeeksRatio >= 0.80;
        }

        const latest = points[points.length - 1];
        const currentRegime = regimes[regimes.length - 1];

        // Overall recent average LF & volatility (useful when current regime only has 1-2 cycles after a fresh price change)
        const cleanAll = points.filter(x => !x.majorCancellation);
        const recentWindow = (cleanAll.length > 0 ? cleanAll : points).slice(-16);
        const overallAvgLf = recentWindow.reduce((s, x) => s + x.lf, 0) / recentWindow.length;
        const overallVar = recentWindow.reduce((s, x) => s + Math.pow(x.lf - overallAvgLf, 2), 0) / Math.max(1, recentWindow.length);
        const observedLfStd = currentRegime.weekCount >= 4 ? currentRegime.lfStd : Math.max(currentRegime.lfStd, Math.sqrt(overallVar));
        // Uncensored demand volatility is slightly wider than capped LF std; default 8% if no variance observed
        const sigmaRel = clamp(observedLfStd > 0.01 ? observedLfStd * 1.35 : 0.08, 0.04, 0.18);

        // If current regime has only 1-2 weeks and hit 100%, check whether recent history before it was also full;
        // if recent avg LF was < 96% at nearly the same price, do not falsely treat 1 lucky week as permanently censored.
        if (currentRegime.weekCount <= 2 && currentRegime.censored && regimes.length >= 2) {
            const prevReg = regimes[regimes.length - 2];
            const nearSamePrice = Math.abs(currentRegime.price - prevReg.price) / Math.max(1, prevReg.price) <= 0.03;
            if (nearSamePrice && prevReg.avgLf < 0.96) {
                currentRegime.censored = false;
                // Blend 1-week current LF with prior regime to avoid single-week noise bias while honoring direction
                currentRegime.effectiveAvgLf = clamp(currentRegime.avgLf * 0.55 + prevReg.avgLf * 0.45, 0, 0.99);
            }
        }
        if (!Number.isFinite(currentRegime.effectiveAvgLf)) {
            currentRegime.effectiveAvgLf = currentRegime.avgLf;
        }

        let lastPriceChange = null;
        if (regimes.length >= 2) {
            const prevReg = regimes[regimes.length - 2];
            if (currentRegime.price !== prevReg.price) {
                lastPriceChange = {
                    cycle: currentRegime.startCycle,
                    oldPrice: prevReg.price,
                    newPrice: currentRegime.price,
                    priceDeltaPct: (currentRegime.price - prevReg.price) / Math.max(1, prevReg.price),
                    oldLf: prevReg.avgLf,
                    newLf: currentRegime.avgLf,
                    revenueDelta: currentRegime.avgRevenue - prevReg.avgRevenue,
                    profitDelta: currentRegime.avgProfit - prevReg.avgProfit,
                };
            }
        }

        // Fit log-log price elasticity on uncensored regimes (d ln(avgLf) / d ln(price))
        const uncensored = regimes.filter(r => !r.censored && r.avgLf > 0 && r.price > 0);
        const distinctUncensoredPrices = new Set(uncensored.map(r => r.price));
        let fittedElasticity = null;

        if (distinctUncensoredPrices.size >= 2) {
            let sumW = 0;
            let meanX = 0;
            let meanY = 0;
            const samples = uncensored.map((r, idx) => {
                const w = (1 + (idx / Math.max(1, uncensored.length)) * 2) * Math.min(4, Math.sqrt(r.weekCount));
                return { x: Math.log(r.price), y: Math.log(r.avgLf), w };
            });
            for (const s of samples) {
                sumW += s.w;
                meanX += s.w * s.x;
                meanY += s.w * s.y;
            }
            meanX /= sumW;
            meanY /= sumW;

            let covXY = 0;
            let varX = 0;
            for (const s of samples) {
                covXY += s.w * (s.x - meanX) * (s.y - meanY);
                varX += s.w * (s.x - meanX) * (s.x - meanX);
            }

            if (varX > 1e-6) {
                const rawElasticity = covXY / varX;
                if (rawElasticity < -0.15) {
                    fittedElasticity = clamp(rawElasticity, -8.0, -0.35);
                }
            }
        }

        // Fallback pairwise elasticity when 1 regime is censored & an adjacent higher-priced regime is uncensored
        // (e.g. $1259 -> 100% LF vs $1269 -> 92% LF gives a strict conservative elasticity signal!)
        if (fittedElasticity === null && regimes.length >= 2) {
            const pairElasticities = [];
            for (let i = 1; i < regimes.length; i++) {
                const a = regimes[i - 1];
                const b = regimes[i];
                if (a.price === b.price || Math.abs(a.avgQuality - b.avgQuality) > 8) {
                    continue;
                }
                const low = a.price < b.price ? a : b;
                const high = a.price < b.price ? b : a;
                if (!high.censored && high.avgLf > 0 && low.avgLf > high.avgLf + 0.015) {
                    const el = Math.log(high.avgLf / low.avgLf) / Math.log(high.price / low.price);
                    if (Number.isFinite(el) && el < -0.25) {
                        pairElasticities.push(clamp(el, -8.0, -0.35));
                    }
                }
            }
            if (pairElasticities.length > 0) {
                fittedElasticity = pairElasticities[pairElasticities.length - 1];
            }
        }

        // Empirical failed-hike ceiling: if a higher price was ALREADY tested at same capacity & similar quality
        // and earned strictly lower revenue (or lower total profit when only this class moved), record it!
        let empiricalUpperPriceBound = null;
        for (const r of regimes) {
            if (
                r.price > currentRegime.price &&
                r.capacity === currentRegime.capacity &&
                Math.abs(r.avgQuality - currentRegime.avgQuality) <= 6 &&
                !r.censored &&
                r.avgRevenue < currentRegime.avgRevenue * 0.995
            ) {
                if (empiricalUpperPriceBound === null || r.price < empiricalUpperPriceBound) {
                    empiricalUpperPriceBound = r.price;
                }
            }
        }

        // Best observed historical revenue regime
        let historicalBest = regimes[0];
        for (const r of regimes) {
            if (r.avgRevenue > historicalBest.avgRevenue) {
                historicalBest = r;
            }
        }

        return {
            points,
            regimes,
            latest,
            currentRegime,
            overallAvgLf,
            sigmaRel,
            lastPriceChange,
            fittedElasticity,
            empiricalUpperPriceBound,
            historicalBest,
        };
    }

    // =========================================================================
    // Multi-Signal Demand & Optimal Price Solver
    // =========================================================================

    function logistic(x) {
        if (x > 25) return 1;
        if (x < -25) return 0;
        return 1 / (1 + Math.exp(-x));
    }

    /**
     * Computes structural (game-engine) demand capture factor in [0, 1] at a given (price, computedQuality)
     * across passenger archetypes, affordability ceiling, direct rivals, cross-class downgrade substitutes,
     * and optional implicit connecting-network competition.
     */
    function computeStructuralCaptureFactor({
        price,
        standardPrice,
        linkClassKey,
        computedQuality,
        expectedQuality,
        frequency,
        duration,
        distance,
        incomeFactor,
        fromLoungeLevel,
        toLoungeLevel,
        weights,
        rivals,
        directDemandForClass,
        virtualRivalPerceivedCost = null,
        downgradeAlternativePrices = null,
    }) {
        const affordableCost = standardPrice * LINK_COST_TOLERANCE_FACTOR * incomeFactor;
        const ourParams = {
            price,
            standardPrice,
            linkClassKey,
            computedQuality,
            expectedQuality,
            frequency,
            duration,
            distance,
            fromLoungeLevel,
            toLoungeLevel,
        };

        let totalCapture = 0;
        let totalWeight = 0;
        let weightedSat = 0;

        for (const [prefName, weight] of Object.entries(weights)) {
            if (!weight || weight <= 0 || !PREFERENCE_ARCHETYPES[prefName]) {
                continue;
            }
            const pref = PREFERENCE_ARCHETYPES[prefName];
            const ourCost = computePerceivedCostForPref(ourParams, pref);

            // 1. Affordability acceptance probability given flat-top bell noise spread around meanPerceived
            const sigma = Math.max(1, standardPrice * (pref.noiseSpread * 0.55));
            const affordProb = logistic((affordableCost - ourCost.meanPerceived) / sigma);

            // 2. Competitive share against direct rivals + cross-class downgrades + implicit connecting network
            const temp = Math.max(1, standardPrice * 0.085); // matches ~15% noise crossover width
            const ourExp = Math.exp(-ourCost.meanPerceived / temp);
            let rivalExpSum = 0;
            let rivalFreeCapacity = 0;
            let hasDirectRivals = false;

            if (Array.isArray(rivals) && rivals.length > 0) {
                hasDirectRivals = true;
                for (const rival of rivals) {
                    const rCost = computePerceivedCostForPref({
                        price: rival.price,
                        standardPrice,
                        linkClassKey,
                        computedQuality: rival.quality,
                        expectedQuality,
                        frequency: rival.frequency,
                        duration: rival.duration || duration,
                        distance,
                        fromLoungeLevel: rival.fromLoungeLevel || 0,
                        toLoungeLevel: rival.toLoungeLevel || 0,
                    }, pref);

                    // Rivals at 100% LF cannot absorb additional passengers spilled from us
                    const rivalLf = rival.capacity > 0 ? (rival.soldSeats / rival.capacity) : 0;
                    const rivalWeight = rivalLf >= 0.99 ? 0.35 : 1.0;
                    rivalExpSum += Math.exp(-rCost.meanPerceived / temp) * rivalWeight;
                    rivalFreeCapacity += Math.max(0, rival.capacity - rival.soldSeats);
                }
            }

            // Cross-class downgrade alternatives on our own link (FlightPreference.scala:157-165):
            // e.g. First (level 3) can downgrade to Business at price_J * 3.6, Business (level 2) to Economy at price_Y * 3.6
            if (Array.isArray(downgradeAlternativePrices) && downgradeAlternativePrices.length > 0) {
                for (const altEffPrice of downgradeAlternativePrices) {
                    if (!Number.isFinite(altEffPrice) || altEffPrice <= 0) {
                        continue;
                    }
                    const altCost = computePerceivedCostForPref({
                        ...ourParams,
                        price: altEffPrice,
                    }, pref);
                    rivalExpSum += Math.exp(-altCost.meanPerceived / temp) * 0.85;
                }
            }

            // Implicit 1-stop / 2-stop connecting-network alternative when no direct non-stop rival is listed
            if (Number.isFinite(virtualRivalPerceivedCost) && virtualRivalPerceivedCost > 0) {
                const netTemp = Math.max(1, virtualRivalPerceivedCost * 0.11);
                const scaledExp = Math.exp(-(ourCost.meanPerceived - virtualRivalPerceivedCost) / netTemp);
                // Convert virtual rival into equivalent rivalExpSum contribution relative to ourExp
                rivalExpSum += ourExp / Math.max(1e-6, scaledExp);
            }

            let share = 1.0;
            if (rivalExpSum > 0) {
                share = ourExp / (ourExp + rivalExpSum);

                // If direct rivals exist and are nearly full, spillover lifts our floor share
                if (hasDirectRivals && directDemandForClass > 0 && rivalFreeCapacity < directDemandForClass * 0.5) {
                    const spillLift = clamp(1 - (rivalFreeCapacity / Math.max(1, directDemandForClass)), 0, 0.55);
                    share = share + (1 - share) * spillLift * 0.5;
                }
            }

            const sat = computePassengerSatisfaction(ourCost.meanPerceived, standardPrice);
            totalCapture += weight * affordProb * share;
            weightedSat += weight * sat;
            totalWeight += weight;
        }

        if (totalWeight <= 0) {
            return { capture: 0, satisfaction: 0 };
        }
        return {
            capture: totalCapture / totalWeight,
            satisfaction: weightedSat / totalWeight,
        };
    }

    /**
     * Builds a calibrated demand predictor for a single class (Y/J/F) combining:
     * 1. Multi-week regime anchoring with E[min(D, C)] capped-demand volatility inversion
     * 2. Structural perceived-cost + affordability + direct rivals + cross-class downgrade + implicit network competition
     * 3. Fitted historical price elasticity & empirical failed-hike ceiling
     */
    function buildClassDemandModel(classContext) {
        const {
            linkClassKey,
            capacity,
            directDemandForClass,
            standardPrice,
            currentPrice,
            currentQuality,
            expectedQuality,
            frequency,
            duration,
            distance,
            incomeFactor,
            fromLoungeLevel,
            toLoungeLevel,
            weights,
            rivals,
            history,
            siblingPrices = null,
            siblingCapacity = null,
        } = classContext;

        // Build cross-class downgrade effective prices per FlightPreference.scala:157-165:
        // effPrice = lowerPrice / lowerClass.priceMultiplier * prefClass.priceMultiplier * (1 + (prefLevel - lowerLevel) * 0.2)
        const downgradeAlternativePrices = [];
        if (siblingPrices && siblingCapacity) {
            if (linkClassKey === 'business' && (siblingCapacity.economy || 0) > 0 && (siblingPrices.economy || 0) > 0) {
                downgradeAlternativePrices.push(siblingPrices.economy * 3 * 1.2); // 3.6 * P_Y
            } else if (linkClassKey === 'first') {
                if ((siblingCapacity.business || 0) > 0 && (siblingPrices.business || 0) > 0) {
                    downgradeAlternativePrices.push((siblingPrices.business / 3) * 9 * 1.2); // 3.6 * P_J
                }
                if ((siblingCapacity.economy || 0) > 0 && (siblingPrices.economy || 0) > 0) {
                    downgradeAlternativePrices.push(siblingPrices.economy * 9 * 1.4); // 12.6 * P_Y
                }
            }
        }

        const currentRegime = (history && history.currentRegime) || null;
        const sigmaRel = (history && Number.isFinite(history.sigmaRel)) ? history.sigmaRel : 0.08;
        const hasDirectRivals = Array.isArray(rivals) && rivals.length > 0;
        const affordableCost = standardPrice * LINK_COST_TOLERANCE_FACTOR * incomeFactor;

        // Calibrate implicit 1-stop connecting-network perceived cost when there are no direct non-stop rivals:
        // If an uncensored class is already missing seats at P_obs (e.g. First at 50% std with 96% avg LF,
        // or Eco at 88% std with 93% avg LF), the wider connecting network is actively competing near P_obs.
        let virtualRivalPerceivedCost = null;
        if (!hasDirectRivals) {
            const refPrice = currentRegime ? currentRegime.price : currentPrice;
            const refQuality = (currentRegime && currentRegime.avgQuality > 0) ? currentRegime.avgQuality : currentQuality;
            const ourRefPerceived = computeWeightedPerceivedCost({
                price: refPrice,
                standardPrice,
                linkClassKey,
                computedQuality: refQuality,
                expectedQuality,
                frequency,
                duration,
                distance,
                fromLoungeLevel,
                toLoungeLevel,
            }, weights).meanPerceived;

            if (currentRegime && !currentRegime.censored && currentRegime.effectiveAvgLf < 0.985) {
                // Active network competition calibrated around observed perceived cost:
                // Higher avg LF (e.g. 97%) implies slightly more edge (~+11%) than lower avg LF (e.g. 80% -> ~+3%)
                const lfEdge = 1.03 + 0.09 * clamp((currentRegime.effectiveAvgLf - 0.78) / 0.20, 0, 1);
                virtualRivalPerceivedCost = Math.min(affordableCost * 0.98, ourRefPerceived * lfEdge);
            } else if (distance >= 1500) {
                // Brand-new or truly 100%-full long-haul route still faces mild connecting-hub ceiling near affordability
                virtualRivalPerceivedCost = affordableCost * 0.98;
            }
        }

        const baseEval = (price, computedQuality) => computeStructuralCaptureFactor({
            price,
            standardPrice,
            linkClassKey,
            computedQuality,
            expectedQuality,
            frequency,
            duration,
            distance,
            incomeFactor,
            fromLoungeLevel,
            toLoungeLevel,
            weights,
            rivals,
            directDemandForClass,
            virtualRivalPerceivedCost,
            downgradeAlternativePrices,
        });

        const baseAtCurrent = baseEval(currentPrice, currentQuality);

        let effectivePool = Math.max(directDemandForClass || 0, capacity || 0);
        let anchoredMeanDemandAtRef = null;
        let confidence = 'model';
        let confidenceLabel = 'Model Estimate';
        let anchored = false;
        let isCensoredAtCurrent = false;
        let regimeAvgLf = null;

        if (currentRegime && currentRegime.capacity > 0 && capacity > 0) {
            const refQuality = currentRegime.avgQuality > 0 ? currentRegime.avgQuality : currentQuality;
            const regimeEval = baseEval(currentRegime.price, refQuality);
            const safeCapture = Math.max(0.05, regimeEval.capture);
            regimeAvgLf = currentRegime.effectiveAvgLf;
            isCensoredAtCurrent = currentRegime.censored;

            if (currentRegime.censored) {
                // Truly full across >=80% of weeks (avg LF >= 98.5%): invert at 99% + conservative 8% headroom
                const targetSold = capacity * 0.99;
                const invertedMean = invertCappedDemand(targetSold, capacity, sigmaRel) * 1.08;
                anchoredMeanDemandAtRef = invertedMean;
                effectivePool = Math.max(directDemandForClass || 0, invertedMean / safeCapture);
                confidence = 'medium';
                confidenceLabel = 'Anchored (100% LF)';
                anchored = true;
            } else if (currentRegime.effectiveAvgLf > 0) {
                // Uncensored multi-week average LF: invert E[min(D, C)] = observedAvgSold so predict() reproduces Avg LF!
                const observedSoldAtCurCap = currentRegime.effectiveAvgLf * capacity;
                const invertedMean = invertCappedDemand(observedSoldAtCurCap, capacity, sigmaRel);
                anchoredMeanDemandAtRef = invertedMean;
                effectivePool = invertedMean / safeCapture;
                anchored = true;
                if (history.fittedElasticity !== null) {
                    confidence = 'high';
                    confidenceLabel = 'Historical Fit';
                } else {
                    confidence = 'medium';
                    confidenceLabel = hasDirectRivals ? 'Anchored + Rivals' : 'Anchored (Avg LF)';
                }
            }
        }

        function predict(testPrice, testQuality) {
            const q = Number.isFinite(testQuality) ? testQuality : currentQuality;
            const structural = baseEval(testPrice, q);
            let meanDemand = effectivePool * structural.capture;

            // Blend with fitted historical elasticity when available
            if (anchored && currentRegime && anchoredMeanDemandAtRef > 0 && history.fittedElasticity !== null) {
                const refQuality = currentRegime.avgQuality > 0 ? currentRegime.avgQuality : currentQuality;
                const qualityRatio = baseEval(currentRegime.price, q).capture / Math.max(0.05, baseEval(currentRegime.price, refQuality).capture);
                const histMeanDemand = anchoredMeanDemandAtRef
                    * Math.pow(Math.max(1, testPrice) / Math.max(1, currentRegime.price), history.fittedElasticity)
                    * qualityRatio;
                // Weight historical fit strongly (75%) near observed prices, fading smoothly far away
                const priceRatio = Math.abs(Math.log(Math.max(1, testPrice) / Math.max(1, currentRegime.price)));
                const histWeight = clamp(0.75 * Math.exp(-priceRatio * 2.0), 0.25, 0.75);
                meanDemand = meanDemand * (1 - histWeight) + histMeanDemand * histWeight;
            }

            // Expected capped sold seats accounting for weekly demand volatility
            const expectedSoldExact = capacity > 0 ? expectedCappedDemand(meanDemand, capacity, sigmaRel) : 0;
            const soldSeats = capacity > 0 ? clamp(Math.round(expectedSoldExact), 0, capacity) : 0;
            const lf = capacity > 0 ? expectedSoldExact / capacity : 0;
            return {
                rawDemand: meanDemand,
                soldSeats,
                expectedSoldExact,
                lf,
                satisfaction: structural.satisfaction,
                capture: structural.capture,
            };
        }

        // Compute rival perceived-cost parity price against the most competitive active rival
        let rivalParityPrice = null;
        let rivalSummaries = [];
        if (hasDirectRivals) {
            const ourBaseParams = {
                price: currentPrice,
                standardPrice,
                linkClassKey,
                computedQuality: currentQuality,
                expectedQuality,
                frequency,
                duration,
                distance,
                fromLoungeLevel,
                toLoungeLevel,
            };
            const ourCurPerceived = computeWeightedPerceivedCost(ourBaseParams, weights).meanPerceived;

            rivalSummaries = rivals.map(r => {
                const rParams = {
                    price: r.price,
                    standardPrice,
                    linkClassKey,
                    computedQuality: r.quality,
                    expectedQuality,
                    frequency: r.frequency,
                    duration: r.duration || duration,
                    distance,
                    fromLoungeLevel: r.fromLoungeLevel || 0,
                    toLoungeLevel: r.toLoungeLevel || 0,
                };
                const rPerceived = computeWeightedPerceivedCost(rParams, weights).meanPerceived;
                const parity = solveRivalParityPrice(ourBaseParams, rParams, weights);
                return {
                    ...r,
                    perceivedCost: rPerceived,
                    perceivedDiffPct: ourCurPerceived > 0 ? ((ourCurPerceived - rPerceived) / rPerceived) : 0,
                    parityPrice: parity,
                };
            }).sort((a, b) => a.perceivedCost - b.perceivedCost);

            rivalParityPrice = rivalSummaries[0].parityPrice;
        }

        return {
            predict,
            confidence,
            confidenceLabel,
            anchored,
            isCensoredAtCurrent,
            regimeAvgLf,
            sigmaRel,
            referenceQuality: (currentRegime && currentRegime.avgQuality > 0) ? currentRegime.avgQuality : currentQuality,
            expectedQuality,
            empiricalUpperPriceBound: (history && history.empiricalUpperPriceBound) || null,
            effectivePool,
            baseAtCurrent,
            rivalParityPrice,
            rivalSummaries,
        };
    }

    function optimizeClassPrice({
        demandModel,
        standardPrice,
        currentPrice,
        computedQuality,
        varCostPerPax,
        capacity,
        rivalsCount,
    }) {
        if (!capacity || capacity <= 0) {
            return {
                optimalPrice: currentPrice,
                probePrice: currentPrice,
                expectedSold: 0,
                expectedLf: 0,
                expectedContribution: 0,
                expectedSatisfaction: 0,
            };
        }

        const minPrice = Math.max(1, Math.ceil(Math.max(varCostPerPax + 1, standardPrice * 0.35)));
        let maxPrice = Math.max(minPrice + 20, Math.round(standardPrice * 2.0));

        // Respect empirical failed-hike ceiling; scale proportionally when evaluating a different star quality
        if (demandModel.empiricalUpperPriceBound && demandModel.empiricalUpperPriceBound > minPrice) {
            let scaledBound = demandModel.empiricalUpperPriceBound;
            if (Number.isFinite(demandModel.referenceQuality) && Number.isFinite(demandModel.expectedQuality) && computedQuality !== demandModel.referenceQuality) {
                const refQRatio = computeQualityAdjustRatio(demandModel.referenceQuality, demandModel.expectedQuality, 0.75);
                const newQRatio = computeQualityAdjustRatio(computedQuality, demandModel.expectedQuality, 0.75);
                if (newQRatio > 0) {
                    scaledBound = Math.round(scaledBound * (refQRatio / newQRatio));
                }
            }
            maxPrice = Math.min(maxPrice, Math.max(minPrice + 10, scaledBound));
        }

        const step = Math.max(1, Math.round((maxPrice - minPrice) / 140));

        let best = null;
        const evaluateCandidate = (p) => {
            const pred = demandModel.predict(p, computedQuality);
            const sold = Number.isFinite(pred.expectedSoldExact) ? pred.expectedSoldExact : pred.soldSeats;
            let contribution = (p - varCostPerPax) * sold;
            // Discourage dropping below 50% LF revocation zone when >= 2 competitors exist
            if (rivalsCount >= 2 && pred.lf < 0.52) {
                contribution *= 0.65;
            }
            return { price: p, pred, contribution };
        };

        for (let p = minPrice; p <= maxPrice; p += step) {
            const res = evaluateCandidate(p);
            if (!best || res.contribution > best.contribution) {
                best = res;
            }
        }

        // Fine local polish around best price
        const polishMin = Math.max(minPrice, best.price - step * 2);
        const polishMax = Math.min(maxPrice, best.price + step * 2);
        const fineStep = Math.max(1, Math.round(step / 5));
        for (let p = polishMin; p <= polishMax; p += fineStep) {
            const res = evaluateCandidate(p);
            if (res.contribution > best.contribution) {
                best = res;
            }
        }

        const optimalPrice = Math.round(best.price);

        // Safe probe price: cap single-cycle jumps so real-world experiments stay safe
        let probePrice = optimalPrice;
        if (demandModel.isCensoredAtCurrent) {
            const maxStepUp = Math.round(currentPrice * 1.10);
            const minStepUp = Math.round(currentPrice * 1.05);
            probePrice = clamp(optimalPrice, minStepUp, maxStepUp);
        } else if (demandModel.anchored && currentPrice > 0) {
            const maxDelta = Math.round(currentPrice * 0.08);
            probePrice = clamp(optimalPrice, Math.max(minPrice, currentPrice - maxDelta), currentPrice + maxDelta);
        }

        return {
            optimalPrice,
            probePrice,
            expectedSold: best.pred.soldSeats,
            expectedLf: best.pred.lf,
            expectedContribution: best.contribution,
            expectedSatisfaction: best.pred.satisfaction,
        };
    }

    /**
     * Full route simulation for a candidate (prices, serviceLevel, costOverrides) scenario.
     */
    function simulateRouteScenario(routeState, testPrices, testServiceLevel, costOverrides = {}) {
        const star = clamp(Math.round(testServiceLevel || 1), 1, 5);
        const rawQuality = star * 20;
        const computedQuality = computeLinkQuality(rawQuality, routeState.airlineServiceQuality, routeState.avgCondition);

        const totalCapacity = routeState.capacity.economy + routeState.capacity.business + routeState.capacity.first;
        const oilPrice = Number.isFinite(costOverrides.oilPrice) && costOverrides.oilPrice > 0
            ? costOverrides.oilPrice
            : routeState.oilPrice;
        const extraWeeklyCost = Number.isFinite(costOverrides.extraWeeklyCost) ? costOverrides.extraWeeklyCost : 0;
        const extraCostPerPax = Number.isFinite(costOverrides.extraCostPerPax) ? costOverrides.extraCostPerPax : 0;
        const oilRatio = oilPrice / DEFAULT_OIL_PRICE;

        const perClass = {};
        let totalRevenue = 0;
        let totalSoldSeats = 0;
        let totalInflightCost = 0;
        let totalLoungeCost = 0;
        let satWeightedSum = 0;

        for (const cls of CLASSES) {
            const cap = routeState.capacity[cls] || 0;
            const price = Math.max(0, Number(testPrices[cls]) || 0);
            const model = routeState.demandModels[cls];
            const varCost = computeVariableCostPerPax({
                linkClassKey: cls,
                rawQuality,
                duration: routeState.duration,
                fullLfAccountingFuel: routeState.fullLfAccountingFuel,
                totalCapacity,
                oilPrice,
                activeLoungeCount: routeState.activeLoungeCount,
            }) + extraCostPerPax;

            if (cap <= 0 || !model) {
                perClass[cls] = {
                    capacity: 0,
                    price,
                    soldSeats: 0,
                    lf: 0,
                    revenue: 0,
                    varCostPerPax: varCost,
                    breakevenLf: 0,
                    satisfaction: 0,
                };
                continue;
            }

            const pred = model.predict(price, computedQuality);
            const rev = price * pred.soldSeats;
            const inflight = Math.floor(computeInflightCostPerPax(rawQuality, routeState.duration) * pred.soldSeats);
            const lounge = (cls === 'business' || cls === 'first')
                ? (pred.soldSeats * routeState.activeLoungeCount * LOUNGE_PER_VISITOR_CHARGE)
                : 0;

            const currentHistLf = routeState.baselineLf[cls];
            const breakevenLf = computeBreakevenLoadFactor(
                currentHistLf,
                routeState.baselinePrices[cls],
                price,
                varCost
            );

            perClass[cls] = {
                capacity: cap,
                price,
                soldSeats: pred.soldSeats,
                lf: pred.lf,
                revenue: rev,
                varCostPerPax: varCost,
                breakevenLf,
                satisfaction: pred.satisfaction,
            };

            totalRevenue += rev;
            totalSoldSeats += pred.soldSeats;
            totalInflightCost += inflight;
            totalLoungeCost += lounge;
            satWeightedSum += pred.satisfaction * pred.soldSeats;
        }

        const totalLf = totalCapacity > 0 ? totalSoldSeats / totalCapacity : 0;
        const accountingFuelCost = routeState.fullLfAccountingFuel > 0
            ? Math.floor(routeState.fullLfAccountingFuel * (0.7 + 0.3 * totalLf))
            : 0;
        const effectiveFuelCost = Math.floor(accountingFuelCost * oilRatio);

        const fixedCost = routeState.fixedCosts.crew
            + routeState.fixedCosts.airportFees
            + routeState.fixedCosts.depreciation
            + routeState.fixedCosts.maintenance
            + routeState.fixedCosts.sqCost
            + extraWeeklyCost;

        const extraPaxCostTotal = Math.floor(extraCostPerPax * totalSoldSeats);
        const totalVariableCost = effectiveFuelCost + totalInflightCost + totalLoungeCost + extraPaxCostTotal;
        const totalCost = fixedCost + totalVariableCost;
        const netProfit = totalRevenue - totalCost;
        const avgSatisfaction = totalSoldSeats > 0 ? satWeightedSum / totalSoldSeats : 0;

        return {
            serviceLevel: star,
            rawQuality,
            computedQuality,
            oilPrice,
            extraWeeklyCost,
            extraCostPerPax,
            perClass,
            totalCapacity,
            totalSoldSeats,
            totalLf,
            totalRevenue,
            effectiveFuelCost,
            totalInflightCost,
            totalLoungeCost,
            totalVariableCost,
            fixedCost,
            totalCost,
            netProfit,
            avgSatisfaction,
        };
    }

    // =========================================================================
    // Route Context Assembly from Plan Link DOM + APIs
    // =========================================================================

    function readPlanLinkUiSnapshot() {
        const capacity = { economy: 0, business: 0, first: 0 };
        let frequency = 0;
        let condWeightedSum = 0;
        let modelId = parseInt($('#planLinkModelSelect').val(), 10);
        if (!Number.isFinite(modelId) && typeof selectedModelId !== 'undefined') {
            modelId = parseInt(selectedModelId, 10);
        }

        const airplaneAssignments = [];
        $('#planLinkDetails .frequencyDetail .airplaneRow').each(function() {
            const $row = $(this);
            const freq = parseInt($row.find('.frequency').val(), 10) || 0;
            const airplane = $row.data('airplane');
            if (!airplane || freq <= 0) {
                return;
            }
            const cfg = airplane.configuration || { economy: airplane.capacity || 0, business: 0, first: 0 };
            capacity.economy += (cfg.economy || 0) * freq;
            capacity.business += (cfg.business || 0) * freq;
            capacity.first += (cfg.first || 0) * freq;
            frequency += freq;
            condWeightedSum += (Number.isFinite(airplane.condition) ? airplane.condition : 100) * freq;
            airplaneAssignments.push({ airplane, frequency: freq });
        });

        const avgCondition = frequency > 0 ? (condWeightedSum / frequency) : 100;
        const prices = {
            economy: parseInt($('#planLinkEconomyPrice').val(), 10) || 0,
            business: parseInt($('#planLinkBusinessPrice').val(), 10) || 0,
            first: parseInt($('#planLinkFirstPrice').val(), 10) || 0,
        };
        const serviceLevel = clamp(parseInt($('#planLinkServiceLevel').val(), 10) || 1, 1, 5);

        return {
            modelId,
            capacity,
            frequency,
            avgCondition,
            airplaneAssignments,
            prices,
            serviceLevel,
        };
    }

    function extractRivalsByClass(linkInfo, currentAirlineId, distance) {
        const rivalsByClass = { economy: [], business: [], first: [] };
        const otherLinks = Array.isArray(linkInfo && linkInfo.otherLinks) ? linkInfo.otherLinks : [];

        for (const rival of otherLinks) {
            if (!rival || rival.airlineId == currentAirlineId) {
                continue;
            }
            // Skip indirect local-transit alternatives from direct route parity unless no direct rivals
            if (rival.altFrom || rival.altTo) {
                continue;
            }
            const fromLoungeLevel = rival.fromLounge ? (rival.fromLounge.level || 1) : 0;
            const toLoungeLevel = rival.toLounge ? (rival.toLounge.level || 1) : 0;
            for (const cls of CLASSES) {
                const cap = rival.capacity ? (rival.capacity[cls] || 0) : 0;
                const price = rival.price ? (rival.price[cls] || 0) : 0;
                if (cap > 0 && price > 0) {
                    rivalsByClass[cls].push({
                        airlineId: rival.airlineId,
                        airlineName: rival.airlineName || `Airline #${rival.airlineId}`,
                        price,
                        capacity: cap,
                        soldSeats: rival.soldSeats ? (rival.soldSeats[cls] || 0) : 0,
                        quality: Number.isFinite(rival.quality) ? rival.quality : 50,
                        frequency: rival.frequency || 1,
                        duration: computeStandardFlightDuration(distance),
                        fromLoungeLevel,
                        toLoungeLevel,
                    });
                }
            }
        }
        return rivalsByClass;
    }

    function buildRouteState({
        linkInfo,
        ui,
        airline,
        fromExpQ,
        toExpQ,
        historyList,
        composition,
        maintenanceFactor,
    }) {
        const fromAirport = getAirportById(linkInfo.fromAirportId);
        const toAirport = getAirportById(linkInfo.toAirportId);
        const distance = linkInfo.distance || 0;
        const flightType = linkInfo.flightType || '';
        const modelsById = getModelsById();
        const model = modelsById[ui.modelId] || null;

        const planInfoByModel = (typeof unsafeWindow !== 'undefined' && unsafeWindow.planLinkInfoByModel)
            || (typeof planLinkInfoByModel !== 'undefined' ? planLinkInfoByModel : {});
        const modelPlanInfo = planInfoByModel ? planInfoByModel[ui.modelId] : null;

        let duration = (modelPlanInfo && Number.isFinite(modelPlanInfo.duration)) ? modelPlanInfo.duration : 0;
        if (!duration && model) {
            duration = computeFlightDuration(model.speed, distance, model.airplaneType === 'SUPERSONIC');
        }
        if (!duration) {
            duration = computeStandardFlightDuration(distance);
        }

        // Use real server suggestedPrice as standard price reference (falls back to computeStandardPrice)
        const standardPrices = {};
        for (const cls of CLASSES) {
            const fromFormula = computeStandardPrice(distance, flightType, cls);
            standardPrices[cls] = fromFormula > 0
                ? fromFormula
                : ((linkInfo.suggestedPrice && linkInfo.suggestedPrice[cls]) || 100);
        }

        // Average expected quality across both endpoints
        const expectedQuality = {};
        for (const cls of CLASSES) {
            expectedQuality[cls] = Math.round(((fromExpQ[cls] || 50) + (toExpQ[cls] || 50)) / 2);
        }

        const incomeFactor = (computeIncomeAdjustedFactor(fromAirport) + computeIncomeAdjustedFactor(toAirport)) / 2;

        // Detect active lounges on our own existing link if present in otherLinks
        let fromLoungeLevel = 0;
        let toLoungeLevel = 0;
        if (Array.isArray(linkInfo.otherLinks) && airline) {
            const selfEntry = linkInfo.otherLinks.find(l => l && l.airlineId == airline.id && !l.altFrom && !l.altTo);
            if (selfEntry) {
                fromLoungeLevel = selfEntry.fromLounge ? (selfEntry.fromLounge.level || 1) : 0;
                toLoungeLevel = selfEntry.toLounge ? (selfEntry.toLounge.level || 1) : 0;
            }
        }
        const activeLoungeCount = (fromLoungeLevel > 0 ? 1 : 0) + (toLoungeLevel > 0 ? 1 : 0);

        const airlineServiceQuality = (airline && Number.isFinite(airline.serviceQuality)) ? airline.serviceQuality : 40;
        const targetSq = (airline && Number.isFinite(airline.targetServiceQuality))
            ? airline.targetServiceQuality
            : airlineServiceQuality;
        const oilPrice = (airline && Number.isFinite(airline.oilPrice)) ? airline.oilPrice : DEFAULT_OIL_PRICE;
        const maintenanceQuality = (airline && Number.isFinite(airline.maintenanceQuality)) ? airline.maintenanceQuality : 80;

        // If user hasn't assigned any plane yet on a brand-new link, simulate 1 full-utilization plane of selected model
        let simCapacity = { ...ui.capacity };
        let simFrequency = ui.frequency;
        let isSimulatedFleet = false;
        if (simFrequency <= 0 && model) {
            const maxFreq = (modelPlanInfo && modelPlanInfo.maxFrequency)
                ? modelPlanInfo.maxFrequency
                : Math.max(1, Math.floor(MAX_FLIGHT_MINUTES / ((duration + (model.turnaroundTime || 50)) * 2)));
            simFrequency = maxFreq;
            simCapacity = { economy: (model.capacity || 100) * maxFreq, business: 0, first: 0 };
            isSimulatedFleet = true;
        }

        const existingLink = linkInfo.existingLink || null;
        const baselineServiceLevel = existingLink
            ? clamp(Math.round((existingLink.rawQuality || 20) / 20), 1, 5)
            : ui.serviceLevel;
        const baselinePrices = existingLink && existingLink.price
            ? {
                economy: existingLink.price.economy || ui.prices.economy,
                business: existingLink.price.business || ui.prices.business,
                first: existingLink.price.first || ui.prices.first,
            }
            : { ...ui.prices };
        const baselineQuality = computeLinkQuality(baselineServiceLevel * 20, airlineServiceQuality, ui.avgCondition);

        // Fixed costs: anchor to latest real consumption when capacity/frequency match, else compute from verified formulas
        const latestConsumption = Array.isArray(historyList) && historyList.length > 0
            ? historyList.slice().sort((a, b) => (b.cycle || 0) - (a.cycle || 0))[0]
            : null;

        let fixedCosts;
        let fullLfAccountingFuel;

        const sameScheduleAsLatest = latestConsumption
            && latestConsumption.capacity
            && latestConsumption.capacity.economy === simCapacity.economy
            && latestConsumption.capacity.business === simCapacity.business
            && latestConsumption.capacity.first === simCapacity.first;

        if (sameScheduleAsLatest) {
            const latestCapTotal = (latestConsumption.capacity.economy || 0) + (latestConsumption.capacity.business || 0) + (latestConsumption.capacity.first || 0);
            const latestSoldTotal = latestConsumption.soldSeats
                ? ((latestConsumption.soldSeats.economy || 0) + (latestConsumption.soldSeats.business || 0) + (latestConsumption.soldSeats.first || 0))
                : 0;
            const latestLf = latestCapTotal > 0 ? latestSoldTotal / latestCapTotal : 1;
            fullLfAccountingFuel = (latestConsumption.fuelCost || 0) / Math.max(0.7, 0.7 + 0.3 * latestLf);
            const modelCap = model ? model.capacity : Math.round(latestCapTotal / Math.max(1, simFrequency));
            fixedCosts = {
                crew: latestConsumption.crewCost || 0,
                airportFees: latestConsumption.airportFees || 0,
                depreciation: latestConsumption.depreciation || 0,
                maintenance: latestConsumption.maintenanceCost || 0,
                sqCost: computeMarginalSqCost(simFrequency, modelCap, distance, targetSq),
            };
        } else {
            fullLfAccountingFuel = model
                ? computeAccountingFuelCost(model.fuelBurn, distance, simFrequency, 1.0)
                : 0;
            const planeCount = isSimulatedFleet ? 1 : Math.max(1, ui.airplaneAssignments.length);
            const flightMins = simFrequency * 2 * (duration + ((model && model.turnaroundTime) || 50));
            const util = clamp(flightMins / (planeCount * MAX_FLIGHT_MINUTES), 0, 1);
            const baseDecay = model && model.lifespan ? (100 / model.lifespan) : 0.1;
            const decayRate = baseDecay / 3 + baseDecay * (2 / 3) * util;
            const origPrice = (model && (model.originalPrice || model.price)) || 0;
            const dep = Math.floor(origPrice * (decayRate / 100)) * planeCount;
            const maint = model
                ? Math.floor(Math.floor(model.capacity * 150 * maintenanceQuality / 100) * planeCount * (maintenanceFactor || 1.0))
                : 0;

            fixedCosts = {
                crew: computeMultiClassCrewCost(duration, simCapacity),
                airportFees: computeAirportFeesWeekly(model, fromAirport, toAirport, simFrequency, airline),
                depreciation: dep,
                maintenance: maint,
                sqCost: computeMarginalSqCost(simFrequency, (model && model.capacity) || 0, distance, targetSq),
            };
        }

        const rivalsByClass = extractRivalsByClass(linkInfo, airline && airline.id, distance);
        const historiesByClass = {};
        const demandModels = {};
        const baselineLf = {};

        for (const cls of CLASSES) {
            const hist = analyzeClassHistory(historyList, cls);
            historiesByClass[cls] = hist;
            const weights = getPreferenceWeightsForClass(composition, cls);
            const directDemandForClass = (linkInfo.directDemand && linkInfo.directDemand[cls]) || 0;

            const modelForClass = buildClassDemandModel({
                linkClassKey: cls,
                capacity: simCapacity[cls],
                directDemandForClass,
                standardPrice: standardPrices[cls],
                currentPrice: baselinePrices[cls],
                currentQuality: baselineQuality,
                expectedQuality: expectedQuality[cls],
                frequency: simFrequency,
                duration,
                distance,
                incomeFactor,
                fromLoungeLevel,
                toLoungeLevel,
                weights,
                rivals: rivalsByClass[cls],
                history: hist,
                siblingPrices: baselinePrices,
                siblingCapacity: simCapacity,
            });
            demandModels[cls] = modelForClass;

            if (hist.currentRegime && hist.currentRegime.capacity > 0) {
                baselineLf[cls] = hist.currentRegime.effectiveAvgLf;
            } else if (simCapacity[cls] > 0) {
                baselineLf[cls] = modelForClass.predict(baselinePrices[cls], baselineQuality).lf;
            } else {
                baselineLf[cls] = 0;
            }
        }

        const state = {
            linkInfo,
            airlineId: airline && airline.id,
            existingLinkId: existingLink ? existingLink.id : null,
            distance,
            flightType,
            duration,
            model,
            capacity: simCapacity,
            frequency: simFrequency,
            isSimulatedFleet,
            avgCondition: ui.avgCondition,
            airlineServiceQuality,
            targetSq,
            oilPrice,
            activeLoungeCount,
            fromLoungeLevel,
            toLoungeLevel,
            standardPrices,
            expectedQuality,
            fromExpQ,
            toExpQ,
            baselinePrices,
            baselineServiceLevel,
            baselineQuality,
            baselineLf,
            fixedCosts,
            fullLfAccountingFuel,
            rivalsByClass,
            historiesByClass,
            demandModels,
            optimalsByClass: {},
            starComparisons: [],
            overallConfidence: 'model',
            overallConfidenceLabel: 'Model Estimate',
        };

        // Compute optimal price per class at the CURRENT tested service level (recomputed dynamically too)
        recomputeOptimalsForServiceLevel(state, ui.serviceLevel);

        // Compare all 5 service star levels (1★..5★) at current/optimal pricing
        state.starComparisons = [];
        for (let s = 1; s <= 5; s++) {
            const sim = simulateRouteScenario(state, ui.prices, s);
            state.starComparisons.push({
                star: s,
                computedQuality: sim.computedQuality,
                netProfit: sim.netProfit,
                totalInflightCost: sim.totalInflightCost,
                totalLf: sim.totalLf,
                avgSatisfaction: sim.avgSatisfaction,
            });
        }

        // Summarize overall confidence from active classes
        const activeClasses = CLASSES.filter(c => state.capacity[c] > 0 && state.demandModels[c]);
        const activeConfs = activeClasses.map(c => state.demandModels[c].confidence);
        if (activeConfs.includes('high')) {
            state.overallConfidence = 'high';
            state.overallConfidenceLabel = 'Historical Fit';
        } else if (activeConfs.includes('medium')) {
            state.overallConfidence = 'medium';
            const anyCensored = activeClasses.some(c => state.demandModels[c].isCensoredAtCurrent);
            const anyRivals = activeClasses.some(c => state.rivalsByClass[c].length > 0);
            state.overallConfidenceLabel = anyCensored
                ? 'Anchored (100% LF)'
                : (anyRivals ? 'Anchored + Rivals' : 'Anchored (Avg LF)');
        } else {
            state.overallConfidence = 'model';
            state.overallConfidenceLabel = 'Model Estimate';
        }

        return state;
    }

    function computeOptimalsForServiceLevel(state, serviceLevel, costOverrides = {}) {
        const star = clamp(Math.round(serviceLevel || 1), 1, 5);
        const rawQuality = star * 20;
        const computedQuality = computeLinkQuality(rawQuality, state.airlineServiceQuality, state.avgCondition);
        const totalCap = state.capacity.economy + state.capacity.business + state.capacity.first;
        const oilPrice = Number.isFinite(costOverrides.oilPrice) && costOverrides.oilPrice > 0
            ? costOverrides.oilPrice
            : state.oilPrice;
        const extraCostPerPax = Number.isFinite(costOverrides.extraCostPerPax) ? costOverrides.extraCostPerPax : 0;

        const optimals = {};
        for (const cls of CLASSES) {
            const varCost = computeVariableCostPerPax({
                linkClassKey: cls,
                rawQuality,
                duration: state.duration,
                fullLfAccountingFuel: state.fullLfAccountingFuel,
                totalCapacity: totalCap,
                oilPrice,
                activeLoungeCount: state.activeLoungeCount,
            }) + extraCostPerPax;
            optimals[cls] = optimizeClassPrice({
                demandModel: state.demandModels[cls],
                standardPrice: state.standardPrices[cls],
                currentPrice: state.baselinePrices[cls],
                computedQuality,
                varCostPerPax: varCost,
                capacity: state.capacity[cls],
                rivalsCount: state.rivalsByClass[cls].length,
            });
        }
        return optimals;
    }

    function recomputeOptimalsForServiceLevel(state, serviceLevel, costOverrides = {}) {
        state.optimalsByClass = computeOptimalsForServiceLevel(state, serviceLevel, costOverrides);
        return state.optimalsByClass;
    }

    /**
     * Jointly optimizes (Service Star 1..5 + Optimal Y/J/F Prices) so each star tier is judged by
     * the full profit it unlocks once ticket prices are adjusted for its quality level.
     */
    function optimizeStarAndPrices(state, costOverrides = {}, currentUiPrices = null) {
        const refPrices = currentUiPrices || state.baselinePrices;
        const options = [];
        let bestOption = null;

        for (let star = 1; star <= 5; star++) {
            const optimals = computeOptimalsForServiceLevel(state, star, costOverrides);
            const optPrices = {};
            const probePrices = {};
            for (const cls of CLASSES) {
                if ((state.capacity[cls] || 0) > 0 && optimals[cls]) {
                    optPrices[cls] = optimals[cls].optimalPrice;
                    probePrices[cls] = optimals[cls].probePrice;
                } else {
                    optPrices[cls] = refPrices[cls] || state.baselinePrices[cls] || 0;
                    probePrices[cls] = optPrices[cls];
                }
            }

            const simAtOptimal = simulateRouteScenario(state, optPrices, star, costOverrides);
            const simAtCurrentPrices = simulateRouteScenario(state, refPrices, star, costOverrides);

            const entry = {
                star,
                computedQuality: simAtOptimal.computedQuality,
                optimals,
                optPrices,
                probePrices,
                simAtOptimal,
                simAtCurrentPrices,
            };
            options.push(entry);

            if (!bestOption || entry.simAtOptimal.netProfit > bestOption.simAtOptimal.netProfit) {
                bestOption = entry;
            }
        }

        return {
            bestStar: bestOption ? bestOption.star : 1,
            bestOption,
            options,
        };
    }

    // =========================================================================
    // UI Injection & Live Event Wiring
    // =========================================================================

    function injectStyles() {
        if (document.getElementById('bac-smart-pricing-style')) {
            return;
        }
        $(`<style id="bac-smart-pricing-style">
            #bacSmartPricingPanel {
                margin: 10px 0 8px 0;
                padding: 8px 10px;
                border: 1px solid rgba(255, 255, 255, 0.22);
                border-radius: 5px;
                background: rgba(18, 22, 34, 0.78);
                font-size: 11px;
                line-height: 1.35;
                color: #e6ebf5;
            }
            #bacSmartPricingPanel .bac-sp-header {
                display: flex;
                align-items: center;
                justify-content: space-between;
                gap: 8px;
                cursor: pointer;
                user-select: none;
            }
            #bacSmartPricingPanel .bac-sp-title {
                font-weight: 700;
                font-size: 12px;
                color: #ffffff;
                display: inline-flex;
                align-items: center;
                gap: 6px;
            }
            #bacSmartPricingPanel .bac-sp-badge {
                display: inline-block;
                padding: 1px 6px;
                border-radius: 10px;
                font-size: 10px;
                font-weight: 600;
            }
            #bacSmartPricingPanel .bac-sp-badge-high { background: rgba(41, 255, 102, 0.18); color: #5dff8a; border: 1px solid rgba(41, 255, 102, 0.4); }
            #bacSmartPricingPanel .bac-sp-badge-medium { background: rgba(255, 193, 7, 0.18); color: #ffd454; border: 1px solid rgba(255, 193, 7, 0.4); }
            #bacSmartPricingPanel .bac-sp-badge-model { background: rgba(110, 175, 255, 0.18); color: #8ec3ff; border: 1px solid rgba(110, 175, 255, 0.4); }
            #bacSmartPricingPanel .bac-sp-body {
                margin-top: 8px;
            }
            #bacSmartPricingPanel .bac-sp-meta {
                display: flex;
                flex-wrap: wrap;
                gap: 6px 12px;
                margin-bottom: 6px;
                color: #b7c4db;
            }
            #bacSmartPricingPanel .bac-sp-table {
                width: 100%;
                border-collapse: collapse;
                margin: 6px 0;
            }
            #bacSmartPricingPanel .bac-sp-table th,
            #bacSmartPricingPanel .bac-sp-table td {
                padding: 4px 5px;
                border-bottom: 1px solid rgba(255, 255, 255, 0.10);
                text-align: right;
                white-space: nowrap;
            }
            #bacSmartPricingPanel .bac-sp-table th:first-child,
            #bacSmartPricingPanel .bac-sp-table td:first-child {
                text-align: left;
            }
            #bacSmartPricingPanel .bac-sp-table th {
                color: #9cb0cf;
                font-weight: 600;
                font-size: 10px;
            }
            #bacSmartPricingPanel .bac-sp-sub {
                display: block;
                font-size: 10px;
                color: #93a4bf;
            }
            #bacSmartPricingPanel .bac-sp-pos { color: #5dff8a; }
            #bacSmartPricingPanel .bac-sp-neg { color: #ff6b6b; }
            #bacSmartPricingPanel .bac-sp-warn { color: #ffd454; }
            #bacSmartPricingPanel .bac-sp-btn {
                padding: 2px 6px;
                font-size: 10px;
                border-radius: 3px;
                border: 1px solid rgba(255, 255, 255, 0.28);
                background: rgba(255, 255, 255, 0.10);
                color: #ffffff;
                cursor: pointer;
            }
            #bacSmartPricingPanel .bac-sp-btn:hover {
                background: rgba(255, 255, 255, 0.22);
            }
            #bacSmartPricingPanel .bac-sp-btn-primary {
                border-color: rgba(93, 255, 138, 0.45);
                background: rgba(41, 255, 102, 0.16);
                color: #9bffb5;
            }
            #bacSmartPricingPanel .bac-sp-actions {
                display: flex;
                flex-wrap: wrap;
                gap: 5px;
                margin: 6px 0;
            }
            #bacSmartPricingPanel .bac-sp-summary {
                display: grid;
                grid-template-columns: repeat(4, minmax(0, 1fr));
                gap: 6px;
                margin: 6px 0;
                padding: 6px;
                border-radius: 4px;
                background: rgba(255, 255, 255, 0.05);
            }
            #bacSmartPricingPanel .bac-sp-stat-label {
                font-size: 10px;
                color: #9cb0cf;
            }
            #bacSmartPricingPanel .bac-sp-stat-val {
                font-size: 12px;
                font-weight: 700;
            }
            #bacSmartPricingPanel .bac-sp-stars {
                display: flex;
                flex-wrap: wrap;
                gap: 4px;
                margin: 6px 0;
            }
            #bacSmartPricingPanel .bac-sp-star-pill {
                padding: 2px 6px;
                border-radius: 3px;
                border: 1px solid rgba(255, 255, 255, 0.18);
                background: rgba(255, 255, 255, 0.06);
                cursor: pointer;
                font-size: 10px;
            }
            #bacSmartPricingPanel .bac-sp-star-pill.active {
                border-color: #8ec3ff;
                background: rgba(110, 175, 255, 0.22);
            }
            #bacSmartPricingPanel .bac-sp-star-pill.best {
                border-color: rgba(93, 255, 138, 0.55);
            }
            #bacSmartPricingPanel .bac-sp-footer {
                margin-top: 6px;
                padding-top: 5px;
                border-top: 1px solid rgba(255, 255, 255, 0.10);
                color: #b7c4db;
                font-size: 10px;
            }
            .bac-sp-inline-pct {
                margin-top: 3px;
                font-size: 10px;
                color: #a9bbd8;
            }
        </style>`).appendTo('head');
    }

    function ensurePanelMounted() {
        injectStyles();
        let $panel = $('#bacSmartPricingPanel');
        if ($panel.length === 0) {
            $panel = $(`<div id="bacSmartPricingPanel" style="display:none;"></div>`);
            const $anchor = $('#planLinkExtendedDetails');
            if ($anchor.length > 0) {
                $anchor.after($panel);
            } else {
                $('#planLinkDetails').append($panel);
            }
        }
        return $panel;
    }

    function updateInlinePricePercentages(state, uiPrices) {
        let $inline = $('#bacSmartPricingInlinePct');
        if ($inline.length === 0) {
            const $priceCell = $('#planLinkEconomyPrice').parent();
            if ($priceCell.length > 0) {
                $inline = $('<div id="bacSmartPricingInlinePct" class="bac-sp-inline-pct"></div>');
                $priceCell.append($inline);
            }
        }
        if ($inline.length === 0 || !state) {
            return;
        }
        const parts = CLASSES.map(cls => {
            const stdP = state.standardPrices[cls] || 1;
            const pct = Math.round(((uiPrices[cls] || 0) / stdP) * 100);
            return `${CLASS_META[cls].code}: ${pct}% ($${stdP})`;
        });
        $inline.text(`% of Std: ${parts.join(' | ')}`);
    }

    function setPricesInPlanLinkDom(pricesObj) {
        for (const cls of CLASSES) {
            if (Number.isFinite(pricesObj[cls]) && pricesObj[cls] > 0) {
                $(CLASS_META[cls].inputId).val(Math.round(pricesObj[cls]));
            }
        }
    }

    function setServiceLevelInPlanLinkDom(star) {
        const clampedStar = clamp(Math.round(star), 1, 5);
        $('#planLinkServiceLevel').val(clampedStar);
        // Sync the game's visual star icons if present
        const $bar = $('#serviceLevelBar');
        const fillIcon = $bar.data('fillIcon') || $bar.attr('data-fill-icon');
        const emptyIcon = $bar.data('emptyIcon') || $bar.attr('data-empty-icon');
        if (fillIcon && emptyIcon) {
            $bar.find('img').each(function(idx) {
                $(this).attr('src', idx < clampedStar ? fillIcon : emptyIcon);
            });
        }
    }

    function applyPricesToPlanLink(pricesObj) {
        setPricesInPlanLinkDom(pricesObj);
        renderSimulation();
    }

    function applyServiceLevelToPlanLink(star) {
        setServiceLevelInPlanLinkDom(star);
        renderSimulation();
    }

    function applyStarAndPricesToPlanLink(star, pricesObj) {
        setServiceLevelInPlanLinkDom(star);
        setPricesInPlanLinkDom(pricesObj);
        renderSimulation();
    }

    // =========================================================================
    // Controller State & Rendering
    // =========================================================================

    let activeState = null;
    let loadGeneration = 0;
    let isCollapsed = safeStorageGet(STORAGE_KEY_COLLAPSED, 'false') === 'true';
    let whatIfOverrides = { oilPrice: null, extraWeeklyCost: 0, extraCostPerPax: 0 };

    function renderSimulation() {
        const $panel = ensurePanelMounted();
        if (!activeState) {
            $panel.hide();
            return;
        }

        const ui = readPlanLinkUiSnapshot();
        updateInlinePricePercentages(activeState, ui.prices);

        // If fleet frequency/capacity changed after initial load, rebuild derived costs cleanly
        const capChanged = !activeState.isSimulatedFleet && (
            ui.frequency !== activeState.frequency ||
            ui.capacity.economy !== activeState.capacity.economy ||
            ui.capacity.business !== activeState.capacity.business ||
            ui.capacity.first !== activeState.capacity.first
        );
        if (capChanged && activeState.rawDeps) {
            const deps = activeState.rawDeps;
            activeState = buildRouteState({
                ...deps,
                ui,
            });
            activeState.rawDeps = deps;
        }

        const effectiveOverrides = {
            oilPrice: Number.isFinite(whatIfOverrides.oilPrice) && whatIfOverrides.oilPrice > 0
                ? whatIfOverrides.oilPrice
                : activeState.oilPrice,
            extraWeeklyCost: Number.isFinite(whatIfOverrides.extraWeeklyCost) ? whatIfOverrides.extraWeeklyCost : 0,
            extraCostPerPax: Number.isFinite(whatIfOverrides.extraCostPerPax) ? whatIfOverrides.extraCostPerPax : 0,
        };

        const baselineSim = simulateRouteScenario(activeState, activeState.baselinePrices, activeState.baselineServiceLevel);
        const testSim = simulateRouteScenario(activeState, ui.prices, ui.serviceLevel, effectiveOverrides);
        const profitDelta = testSim.netProfit - baselineSim.netProfit;
        const costDelta = testSim.totalCost - baselineSim.totalCost;

        // Jointly optimize (Star 1..5 + Optimal Y/J/F Prices) so each star reflects the pricing power it unlocks
        const jointStarResult = optimizeStarAndPrices(activeState, effectiveOverrides, ui.prices);
        const bestStar = jointStarResult.bestStar;
        const bestJointOption = jointStarResult.bestOption;
        const bestJointDelta = bestJointOption ? (bestJointOption.simAtOptimal.netProfit - testSim.netProfit) : 0;

        // Reuse the already-computed optimals for the currently selected star level
        const currentStarOption = jointStarResult.options.find(o => o.star === ui.serviceLevel);
        if (currentStarOption) {
            activeState.optimalsByClass = currentStarOption.optimals;
        }

        const badgeClass = activeState.overallConfidence === 'high'
            ? 'bac-sp-badge-high'
            : (activeState.overallConfidence === 'medium' ? 'bac-sp-badge-medium' : 'bac-sp-badge-model');

        const classRowsHtml = CLASSES.map(cls => {
            const meta = CLASS_META[cls];
            const cap = activeState.capacity[cls] || 0;
            const stdP = activeState.standardPrices[cls];
            const testP = ui.prices[cls];
            const opt = activeState.optimalsByClass[cls];
            const model = activeState.demandModels[cls];
            const simCls = testSim.perClass[cls];
            const parity = model ? model.rivalParityPrice : null;

            if (cap <= 0) {
                return `<tr style="opacity:0.45;">
                    <td>${meta.label}</td>
                    <td>$${testP} <span class="bac-sp-sub">${Math.round((testP / Math.max(1, stdP)) * 100)}% std</span></td>
                    <td>${parity ? `$${parity}` : '-'}</td>
                    <td>-</td>
                    <td>No seats</td>
                    <td>-</td>
                </tr>`;
            }

            const lfPct = Math.round(simCls.lf * 100);
            const beText = Number.isFinite(simCls.breakevenLf)
                ? (simCls.breakevenLf > 1 ? '>100% BE' : `${Math.round(simCls.breakevenLf * 100)}% BE`)
                : 'Loss/pax';
            const lfClass = (activeState.rivalsByClass[cls].length >= 2 && simCls.lf < 0.50)
                ? 'bac-sp-neg'
                : (simCls.lf >= simCls.breakevenLf ? 'bac-sp-pos' : 'bac-sp-warn');

            const optDisplay = opt.optimalPrice;
            const optSub = opt.probePrice !== opt.optimalPrice
                ? `Probe: $${opt.probePrice} (${Math.round((opt.probePrice / stdP) * 100)}%)`
                : `${Math.round((optDisplay / stdP) * 100)}% std`;
            const avgLfNote = (model && Number.isFinite(model.regimeAvgLf))
                ? ` | Avg ${Math.round(model.regimeAvgLf * 100)}%`
                : '';

            return `<tr>
                <td>${meta.label}<span class="bac-sp-sub">${cap} seats | ExpQ ${activeState.expectedQuality[cls]}${avgLfNote}</span></td>
                <td>$${testP}<span class="bac-sp-sub">${Math.round((testP / Math.max(1, stdP)) * 100)}% std</span></td>
                <td>${parity ? `$${parity}<span class="bac-sp-sub">${Math.round((parity / stdP) * 100)}% std</span>` : '<span class="bac-sp-sub">No direct</span>'}</td>
                <td><strong>$${optDisplay}</strong><span class="bac-sp-sub">${optSub}</span></td>
                <td class="${lfClass}">${lfPct}%<span class="bac-sp-sub">${beText}</span></td>
                <td><button type="button" class="bac-sp-btn bac-sp-apply-class" data-class="${cls}" data-price="${opt.probePrice}" title="Set ${meta.label} to $${opt.probePrice}">Apply</button></td>
            </tr>`;
        }).join('');

        const starsHtml = jointStarResult.options.map((optEntry) => {
            const { star, simAtOptimal, simAtCurrentPrices, optPrices } = optEntry;
            const jointDelta = simAtOptimal.netProfit - testSim.netProfit;
            const fixedPriceDelta = simAtCurrentPrices.netProfit - testSim.netProfit;
            const isActive = star === ui.serviceLevel;
            const isBest = star === bestStar;
            const optPriceLabel = CLASSES
                .filter(c => activeState.capacity[c] > 0)
                .map(c => `${CLASS_META[c].code} $${optPrices[c]}`)
                .join(' / ');
            const deltaStr = isActive
                ? (Math.abs(jointDelta) >= 100 ? `cur (opt ${formatCurrency(jointDelta, true)})` : 'current')
                : formatCurrency(jointDelta, true);
            const titleText = `Joint optimal (${optPriceLabel}): Net ${formatCurrency(simAtOptimal.netProfit)}/wk (${formatCurrency(jointDelta, true)}) | At current prices only: ${formatCurrency(simAtCurrentPrices.netProfit)}/wk (${formatCurrency(fixedPriceDelta, true)}) | Inflight ${formatCurrency(simAtOptimal.totalInflightCost)}/wk`;
            return `<span class="bac-sp-star-pill${isActive ? ' active' : ''}${isBest ? ' best' : ''}" data-star="${star}" title="${titleText}">
                ${star}★ (Q${simAtOptimal.computedQuality}) ${isBest ? '✓ ' : ''}<span class="${jointDelta > 0 ? 'bac-sp-pos' : (jointDelta < 0 ? 'bac-sp-neg' : '')}">${deltaStr}</span>
            </span>`;
        }).join('');

        // Build historical + rival insight footer
        const footerLines = [];
        for (const cls of CLASSES) {
            const h = activeState.historiesByClass[cls];
            if (h && h.lastPriceChange) {
                const lpc = h.lastPriceChange;
                footerLines.push(
                    `Last ${CLASS_META[cls].code} change (cycle ${lpc.cycle}): $${lpc.oldPrice} → $${lpc.newPrice} (${lpc.priceDeltaPct >= 0 ? '+' : ''}${Math.round(lpc.priceDeltaPct * 100)}%), LF ${Math.round(lpc.oldLf * 100)}% → ${Math.round(lpc.newLf * 100)}%, Profit ${formatCurrency(lpc.profitDelta, true)}/wk`
                );
            }
        }
        const ecoRivals = (activeState.demandModels.economy && activeState.demandModels.economy.rivalSummaries) || [];
        if (ecoRivals.length > 0) {
            const topRivals = ecoRivals.slice(0, 3).map(r => {
                const lf = r.capacity > 0 ? Math.round((r.soldSeats / r.capacity) * 100) : 0;
                return `${r.airlineName}: $${r.price} (Q${r.quality}, ${lf}% LF → parity $${r.parityPrice})`;
            }).join(' | ');
            footerLines.push(`Top Y rivals: ${topRivals}`);
        }
        if (activeState.isSimulatedFleet) {
            footerLines.push(`Note: No planes assigned yet — simulating 1 full-utilization ${activeState.model ? activeState.model.name : 'aircraft'} (${activeState.frequency}/wk).`);
        }

        const profitDeltaClass = profitDelta > 0 ? 'bac-sp-pos' : (profitDelta < 0 ? 'bac-sp-neg' : '');
        const satPct = Math.round(testSim.avgSatisfaction * 100);
        const loyalEffPct = Math.round(Math.max(testSim.avgSatisfaction - 0.6, 0) * 250);
        const bestJointBtnTitle = bestJointOption
            ? `Switch to ${bestStar}★ (Q${bestJointOption.computedQuality}) and apply its optimal prices (${CLASSES.filter(c => activeState.capacity[c] > 0).map(c => `${CLASS_META[c].code} $${bestJointOption.optPrices[c]}`).join(' / ')}) — est. ${formatCurrency(bestJointDelta, true)}/wk vs current test`
            : 'Apply best service star level and prices';

        $panel.html(`
            <div class="bac-sp-header" id="bacSpToggleHeader">
                <span class="bac-sp-title">
                    <span>${isCollapsed ? '▸' : '▾'}</span>
                    <span>Smart Pricing &amp; What-If Simulator</span>
                    <span class="bac-sp-badge ${badgeClass}">${activeState.overallConfidenceLabel}</span>
                </span>
                <span class="${profitDeltaClass}" style="font-weight:600;">
                    Net ${formatCurrency(testSim.netProfit)}/wk (${formatCurrency(profitDelta, true)})
                </span>
            </div>
            <div class="bac-sp-body" style="${isCollapsed ? 'display:none;' : ''}">
                <div class="bac-sp-meta">
                    <span>Computed Q: <strong>${testSim.computedQuality}</strong></span>
                    <span>Exp Q: <strong>Y ${activeState.expectedQuality.economy} / J ${activeState.expectedQuality.business} / F ${activeState.expectedQuality.first}</strong></span>
                    <span>Sat: <strong>${satPct}%</strong> (Loyal eff: ${loyalEffPct}%)</span>
                </div>
                <div class="bac-sp-meta" style="align-items:center;" title="Stress-test cost changes: adjust Oil $/bbl, weekly fixed cost delta, or per-pax variable cost delta">
                    <label>Test Oil $/bbl: <input type="number" id="bacSpTestOil" value="${effectiveOverrides.oilPrice}" min="1" step="1" style="width:48px;font-size:10px;padding:1px 3px;" /></label>
                    <label>Cost Δ $/wk: <input type="number" id="bacSpTestExtraWk" value="${effectiveOverrides.extraWeeklyCost}" step="500" style="width:64px;font-size:10px;padding:1px 3px;" /></label>
                    <label>Cost Δ $/pax: <input type="number" id="bacSpTestExtraPax" value="${effectiveOverrides.extraCostPerPax}" step="5" style="width:48px;font-size:10px;padding:1px 3px;" /></label>
                </div>
                <table class="bac-sp-table">
                    <thead>
                        <tr>
                            <th>Class</th>
                            <th>Test Price</th>
                            <th>Rival Parity</th>
                            <th>Est. Optimal</th>
                            <th>Pred. LF</th>
                            <th></th>
                        </tr>
                    </thead>
                    <tbody>${classRowsHtml}</tbody>
                </table>
                <div class="bac-sp-summary">
                    <div>
                        <div class="bac-sp-stat-label">Est. Revenue</div>
                        <div class="bac-sp-stat-val">${formatCurrency(testSim.totalRevenue)}</div>
                    </div>
                    <div>
                        <div class="bac-sp-stat-label">Total Cost (Δ)</div>
                        <div class="bac-sp-stat-val">${formatCurrency(testSim.totalCost)} <span class="bac-sp-sub">${formatCurrency(costDelta, true)}</span></div>
                    </div>
                    <div>
                        <div class="bac-sp-stat-label">Est. Net Profit</div>
                        <div class="bac-sp-stat-val ${testSim.netProfit >= 0 ? 'bac-sp-pos' : 'bac-sp-neg'}">${formatCurrency(testSim.netProfit)}</div>
                    </div>
                    <div>
                        <div class="bac-sp-stat-label">vs Current</div>
                        <div class="bac-sp-stat-val ${profitDeltaClass}">${formatCurrency(profitDelta, true)}</div>
                    </div>
                </div>
                <div class="bac-sp-stars" title="Joint (Star + Optimal Prices) comparison. Click a star pill to switch service level.">
                    ${starsHtml}
                </div>
                <div class="bac-sp-actions">
                    <button type="button" class="bac-sp-btn bac-sp-btn-primary" id="bacSpApplyBestJoint" title="${bestJointBtnTitle}">Apply Best (${bestStar}★ + Prices)</button>
                    <button type="button" class="bac-sp-btn" id="bacSpApplyProbe">Apply Recommended</button>
                    <button type="button" class="bac-sp-btn" id="bacSpApplyOpt">Apply Full Optimal</button>
                    <button type="button" class="bac-sp-btn" id="bacSpApplyParity">Match Rival Parity</button>
                    <button type="button" class="bac-sp-btn" id="bacSpResetPrices">Reset Current</button>
                </div>
                ${footerLines.length ? `<div class="bac-sp-footer">${footerLines.map(l => `<div>${l}</div>`).join('')}</div>` : ''}
            </div>
        `).show();

        // Wire panel interactions
        $('#bacSpToggleHeader').off('click').on('click', function() {
            isCollapsed = !isCollapsed;
            safeStorageSet(STORAGE_KEY_COLLAPSED, String(isCollapsed));
            renderSimulation();
        });

        $('#bacSpTestOil, #bacSpTestExtraWk, #bacSpTestExtraPax').off('change').on('change', function() {
            const oilVal = parseFloat($('#bacSpTestOil').val());
            const extraWkVal = parseFloat($('#bacSpTestExtraWk').val());
            const extraPaxVal = parseFloat($('#bacSpTestExtraPax').val());
            whatIfOverrides = {
                oilPrice: Number.isFinite(oilVal) && oilVal > 0 ? oilVal : activeState.oilPrice,
                extraWeeklyCost: Number.isFinite(extraWkVal) ? extraWkVal : 0,
                extraCostPerPax: Number.isFinite(extraPaxVal) ? extraPaxVal : 0,
            };
            renderSimulation();
        });

        $panel.find('.bac-sp-apply-class').off('click').on('click', function() {
            const cls = $(this).data('class');
            const p = Number($(this).data('price'));
            if (cls && Number.isFinite(p) && p > 0) {
                applyPricesToPlanLink({ [cls]: p });
            }
        });

        $panel.find('.bac-sp-star-pill').off('click').on('click', function() {
            const star = Number($(this).data('star'));
            if (Number.isFinite(star)) {
                applyServiceLevelToPlanLink(star);
            }
        });

        $('#bacSpApplyBestJoint').off('click').on('click', function() {
            if (bestJointOption) {
                applyStarAndPricesToPlanLink(bestJointOption.star, bestJointOption.optPrices);
            }
        });

        $('#bacSpApplyProbe').off('click').on('click', function() {
            const target = {};
            for (const cls of CLASSES) {
                if (activeState.capacity[cls] > 0 && activeState.optimalsByClass[cls]) {
                    target[cls] = activeState.optimalsByClass[cls].probePrice;
                }
            }
            applyPricesToPlanLink(target);
        });

        $('#bacSpApplyOpt').off('click').on('click', function() {
            const target = {};
            for (const cls of CLASSES) {
                if (activeState.capacity[cls] > 0 && activeState.optimalsByClass[cls]) {
                    target[cls] = activeState.optimalsByClass[cls].optimalPrice;
                }
            }
            applyPricesToPlanLink(target);
        });

        $('#bacSpApplyParity').off('click').on('click', function() {
            const target = {};
            for (const cls of CLASSES) {
                const dm = activeState.demandModels[cls];
                if (activeState.capacity[cls] > 0 && dm && dm.rivalParityPrice) {
                    target[cls] = dm.rivalParityPrice;
                }
            }
            applyPricesToPlanLink(target);
        });

        $('#bacSpResetPrices').off('click').on('click', function() {
            whatIfOverrides = { oilPrice: null, extraWeeklyCost: 0, extraCostPerPax: 0 };
            applyStarAndPricesToPlanLink(activeState.baselineServiceLevel, activeState.baselinePrices);
        });
    }

    async function refreshSmartPricingForLink(linkInfo) {
        const gen = ++loadGeneration;
        whatIfOverrides = { oilPrice: null, extraWeeklyCost: 0, extraCostPerPax: 0 };
        const airline = getActiveAirline();
        if (!linkInfo || !airline || !airline.id || linkInfo.rejection) {
            activeState = null;
            $('#bacSmartPricingPanel').hide();
            return;
        }

        const existingLinkId = linkInfo.existingLink ? linkInfo.existingLink.id : null;
        const ui = readPlanLinkUiSnapshot();

        // Render an immediate preliminary state while async endpoints load
        const defaultExpQ = { economy: 50, business: 65, first: 80 };
        const rawDepsInitial = {
            linkInfo,
            airline,
            fromExpQ: defaultExpQ,
            toExpQ: defaultExpQ,
            historyList: [],
            composition: null,
            maintenanceFactor: Number.isFinite(routeCache.maintenanceFactor) ? routeCache.maintenanceFactor : 1.0,
        };
        activeState = buildRouteState({ ...rawDepsInitial, ui });
        activeState.rawDeps = rawDepsInitial;
        renderSimulation();

        const [fromExpQ, toExpQ, historyList, composition, maintenanceFactor] = await Promise.all([
            fetchExpectedQuality(airline.id, linkInfo.fromAirportId, linkInfo.toAirportId, linkInfo.fromAirportId),
            fetchExpectedQuality(airline.id, linkInfo.fromAirportId, linkInfo.toAirportId, linkInfo.toAirportId),
            fetchLinkHistory(airline.id, existingLinkId),
            fetchLinkComposition(airline.id, existingLinkId),
            fetchMaintenanceFactor(airline.id),
        ]);

        if (gen !== loadGeneration) {
            return;
        }

        const latestUi = readPlanLinkUiSnapshot();
        const fullDeps = {
            linkInfo,
            airline,
            fromExpQ,
            toExpQ,
            historyList,
            composition,
            maintenanceFactor,
        };
        activeState = buildRouteState({ ...fullDeps, ui: latestUi });
        activeState.rawDeps = fullDeps;
        renderSimulation();
    }

    // =========================================================================
    // Non-Invasive Hooks into Airline Club UI
    // =========================================================================

    function wireLiveInputListeners() {
        let rafPending = false;
        const scheduleRender = () => {
            if (rafPending || !activeState) {
                return;
            }
            rafPending = true;
            requestAnimationFrame(() => {
                rafPending = false;
                renderSimulation();
            });
        };

        $(document).off('.bacSmartPricing');
        $(document).on('input.bacSmartPricing change.bacSmartPricing', '#planLinkEconomyPrice, #planLinkBusinessPrice, #planLinkFirstPrice', scheduleRender);
        $(document).on('click.bacSmartPricing', '#serviceLevelBar, #serviceLevelBar img, #planLinkExtendedDetails img.button', () => {
            setTimeout(scheduleRender, 0);
        });
        $(document).on('change.bacSmartPricing', '#planLinkModelSelect', () => {
            setTimeout(() => {
                const latestInfo = (typeof unsafeWindow !== 'undefined' && unsafeWindow.planLinkInfo)
                    || (typeof planLinkInfo !== 'undefined' ? planLinkInfo : null);
                if (latestInfo) {
                    refreshSmartPricingForLink(latestInfo);
                }
            }, 0);
        });
    }

    function installHooks() {
        wireLiveInputListeners();

        // Wrap updatePlanLinkInfo without replacing BAC or game logic
        if (typeof unsafeWindow.updatePlanLinkInfo === 'function' && !unsafeWindow.updatePlanLinkInfo._bacSmartPricingWrapped) {
            const prevUpdatePlanLinkInfo = unsafeWindow.updatePlanLinkInfo;
            const wrapped = function(linkInfo, isRefresh) {
                const res = prevUpdatePlanLinkInfo.apply(this, arguments);
                try {
                    refreshSmartPricingForLink(linkInfo);
                } catch (e) {
                    console.error('[BAC Smart Pricing] Failed to refresh pricing panel:', e);
                }
                return res;
            };
            wrapped._bacSmartPricingWrapped = true;
            unsafeWindow.updatePlanLinkInfo = wrapped;
        }

        // Wrap updateTotalValues so airplane / frequency changes update simulation live
        if (typeof unsafeWindow.updateTotalValues === 'function' && !unsafeWindow.updateTotalValues._bacSmartPricingWrapped) {
            const prevUpdateTotalValues = unsafeWindow.updateTotalValues;
            const wrappedTotal = function() {
                const res = prevUpdateTotalValues.apply(this, arguments);
                try {
                    if (activeState) {
                        renderSimulation();
                    }
                } catch (e) {
                    console.error('[BAC Smart Pricing] Failed to update totals simulation:', e);
                }
                return res;
            };
            wrappedTotal._bacSmartPricingWrapped = true;
            unsafeWindow.updateTotalValues = wrappedTotal;
        }

        // Clear caches on cycleCompleted WebSocket push
        if (typeof unsafeWindow.onMessage === 'function' && !unsafeWindow.onMessage._bacSmartPricingWrapped) {
            const prevOnMessage = unsafeWindow.onMessage;
            const wrappedOnMessage = function(evt) {
                try {
                    const data = evt && typeof evt.data === 'string' ? JSON.parse(evt.data) : null;
                    if (data && data.messageType === 'cycleCompleted') {
                        routeCache.cycle = null;
                    }
                } catch (e) {
                    // Ignore non-JSON websocket messages
                }
                return prevOnMessage.apply(this, arguments);
            };
            wrappedOnMessage._bacSmartPricingWrapped = true;
            unsafeWindow.onMessage = wrappedOnMessage;
        }
    }

    // Export pure calculation engine for testing and inspection
    unsafeWindow.BACSmartPricing = {
        computeStandardPrice,
        computeFlightDuration,
        computeStandardFlightDuration,
        computeLinkQuality,
        computeQualityAdjustRatio,
        computeTripDurationAdjustRatio,
        computePerceivedCostForPref,
        computePassengerSatisfaction,
        computeAccountingFuelCost,
        computeInflightCostPerPax,
        computeMultiClassCrewCost,
        computeAirportFeesWeekly,
        computeMarginalSqCost,
        computeVariableCostPerPax,
        computeBreakevenLoadFactor,
        computeWeightedPerceivedCost,
        solveRivalParityPrice,
        expectedCappedDemand,
        invertCappedDemand,
        analyzeClassHistory,
        computeStructuralCaptureFactor,
        buildClassDemandModel,
        optimizeClassPrice,
        optimizeStarAndPrices,
        simulateRouteScenario,
        buildRouteState,
        refreshSmartPricingForLink,
        installHooks,
        PREFERENCE_ARCHETYPES,
        DEFAULT_PREFERENCE_WEIGHTS_BY_CLASS,
    };

    $(document).ready(() => {
        installHooks();
        // Re-check after 1.5s in case another userscript (e.g. Better Airline Club.user.js) wraps updatePlanLinkInfo on ready
        setTimeout(() => installHooks(), 1500);
    });

    if (typeof GM_info !== 'undefined' && GM_info && GM_info.script) {
        console.log(`${GM_info.script.name} (${GM_info.script.version}) loaded`);
    }
})();
