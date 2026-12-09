import assert from "node:assert/strict";
import { test } from "node:test";
import {
  customQuote, customTemplate, DEFAULT_CUSTOM_TEMPLATE, formatCustomAmount, localTime,
  mergeCustomPricing, parseCustomPricing, parseTemplate, renderTemplate,
} from "../src/core/pricing/custom.js";
import { summarize, summarizeModels } from "../src/core/usage.js";
import { formatLensCosts } from "../src/ui/presentation.js";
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
