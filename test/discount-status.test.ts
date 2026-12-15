import assert from "node:assert/strict";
import { test } from "node:test";
import {
  customDiscountStatus, customQuote, mergeCustomPricing, localTime, parseCustomPricing,
} from "../src/core/pricing/custom.js";
import { summarize } from "../src/core/usage.js";
import {
  costAmountSegments, discountStatusRows, formatCostsWithOriginal, formatDiscountWindow, formatWeekdays, usageRows,
} from "../src/ui/presentation.js";

// 2026-12-09 02:30 UTC is 10:30 in Asia/Shanghai (Wednesday, ISO 3).
const WEDNESDAY_1030 = Date.UTC(2026, 11, 9, 2, 30);
// Wednesday 23:30 Shanghai, inside a 22:00–06:00 window.
const WEDNESDAY_2330 = Date.UTC(2026, 11, 9, 15, 30);

test("discount status reports the current window, combined factor and the next change", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    providers: { p: { discount: 0.9 } },
    models: { "p/m": {
      prices: { input: 10 },
      discount: 0.8,
      discountWindows: [{ windows: [{ start: "22:00", end: "06:00" }], discount: 0.5 }],
    } },
  });
  const model = { providerID: "p", id: "m" };
  // Wednesday 23:30 Shanghai is inside the late window: 0.9 × 0.8 × 0.5 = 0.36.
  const night = customDiscountStatus(config, model, WEDNESDAY_2330)!;
  assert.ok(Math.abs(night.multiplier! - 0.36) < 1e-9);
  assert.deepEqual(night.active, [{ start: "22:00", end: "06:00" }]);
  // The window closes at 06:00 Shanghai the next morning.
  assert.equal(night.nextAt, Date.UTC(2026, 11, 9, 22, 0));
  assert.ok(Math.abs(night.nextMultiplier! - 0.72) < 1e-9);
  assert.deepEqual(night.nextActive, []);

  // Daytime leaves the window but keeps both always-on factors.
  const day = customDiscountStatus(config, model, WEDNESDAY_1030)!;
  assert.ok(Math.abs(day.multiplier! - 0.72) < 1e-9);
  assert.deepEqual(day.active, []);
  // The evening window opens at 22:00 Shanghai and brings the window factor back.
  assert.equal(day.nextAt, Date.UTC(2026, 11, 9, 14, 0));
  assert.ok(Math.abs(day.nextMultiplier! - 0.36) < 1e-9);
  assert.deepEqual(day.nextActive, [{ start: "22:00", end: "06:00" }]);
  assert.equal(day.timezone, "Asia/Shanghai");
});

test("discount status follows only models with a custom rule", () => {
  const plain = parseCustomPricing({ models: { "p/m": { prices: { input: 1 } } } });
  // A model rule with no factor reports a neutral multiplier so the caller decides.
  assert.equal(customDiscountStatus(plain, { providerID: "p", id: "m" }, WEDNESDAY_1030)?.multiplier, 1);
  // Provider-only config never prices a call, so it has no status either.
  const providerOnly = parseCustomPricing({ providers: { p: { discount: 0.5 } } });
  assert.equal(customDiscountStatus(providerOnly, { providerID: "p", id: "m" }, WEDNESDAY_1030), undefined);
  assert.equal(customDiscountStatus(undefined, { providerID: "p", id: "m" }, WEDNESDAY_1030), undefined);
});

test("the next change also fires when the open period changes at an equal factor", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": { prices: { input: 1 }, discountWindows: [
      { windows: [{ start: "00:00", end: "12:00" }], discount: 0.5 },
      { windows: [{ start: "12:00", end: "24:00" }], discount: 0.5 },
    ] } },
  });
  const status = customDiscountStatus(config, { providerID: "p", id: "m" }, WEDNESDAY_1030)!;
  assert.equal(status.multiplier, 0.5);
  assert.deepEqual(status.active, [{ start: "00:00", end: "12:00" }]);
  // The factor stays 0.5, but the displayed period becomes 12:00–24:00.
  assert.equal(status.nextAt, Date.UTC(2026, 11, 9, 4, 0));
  assert.deepEqual(status.nextActive, [{ start: "12:00", end: "24:00" }]);
});

