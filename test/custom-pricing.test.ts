import assert from "node:assert/strict";
import { test } from "node:test";
import {
  customQuote, customTemplate, DEFAULT_CUSTOM_TEMPLATE, formatCustomAmount, localTime,
  mergeCustomPricing, parseCustomPricing, parseTemplate, renderTemplate,
} from "../src/core/pricing/custom.js";
import { summarize, summarizeModels } from "../src/core/usage.js";
import { formatDiscount, formatDiscountFactors, formatLensCosts } from "../src/ui/presentation.js";
import type { UsageMessage } from "../src/core/types.js";

// 2026-12-09 02:30 UTC is 10:30 in Asia/Shanghai (Wednesday, ISO 3).
const WEDNESDAY_1030 = Date.UTC(2026, 11, 9, 2, 30);
// 2026-12-12 02:30 UTC is Saturday 10:30 in Asia/Shanghai (ISO 6).
const SATURDAY_1030 = Date.UTC(2026, 11, 12, 2, 30);

test("parsing rejects malformed rules but keeps every valid one", () => {
  const parsed = parseCustomPricing({
    timezone: "Asia/Shanghai",
    template: "$0.00",
    models: {
      "Vendor/Model": { prices: { input: 1, output: 2, cacheRead: 0.1, cacheWrite: 0.2 } },
      "vendor/model": { schedules: [{ windows: [{ start: "09:00", end: "18:00" }], prices: { input: 3 } }] },
      broken: { schedules: [] },
      invalid: { prices: { input: "1" } },
      bare: { prices: { output: 5 }, template: "0.0000 USD" },
    },
  });
  assert.equal(parsed.timezone, "Asia/Shanghai");
  // Later duplicate keys win deterministically by insertion order of the source object.
  assert.ok(parsed.models["vendor/model"]);
  assert.equal(parsed.models.invalid, undefined);
  assert.equal(parsed.models.broken, undefined);
  assert.equal(parsed.models.bare?.template, "0.0000 USD");
});

test("plugin options extend and override file rules per model", () => {
  const merged = mergeCustomPricing(
    { models: { "a/b": { prices: { input: 1 }, template: "￥0.00" }, "c/d": { prices: { input: 2 } } }, timezone: "UTC" },
    { models: { "a/b": { prices: { input: 9 } } } },
  );
  assert.equal(merged.timezone, "UTC");
  assert.deepEqual(merged.models["a/b"]?.schedules[0]?.prices, { input: 9 });
  // The file's template survives an options rule that only replaces prices.
  assert.equal(merged.models["a/b"]?.template, "￥0.00");
  assert.deepEqual(merged.models["c/d"]?.schedules[0]?.prices, { input: 2 });
});

test("timezone-aware windows match the message time, not the wall clock", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "vendor/model": { schedules: [
      { windows: [{ start: "09:00", end: "12:00", days: [1, 2, 3, 4, 5] }], prices: { input: 10 }, template: "peak" },
      { windows: [], prices: { input: 5 }, template: "offpeak" },
    ] } },
  });
  const model = { providerID: "vendor", id: "model" };
  assert.equal(customQuote(config, model, WEDNESDAY_1030)?.template, "peak");
  assert.equal(customQuote(config, model, WEDNESDAY_1030)?.prices[0]?.input, 10);
  // Weekends fall through to the catch-all off-peak schedule.
  assert.equal(customQuote(config, model, SATURDAY_1030)?.template, "offpeak");
  assert.equal(customQuote(config, model, SATURDAY_1030)?.prices[0]?.input, 5);
});