test("discount status rows render the current period and the next change separately", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": { prices: { input: 10 }, discountWindows: [{ windows: [{ start: "22:00", end: "06:00" }], discount: 0.5 }] } },
  });
  const model = { providerID: "p", id: "m" };
  const night = customDiscountStatus(config, model, WEDNESDAY_2330);
  assert.deepEqual(discountStatusRows(night, WEDNESDAY_2330), [
    ["Discount", "22–06 0.5×"], ["Next", "Thu 06 full price"],
  ]);
  assert.deepEqual(discountStatusRows(night, WEDNESDAY_2330, true), [
    ["Discount", "22:00–06:00 0.5× (50% off)"], ["Next", "Thu 06:00 full price"],
  ]);
  const day = customDiscountStatus(config, model, WEDNESDAY_1030);
  assert.deepEqual(discountStatusRows(day, WEDNESDAY_1030), [
    ["Discount", "full"], ["Next", "22–06 0.5×"],
  ]);
  assert.deepEqual(discountStatusRows(undefined), []);
  // An always-on factor has no period and no scheduled change, so it stays on one row.
  const always = customDiscountStatus(parseCustomPricing({ models: { "p/m": { prices: { input: 1 }, discount: 0.8 } } }),
    model, WEDNESDAY_1030);
  assert.deepEqual(discountStatusRows(always, WEDNESDAY_1030), [["Discount", "always-on 0.8×"]]);
  // A neutral rule has nothing to report.
  const neutral = customDiscountStatus(parseCustomPricing({ models: { "p/m": { prices: { input: 1 }, discount: 1 } } }),
    model, WEDNESDAY_1030);
  assert.deepEqual(discountStatusRows(neutral, WEDNESDAY_1030), []);
});

test("the sidebar inserts discount rows after Est. Cost and before performance rows", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": { prices: { input: 10 }, discountWindows: [{ windows: [{ start: "22:00", end: "06:00" }], discount: 0.5 }] } },
  });
  const summary = summarize([
    { id: "a", type: "assistant", model: { providerID: "p", id: "m" }, tokens: { input: 1_000_000 } },
  ], new Map(), config);
  const status = customDiscountStatus(config, { providerID: "p", id: "m" }, WEDNESDAY_2330);
  const rows = usageRows(summary, undefined, { tps: 12 }, undefined,
    discountStatusRows(status, WEDNESDAY_2330));
  const labels = rows.map(([label]) => label);
  assert.deepEqual(labels.slice(labels.indexOf("Est. Cost")), ["Est. Cost", "Discount", "Next", "TPS"]);
  assert.deepEqual(rows.find(([label]) => label === "Next"), ["Next", "Thu 06 full price"]);
});

test("the next change is found for a weekday-limited window more than a day away", () => {
  // Only Friday 22:00–06:00. Wednesday noon's next change is Friday evening.
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": { prices: { input: 1 }, discountWindows: [
      { windows: [{ start: "22:00", end: "06:00", days: [5] }], discount: 0.5 },
    ] } },
  });
  const status = customDiscountStatus(config, { providerID: "p", id: "m" }, WEDNESDAY_1030)!;
  assert.equal(status.multiplier, 1);
  // 2026-12-11 22:00 Shanghai = 14:00 UTC.
  assert.equal(status.nextAt, Date.UTC(2026, 11, 11, 14, 0));
  assert.deepEqual(status.nextActive, [{ start: "22:00", end: "06:00", days: [5] }]);
});

test("zoned boundaries resolve through non-hour UTC offsets and DST", () => {
  // Asia/Kathmandu is UTC+05:45: 22:00 local is 16:15 UTC.
  const kathmandu = parseCustomPricing({
    timezone: "Asia/Kathmandu",
    models: { "p/m": { prices: { input: 1 }, discountWindows: [{ windows: [{ start: "22:00", end: "06:00" }], discount: 0.5 }] } },
  });
  assert.equal(customDiscountStatus(kathmandu, { providerID: "p", id: "m" }, WEDNESDAY_1030)?.nextAt,
    Date.UTC(2026, 11, 9, 16, 15));
  // America/New_York switches EST→EDT on 2027-03-14. The 22:00 boundary on the
  // switch day is 02:00 UTC the next day, not 03:00 UTC.
  const newYork = parseCustomPricing({
    timezone: "America/New_York",
    models: { "p/m": { prices: { input: 1 }, discountWindows: [{ windows: [{ start: "22:00", end: "06:00" }], discount: 0.5 }] } },
  });
  const beforeSwitch = customDiscountStatus(newYork, { providerID: "p", id: "m" }, Date.UTC(2027, 2, 14, 12, 0))!;
  assert.equal(beforeSwitch.multiplier, 1);
  assert.equal(beforeSwitch.nextAt, Date.UTC(2027, 2, 15, 2, 0));
});

test("weekday labels collapse runs and name the opening day of a cross-midnight window", () => {
  assert.equal(formatWeekdays([1, 2, 3, 4, 5]), "Mon–Fri");
  assert.equal(formatWeekdays([1, 3, 5]), "Mon, Wed, Fri");
  assert.equal(formatWeekdays([1, 2, 3, 4, 5, 6, 7]), undefined);
  assert.equal(formatWeekdays([6, 7]), "Sat–Sun");
  assert.equal(formatDiscountWindow({ start: "22:00", end: "06:00", days: [5] }, false), "Fri 22–06");
  assert.equal(formatDiscountWindow({ start: "22:00", end: "06:00", days: [5] }, true), "Fri 22:00–06:00");
});