test("cross-midnight windows and unknown zones degrade safely", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "vendor/model": { schedules: [
      { windows: [{ start: "22:00", end: "06:00" }], prices: { input: 1 } },
      { windows: [], prices: { input: 9 } },
    ] } },
  });
  const model = { providerID: "vendor", id: "model" };
  // 23:00 Shanghai → inside the late window.
  assert.equal(customQuote(config, model, Date.UTC(2026, 11, 9, 15, 0))?.prices[0]?.input, 1);
  // 12:00 Shanghai → outside; falls back.
  assert.equal(customQuote(config, model, Date.UTC(2026, 11, 9, 4, 0))?.prices[0]?.input, 9);
  // An invalid zone must not hide configured prices; local-time fallback still selects a schedule.
  const broken = parseCustomPricing({ timezone: "Not/AZone", models: { "vendor/model": { prices: { input: 4 } } } });
  assert.equal(customQuote(broken, model, WEDNESDAY_1030)?.prices[0]?.input, 4);
  assert.doesNotThrow(() => localTime(WEDNESDAY_1030, "Not/AZone"));
});

test("a cross-midnight window with weekday limits uses the opening day", () => {
  // Friday 22:00–06:00 covers Saturday 03:00 as well as Friday's evening.
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": { schedules: [
      { windows: [{ start: "22:00", end: "06:00", days: [5] }], prices: { input: 1 } },
      { windows: [], prices: { input: 9 } },
    ] } },
  });
  const model = { providerID: "p", id: "m" };
  // 2026-12-11 is Friday. 23:00 → same open day.
  assert.equal(customQuote(config, model, Date.UTC(2026, 11, 11, 15, 0))?.prices[0]?.input, 1);
  // Saturday 03:00 inherits Friday's open window.
  assert.equal(customQuote(config, model, Date.UTC(2026, 11, 11, 19, 0))?.prices[0]?.input, 1);
  // Sunday 03:00 does not inherit Saturday (not in the list).
  assert.equal(customQuote(config, model, Date.UTC(2026, 11, 12, 19, 0))?.prices[0]?.input, 9);
  // Thursday 23:00 is not open.
  assert.equal(customQuote(config, model, Date.UTC(2026, 11, 10, 15, 0))?.prices[0]?.input, 9);
});

test("lookup prefers provider/model, then bare ID, then the wildcard rule", () => {
  const config = parseCustomPricing({ models: {
    "p/m": { prices: { input: 1 } },
    m2: { prices: { input: 2 } },
    "*": { prices: { input: 3 } },
  } });
  assert.equal(customQuote(config, { providerID: "p", id: "m" }, WEDNESDAY_1030)?.prices[0]?.input, 1);
  assert.equal(customQuote(config, { providerID: "x", id: "m2" }, WEDNESDAY_1030)?.prices[0]?.input, 2);
  assert.equal(customQuote(config, { providerID: "x", id: "other" }, WEDNESDAY_1030)?.prices[0]?.input, 3);
  assert.equal(customTemplate(config, { providerID: "p", id: "m" }), DEFAULT_CUSTOM_TEMPLATE);
});

test("templates place the number where their sample number appears", () => {
  assert.deepEqual(parseTemplate("$0.00"), { prefix: "$", suffix: "", decimals: 2 });
  assert.deepEqual(parseTemplate("￥0.0000"), { prefix: "￥", suffix: "", decimals: 4 });
  assert.deepEqual(parseTemplate("0.00 credits"), { prefix: "", suffix: " credits", decimals: 2 });
  assert.deepEqual(parseTemplate("€ 0"), { prefix: "€ ", suffix: "", decimals: 0 });
  // A bare template renders the number alone, and an explicit placeholder wins.
  assert.deepEqual(parseTemplate("{amount}"), { prefix: "", suffix: "", decimals: 2 });
  assert.deepEqual(parseTemplate("T {amount} U"), { prefix: "T ", suffix: " U", decimals: 2 });
  assert.equal(renderTemplate(parseTemplate("$0.00"), "12.34"), "$12.34");
  assert.equal(formatCustomAmount("$0.00", 0), "$0.00");
  assert.equal(formatCustomAmount("￥0.00", 42.5), "￥42.50");
  assert.equal(formatCustomAmount("0.0000 credits", 1.5), "1.5000 credits");
  assert.equal(formatCustomAmount("0.00 credits", undefined), "- credits");
});