test("clocks normalize to HH:MM and reject non-existent minute-24 values", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": { prices: { input: 10 }, discountWindows: [
      // `24:30` is not a real clock time; the end is dropped and the window
      // ends at end-of-day rather than at an unreachable minute.
      { windows: [{ start: "22:00", end: "24:30" }], discount: 0.5 },
    ] } },
  });
  const status = customDiscountStatus(config, { providerID: "p", id: "m" }, WEDNESDAY_2330)!;
  assert.deepEqual(status.active, [{ start: "22:00", end: "24:00" }]);
  // `24:00` stays the documented end-of-day value and matches every minute.
  const midnight = parseCustomPricing({ models: { "p/m": { schedules: [
    { windows: [{ start: "00:00", end: "24:00" }], prices: { input: 1 } },
  ] } } });
  assert.equal(customQuote(midnight, { providerID: "p", id: "m" }, WEDNESDAY_1030)?.prices[0]?.input, 1);
  // A single-digit hour is padded so window labels stay aligned.
  const padded = parseCustomPricing({ models: { "p/m": { prices: { input: 10 }, discountWindows: [
    { windows: [{ start: "9:00", end: "12:00" }], discount: 0.5 },
  ] } } });
  assert.deepEqual(customDiscountStatus(padded, { providerID: "p", id: "m" }, WEDNESDAY_1030)?.active,
    [{ start: "09:00", end: "12:00" }]);
});

test("discount windows follow the documented fallback when every window is unusable", () => {
  const parsed = parseCustomPricing({ models: { "p/m": {
    prices: { input: 10 },
    discountWindows: [{ windows: [{ start: "25:00" }], discount: 0.1 }],
  } } });
  // `25:00` is dropped, leaving an entry without windows: the documented
  // behaviour is the level's fallback factor, identical to the schedule rules.
  assert.deepEqual(parsed.models["p/m"]?.discountWindows, [{ discount: 0.1 }]);
  assert.equal(customDiscountStatus(parsed, { providerID: "p", id: "m" }, WEDNESDAY_1030)?.multiplier, 0.1);
});

test("local times never throw on an invalid timestamp", () => {
  assert.doesNotThrow(() => localTime(Number.NaN, "UTC"));
  assert.doesNotThrow(() => localTime(Number.POSITIVE_INFINITY, "Asia/Shanghai"));
  assert.doesNotThrow(() => localTime(8.64e15 + 1, "UTC"));
  const quote = customQuote(
    parseCustomPricing({ models: { "p/m": { prices: { input: 1 } } } }),
    { providerID: "p", id: "m" }, Number.NaN,
  );
  assert.equal(quote?.prices[0]?.input, 1);
  // A status lookup on an invalid timestamp still resolves instead of throwing.
  const status = customDiscountStatus(
    parseCustomPricing({ models: { "p/m": { prices: { input: 1 }, discount: 0.5 } } }),
    { providerID: "p", id: "m" }, Number.NaN,
  );
  assert.equal(status?.multiplier, 0.5);
});

test("a partial custom lens still reports its own pre-factor subtotal", () => {
  const config = parseCustomPricing({ models: {
    "p/m": { prices: { input: 10 }, discount: 0.5 },
  } });
  const summary = summarize([
    { id: "a", type: "assistant", model: { providerID: "p", id: "m" }, tokens: { input: 1_000_000 } },
    // No custom rule for this model: the lens stays partial.
    { id: "b", type: "assistant", model: { providerID: "p", id: "other" }, tokens: { input: 1_000_000 } },
  ], new Map(), config);
  assert.equal(summary.costs.custom.status, "partial");
  assert.equal(summary.costs.custom.cost, 5);
  // Only the priced call contributes to the pre-factor total; it is not a
  // complete stand-in for the whole tree, hence the partial marker.
  assert.equal(summary.costs.customOriginal, 10);
  assert.equal(formatCostsWithOriginal(summary.costs), "$-/$-/$5.00 (orig $10.00) · partial");
});