test("custom lens uses per-model time-of-day rates and its own unit in the triple", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "deepseek/deepseek-v4-flash": { schedules: [
      { windows: [{ start: "09:00", end: "12:00", days: [1, 2, 3, 4, 5] }], prices: { input: 2, output: 8 }, template: "￥0.00" },
      { windows: [], prices: { input: 1, output: 4 }, template: "￥0.00" },
    ] } },
  });
  const model = { providerID: "deepseek", id: "deepseek-v4-flash" };
  const peak: UsageMessage = {
    id: "peak", type: "assistant", model, time: { created: WEDNESDAY_1030 },
    tokens: { input: 1_000_000, output: 1_000_000 },
  };
  const offpeak: UsageMessage = {
    id: "offpeak", type: "assistant", model, time: { created: SATURDAY_1030 },
    tokens: { input: 1_000_000, output: 1_000_000 },
  };
  const summary = summarize([peak, offpeak], new Map(), config);
  // Peak 2 + 8 = 10, off-peak 1 + 4 = 5; total 15 in the custom unit.
  assert.equal(summary.costs.custom.cost, 15);
  assert.equal(summary.costs.custom.status, "complete");
  assert.equal(summary.costs.template, "￥0.00");
  // The built-in snapshot also prices this real model; only OpenCode has no catalog entry.
  assert.equal(summary.costs.opencode.status, "unavailable");
  assert.equal(summary.costs.builtin.status, "complete");
  assert.match(formatLensCosts(summary.costs), /^\$-\/\$[\d.]+\/￥15\.00$/);
});

test("a message outside any custom window or model is counted as a missing custom price", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": { schedules: [{ windows: [{ start: "09:00", end: "10:00" }], prices: { input: 1 } }] } },
  });
  const message: UsageMessage = {
    id: "outside", type: "assistant", model: { providerID: "p", id: "m" },
    time: { created: WEDNESDAY_1030 }, tokens: { input: 1_000_000 },
  };
  // 10:30 is outside [09:00, 10:00) and the rule has no catch-all.
  const summary = summarize([message], new Map(), config);
  assert.equal(summary.costs.custom.status, "unavailable");
  assert.equal(summary.costs.custom.cost, 0);
  const row = summarizeModels([message], new Map(), config)[0]!;
  assert.equal(row.unpriced.custom, 1);
});

test("custom schedule honors context tiers per call through the shared estimator", () => {
  const config = parseCustomPricing({ models: { "p/m": { prices: { input: 10, output: 10 } } } });
  const model = { providerID: "p", id: "m" };
  const usage: UsageMessage = { id: "a", type: "assistant", model, tokens: { input: 2_000_000, output: 1_000_000 } };
  const summary = summarize([usage], new Map(), config);
  assert.equal(summary.costs.custom.cost, 30);
  // Missing cache rates stay missing rather than being filled with zero.
  const cache: UsageMessage = { id: "b", type: "assistant", model, tokens: { cache: { write: 1_000_000 } } };
  assert.equal(summarize([cache], new Map(), config).costs.custom.status, "unavailable");
});

test("provider and model discount levels multiply into one custom multiplier", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    providers: { p: { discount: 0.9 } },
    models: { "p/m": { prices: { input: 10, output: 10 }, discount: 0.8 } },
  });
  const model = { providerID: "p", id: "m" };
  // 1M input at 10 plus 1M output at 10 = 20, times 0.9 × 0.8 = 14.4.
  const summary = summarize([{ id: "a", type: "assistant", model, tokens: { input: 1_000_000, output: 1_000_000 } }], new Map(), config);
  assert.ok(Math.abs(summary.costs.custom.cost - 14.4) < 1e-9);
  assert.equal(summary.costs.custom.status, "complete");
});

test("time windows multiply on top of the always-on level and only when they match", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    providers: {
      p: {
        discount: 0.9,
        discountWindows: [{ windows: [{ start: "09:00", end: "12:00", days: [3] }], discount: 0.5 }],
      },
    },
    models: {
      "p/m": {
        prices: { input: 10 },
        discount: 0.8,
        // A weekend window that never matches a Wednesday call.
        discountWindows: [{ windows: [{ start: "00:00", end: "24:00", days: [6, 7] }], discount: 0.25 }],
      },
    },
  });
  const model = { providerID: "p", id: "m" };
  const peak = summarize([{
    id: "peak", type: "assistant", model, time: { created: WEDNESDAY_1030 }, tokens: { input: 1_000_000 },
  }], new Map(), config);
  // Wednesday 10:30 is in the provider window: 10 × 0.9 × 0.5 × 0.8 = 3.6.
  assert.ok(Math.abs(peak.costs.custom.cost - 3.6) < 1e-9);
  const weekend = summarize([{
    id: "weekend", type: "assistant", model, time: { created: SATURDAY_1030 }, tokens: { input: 1_000_000 },
  }], new Map(), config);
  // Saturday leaves the provider window but enters the model window: 10 × 0.9 × 0.8 × 0.25 = 1.8.
  assert.ok(Math.abs(weekend.costs.custom.cost - 1.8) < 1e-9);
});

test("multipliers above 1 apply a markup and provider fallback covers unmatched providers", () => {
  const config = parseCustomPricing({
    providers: { "*": { discount: 1.25 } },
    models: { "*": { prices: { input: 8 }, discount: 2 } },
  });
  const summary = summarize([{
    id: "m", type: "assistant", model: { providerID: "other", id: "m" }, tokens: { input: 1_000_000 },
  }], new Map(), config);
  // 8 × 1.25 × 2 = 20, so a markup is allowed to exceed the configured rate.
  assert.equal(summary.costs.custom.cost, 20);
});

test("a zero multiplier makes the call free without hiding the custom lens", () => {
  const config = parseCustomPricing({ models: { "p/m": { prices: { input: 5 }, discount: 0 } } });
  const summary = summarize([{
    id: "free", type: "assistant", model: { providerID: "p", id: "m" }, tokens: { input: 1_000_000 },
  }], new Map(), config);
  assert.equal(summary.costs.custom.cost, 0);
  assert.equal(summary.costs.custom.status, "complete");
  assert.match(formatLensCosts(summary.costs), /\$0\.00$/);
});

test("provider discounts only apply where a model rule already prices the call", () => {
  const config = parseCustomPricing({ providers: { p: { discount: 0.5 } } });
  const summary = summarize([{
    id: "unpriced", type: "assistant", model: { providerID: "p", id: "m" }, tokens: { input: 1_000_000 },
  }], new Map(), config);
  // No model schedule means no base price, so there is nothing to discount.
  assert.equal(summary.costs.custom.status, "unavailable");
});

test("provider wildcard fills only the fields an exact provider omits", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    providers: {
      "*": { discount: 0.8, discountWindows: [{ windows: [{ start: "00:00", end: "06:00" }], discount: 0.5 }] },
      acme: { discount: 1.2 },
    },
    models: { "*": { prices: { input: 10 } } },
  });
  const peak = summarize([{
    id: "peak", type: "assistant", model: { providerID: "acme", id: "m" },
    time: { created: WEDNESDAY_1030 }, tokens: { input: 1_000_000 },
  }], new Map(), config);
  // 10:30 Shanghai is outside the inherited 00:00–06:00 window: only 1.2 applies.
  assert.ok(Math.abs(peak.costs.custom.cost - 12) < 1e-9);
  const offpeak = summarize([{
    id: "offpeak", type: "assistant", model: { providerID: "acme", id: "m" },
    // 03:00 Shanghai, inside the inherited window, so the wildcard rate joins in.
    time: { created: Date.UTC(2026, 11, 8, 19, 0) }, tokens: { input: 1_000_000 },
  }], new Map(), config);
  // acme overrides the always-on rate but inherits the wildcard time window: 10 × 1.2 × 0.5 = 6.
  assert.ok(Math.abs(offpeak.costs.custom.cost - 6) < 1e-9);
});