test("the original price is shown next to every factored custom total", () => {
  const base = { template: "$0.00", opencode: { cost: 0, status: "unavailable" as const }, builtin: { cost: 0, status: "unavailable" as const } };
  const discounted = { ...base, custom: { cost: 5, status: "complete" as const }, customOriginal: 10 };
  assert.deepEqual(costAmountSegments(discounted), [
    { text: "$-/$-/$5.00 " }, { text: "$10.00", original: true },
  ]);
  assert.equal(formatCostsWithOriginal(discounted), "$-/$-/$5.00 (orig $10.00)");
  // A markup charges more than its base: the base is still the superseded
  // amount, so it is struck for the same reason as a discount.
  const markedUp = { ...base, custom: { cost: 12, status: "complete" as const }, customOriginal: 10 };
  assert.deepEqual(costAmountSegments(markedUp), [
    { text: "$-/$-/$12.00 " }, { text: "$10.00", original: true },
  ]);
  // An unavailable custom lens keeps its unit-marked marker, not a bogus original.
  const missing = { ...base, custom: { cost: 0, status: "unavailable" as const }, customOriginal: 10 };
  assert.deepEqual(costAmountSegments(missing), [{ text: "$-/$-/$-" }]);
  assert.equal(formatCostsWithOriginal(missing), "$-/$-/$-");
  // A base amount that rounds to the same string as the charge adds no second
  // amount: repeating it would imply a visible difference that is not there.
  const rounded = { ...base, custom: { cost: 0.1234, status: "complete" as const }, customOriginal: 0.1236 };
  assert.deepEqual(costAmountSegments(rounded), [{ text: "$-/$-/$0.12" }]);
  assert.equal(formatCostsWithOriginal(rounded), "$-/$-/$0.12");
  // An empty session keeps the plain em dash.
  const empty = { ...base, opencode: { cost: 0, status: "empty" as const }, builtin: { cost: 0, status: "empty" as const }, custom: { cost: 0, status: "empty" as const } };
  assert.deepEqual(costAmountSegments(empty), [{ text: "—" }]);
  assert.equal(formatCostsWithOriginal(empty), "—");
});

test("merged discounts keep file windows when options omit them", () => {
  const merged = mergeCustomPricing(
    { timezone: "Asia/Shanghai", providers: { p: { discountWindows: [{ windows: [{ start: "22:00", end: "06:00" }], discount: 0.5 }] } },
      models: { "p/m": { prices: { input: 10 }, discount: 0.9 } } },
    { models: { "p/m": { prices: { input: 10 } } } },
  );
  assert.equal(merged.providers.p?.discountWindows?.length, 1);
  // The options rule replaces the model rule, so its factor starts over.
  assert.equal(merged.models["p/m"]?.discount, undefined);
  assert.equal(merged.models["p/m"]?.schedules[0]?.prices.input, 10);
});

test("per-category discount status reports each factor and the next change", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": {
      prices: { input: 10, output: 20 },
      discount: { input: 0.5, output: 1, cacheRead: 2 },
      discountWindows: [{ windows: [{ start: "22:00", end: "06:00" }], discount: { input: 1, output: 2 } }],
    } },
  });
  const model = { providerID: "p", id: "m" };
  const night = customDiscountStatus(config, model, WEDNESDAY_2330)!;
  assert.deepEqual(night.factors, { input: 0.5, output: 2, cacheRead: 2, cacheWrite: 1 });
  assert.equal(night.multiplier, undefined);
  assert.equal(night.nextAt, Date.UTC(2026, 11, 9, 22, 0));
  assert.deepEqual(night.nextFactors, { input: 0.5, output: 1, cacheRead: 2, cacheWrite: 1 });
  assert.equal(night.nextMultiplier, undefined);
  assert.deepEqual(discountStatusRows(night, WEDNESDAY_2330), [
    ["Discount", "22–06 input 0.5×, output 2×, cacheRead 2×"],
    ["Next", "Thu 06 input 0.5×, cacheRead 2×"],
  ]);
  assert.deepEqual(discountStatusRows(night, WEDNESDAY_2330, true), [
    ["Discount", "22:00–06:00 input 0.5× (50% off), output 2× (100% markup), cacheRead 2× (100% markup)"],
    ["Next", "Thu 06:00 input 0.5× (50% off), cacheRead 2× (100% markup)"],
  ]);
  const day = customDiscountStatus(config, model, WEDNESDAY_1030)!;
  assert.deepEqual(day.factors, { input: 0.5, output: 1, cacheRead: 2, cacheWrite: 1 });
  assert.deepEqual(day.nextFactors, { input: 0.5, output: 2, cacheRead: 2, cacheWrite: 1 });
  assert.deepEqual(discountStatusRows(day, WEDNESDAY_1030), [
    ["Discount", "always-on input 0.5×, cacheRead 2×"],
    ["Next", "22–06 input 0.5×, output 2×, cacheRead 2×"],
  ]);
  // A per-category object with every category at 1 is neutral.
  const neutral = customDiscountStatus(parseCustomPricing({
    models: { "p/m": { prices: { input: 1 }, discount: { input: 1, output: 1 } } },
  }), model, WEDNESDAY_1030)!;
  assert.equal(neutral.multiplier, 1);
  assert.deepEqual(discountStatusRows(neutral, WEDNESDAY_1030), []);
});