test("malformed discounts are dropped while valid sibling levels survive", () => {
  const parsed = parseCustomPricing({
    providers: { p: { discount: -1 }, q: { discount: 0.7 }, r: {} },
    models: {
      "p/m": { prices: { input: 1 }, discount: "0.5" },
      "q/m": { prices: { input: 1 }, discountWindows: [{ discount: 0.9 }, { discount: "x" }, { discount: Number.NaN }] },
    },
  });
  assert.equal(parsed.providers.p, undefined);
  assert.equal(parsed.providers.r, undefined);
  assert.equal(parsed.providers.q?.discount, 0.7);
  assert.equal(parsed.models["p/m"]?.discount, undefined);
  assert.deepEqual(parsed.models["q/m"]?.discountWindows?.map(entry => entry.discount), [0.9]);
});

test("discounts survive the file-and-options merge and appear in applied rates", () => {
  const config = mergeCustomPricing(
    { providers: { p: { discount: 0.9 } }, models: { "p/m": { prices: { input: 10 }, template: "￥0.00" } } },
    { providers: { p: { discount: 0.5 } }, models: { "p/m": { prices: { input: 10 }, discount: 0.8 } } },
  );
  assert.equal(config.providers.p?.discount, 0.5);
  assert.equal(config.models["p/m"]?.discount, 0.8);
  // The file template still applies when options omit it.
  assert.equal(config.models["p/m"]?.template, "￥0.00");
  const row = summarizeModels([{
    id: "a", type: "assistant", model: { providerID: "p", id: "m" }, tokens: { input: 1_000_000 },
  }], new Map(), config)[0]!;
  assert.equal(row.costs.custom.cost, 4);
  const applied = row.appliedRates.find(rate => rate.lens === "custom")!;
  assert.ok(Math.abs((applied.discount ?? 0) - 0.4) < 1e-9);
  // The applied rate row reports the discounted per-token rate, not the base one.
  assert.equal(applied.rates.input, 4);
});

test("applied custom rates group by the combined multiplier", () => {
  const config = parseCustomPricing({ models: { "p/m": { prices: { input: 10 }, discount: 0.5 } } });
  const row = summarizeModels([
    { id: "a", type: "assistant", model: { providerID: "p", id: "m" }, tokens: { input: 1_000_000 } },
    { id: "b", type: "assistant", model: { providerID: "p", id: "m" }, tokens: { input: 2_000_000 } },
  ], new Map(), config)[0]!;
  const custom = row.appliedRates.filter(rate => rate.lens === "custom");
  assert.equal(custom.length, 1);
  assert.equal(custom[0]?.calls, 2);
  assert.equal(custom[0]?.rates.input, 5);
  // The discount is a display detail, not a second lens or a separate total.
  assert.equal(row.costs.custom.cost, 15);
});

test("discount labels distinguish reductions, markups and the neutral factor", () => {
  assert.equal(formatDiscount(undefined), undefined);
  assert.equal(formatDiscount(1), undefined);
  assert.equal(formatDiscount(0.72), "0.72× (28% off)");
  assert.equal(formatDiscount(1.25), "1.25× (25% markup)");
  assert.equal(formatDiscount(0), "0× (100% off)");
});

test("per-category discounts parse beside scalar factors and drop invalid fields", () => {
  const parsed = parseCustomPricing({
    providers: {
      p: { discount: { input: 0.5, output: 1, cacheRead: 2, cacheWrite: -1, unknown: 3 } },
      q: { discount: { input: "0.5" } },
      r: { discount: 0.7 },
    },
    models: {
      "p/m": { prices: { input: 1 }, discount: { input: 0.5, output: "bad", cacheRead: 2 } },
      "p/w": { prices: { input: 1 }, discountWindows: [{ discount: { output: 0.25 } }] },
    },
  });
  assert.deepEqual(parsed.providers.p?.discount, { input: 0.5, output: 1, cacheRead: 2 });
  assert.equal(parsed.providers.q, undefined);
  assert.equal(parsed.providers.r?.discount, 0.7);
  assert.deepEqual(parsed.models["p/m"]?.discount, { input: 0.5, cacheRead: 2 });
  assert.deepEqual(parsed.models["p/w"]?.discountWindows?.[0]?.discount, { output: 0.25 });
});

test("per-category discounts scale only their token category and reasoning follows output", () => {
  const config = parseCustomPricing({ models: {
    "p/m": {
      prices: { input: 10, output: 20, cacheRead: 1, cacheWrite: 2 },
      discount: { input: 0.5, output: 2, cacheRead: 1, cacheWrite: 0 },
    },
  } });
  const model = { providerID: "p", id: "m" };
  const quote = customQuote(config, model, WEDNESDAY_1030)!;
  assert.equal(quote.prices[0]?.input, 5);
  assert.equal(quote.prices[0]?.output, 40);
  assert.equal(quote.prices[0]?.cache?.read, 1);
  assert.equal(quote.prices[0]?.cache?.write, 0);
  assert.deepEqual(quote.factors, { input: 0.5, output: 2, cacheRead: 1, cacheWrite: 0 });
  assert.equal(quote.multiplier, undefined);
  const summary = summarize([{
    id: "a", type: "assistant", model,
    tokens: { input: 1_000_000, output: 1_000_000, reasoning: 1_000_000, cache: { read: 1_000_000, write: 1_000_000 } },
  }], new Map(), config);
  // 5 input + 40 output + 40 reasoning + 1 cache read + 0 cache write.
  assert.ok(Math.abs(summary.costs.custom.cost - 86) < 1e-9);
  // The original total uses the unmodified schedule rates for the same call.
  assert.ok(Math.abs(summary.costs.customOriginal! - 53) < 1e-9);
});

test("four discount levels multiply independently per token category", () => {
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    providers: {
      p: {
        discount: { input: 0.5, cacheRead: 2 },
        discountWindows: [{ windows: [{ start: "09:00", end: "12:00" }], discount: { output: 0.25 } }],
      },
    },
    models: {
      "p/m": {
        prices: { input: 10, output: 20, cacheRead: 4, cacheWrite: 8 },
        discount: { input: 0.8, output: 2 },
        discountWindows: [{ windows: [{ start: "09:00", end: "12:00" }], discount: { cacheRead: 0.5, cacheWrite: 0.25 } }],
      },
    },
  });
  const model = { providerID: "p", id: "m" };
  const quote = customQuote(config, model, WEDNESDAY_1030)!;
  assert.deepEqual(quote.factors, { input: 0.4, output: 0.5, cacheRead: 1, cacheWrite: 0.25 });
  assert.equal(quote.prices[0]?.input, 4);
  assert.equal(quote.prices[0]?.output, 10);
  assert.equal(quote.prices[0]?.cache?.read, 4);
  assert.equal(quote.prices[0]?.cache?.write, 2);
  const summary = summarize([{
    id: "a", type: "assistant", model, time: { created: WEDNESDAY_1030 },
    tokens: { input: 1_000_000, output: 1_000_000, cache: { read: 1_000_000, write: 1_000_000 } },
  }], new Map(), config);
  assert.ok(Math.abs(summary.costs.custom.cost - 20) < 1e-9);
});

test("applied rates keep per-category factors distinct from a uniform discount", () => {
  const config = parseCustomPricing({ models: {
    "p/m": { prices: { input: 10, output: 20 }, discount: { input: 0.5, output: 2 } },
  } });
  const row = summarizeModels([{
    id: "a", type: "assistant", model: { providerID: "p", id: "m" },
    tokens: { input: 1_000_000, output: 1_000_000 },
  }], new Map(), config)[0]!;
  const applied = row.appliedRates.find(rate => rate.lens === "custom")!;
  assert.equal(applied.discount, undefined);
  assert.deepEqual(applied.discountFactors, { input: 0.5, output: 2, cacheRead: 1, cacheWrite: 1 });
  assert.equal(applied.rates.input, 5);
  assert.equal(applied.rates.output, 40);
  assert.equal(formatDiscountFactors(applied.discountFactors), "input 0.5× (50% off), output 2× (100% markup)");
  assert.equal(formatDiscountFactors({ input: 1, output: 1, cacheRead: 1, cacheWrite: 1 }), undefined);
});

