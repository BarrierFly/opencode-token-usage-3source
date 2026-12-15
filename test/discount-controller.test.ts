import assert from "node:assert/strict";
import { test } from "node:test";
import { UsageController } from "../src/services/controller.js";
import type { UsageState } from "../src/services/controller.js";
import { parseCustomPricing } from "../src/core/pricing/custom.js";
import { Events, FakeSource, message, session } from "./helpers.js";

// 2026-12-09 02:30 UTC is 10:30 in Asia/Shanghai.
const WEDNESDAY_1030 = Date.UTC(2026, 11, 9, 2, 30);
// 22:00 Shanghai the same day, when a 22:00–06:00 window opens.
const WEDNESDAY_2200 = Date.UTC(2026, 11, 9, 14, 0);

/** The mocked clock never advances real timers, so drain microtasks instead. */
const flush = async () => {
  for (let index = 0; index < 20; index++) await new Promise(resolve => setImmediate(resolve));
};

test("the sidebar discount row follows the wall clock without history reads", async t => {
  const source = new FakeSource(), events = new Events();
  source.sessions.set("root", { ...session("root"), model: { providerID: "p", id: "m" } });
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": { prices: { input: 10 }, discountWindows: [{ windows: [{ start: "22:00", end: "06:00" }], discount: 0.5 }] } },
  });
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 3_000, 2,
    undefined, false, undefined, () => config);
  t.after(() => controller.dispose());
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: WEDNESDAY_1030 });
  controller.select("root");
  t.mock.timers.tick(2);
  await flush();
  assert.equal(state.status, "ready");
  // Daytime is outside the window: the row still appears because it announces
  // the next period, and the factor is neutral.
  assert.equal(state.discount?.multiplier, 1);
  assert.deepEqual(state.discount?.active, []);
  assert.equal(state.discount?.nextAt, WEDNESDAY_2200);

  const reads = source.reads;
  // The controller schedules a re-resolve at the boundary rather than polling.
  t.mock.timers.tick(WEDNESDAY_2200 - WEDNESDAY_1030 + 50);
  await flush();
  assert.equal(source.reads, reads, "the clock update reads no history");
  assert.equal(state.discount?.multiplier, 0.5);
  assert.deepEqual(state.discount?.active, [{ start: "22:00", end: "06:00" }]);
  assert.equal(state.status, "ready");
});

test("a neutral discount row is omitted and a later boundary still updates it", async t => {
  const source = new FakeSource(), events = new Events();
  source.sessions.set("root", { ...session("root"), model: { providerID: "p", id: "m" } });
  // Markup at night, full price by day: the row must appear and disappear.
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": { prices: { input: 10 }, discountWindows: [{ windows: [{ start: "22:00", end: "06:00" }], discount: 1.25 }] } },
  });
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 3_000, 2,
    undefined, false, undefined, () => config);
  t.after(() => controller.dispose());
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: WEDNESDAY_1030 });
  controller.select("root");
  t.mock.timers.tick(2);
  await flush();
  // Outside the window the factor is 1; the upcoming markup keeps the row.
  assert.equal(state.discount?.multiplier, 1);
  t.mock.timers.tick(WEDNESDAY_2200 - WEDNESDAY_1030 + 50);
  await flush();
  assert.equal(state.discount?.multiplier, 1.25);
});

test("a model without a custom rule has no discount row", async t => {
  const source = new FakeSource(), events = new Events();
  source.sessions.set("root", { ...session("root"), model: { providerID: "p", id: "unpriced" } });
  const config = parseCustomPricing({ models: { "p/other": { prices: { input: 1 }, discount: 0.5 } } });
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 3_000, 2,
    undefined, false, undefined, () => config);
  t.after(() => controller.dispose());
  controller.select("root");
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(state.status, "ready");
  assert.equal(state.discount, undefined);
});

test("a per-category discount without a uniform multiplier still shows and refreshes", async t => {
  const source = new FakeSource(), events = new Events();
  source.sessions.set("root", { ...session("root"), model: { providerID: "p", id: "m" } });
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": {
      prices: { input: 10, output: 20 },
      discount: { input: 0.5 },
      discountWindows: [{ windows: [{ start: "22:00", end: "06:00" }], discount: { output: 2 } }],
    } },
  });
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 3_000, 2,
    undefined, false, undefined, () => config);
  t.after(() => controller.dispose());
  t.mock.timers.enable({ apis: ["setTimeout", "Date"], now: WEDNESDAY_1030 });
  controller.select("root");
  t.mock.timers.tick(2);
  await flush();
  assert.equal(state.status, "ready");
  assert.equal(state.discount?.multiplier, undefined);
  assert.deepEqual(state.discount?.factors, { input: 0.5, output: 1, cacheRead: 1, cacheWrite: 1 });
  assert.equal(state.discount?.nextAt, WEDNESDAY_2200);
  assert.deepEqual(state.discount?.nextFactors, { input: 0.5, output: 2, cacheRead: 1, cacheWrite: 1 });
  t.mock.timers.tick(WEDNESDAY_2200 - WEDNESDAY_1030 + 50);
  await flush();
  assert.deepEqual(state.discount?.factors, { input: 0.5, output: 2, cacheRead: 1, cacheWrite: 1 });
});

test("a discount that only changes at an unrelated model event cannot leak across sessions", async t => {
  const source = new FakeSource(), events = new Events();
  source.sessions.set("root", { ...session("root"), model: { providerID: "p", id: "m" } });
  source.sessions.set("other", { ...session("other"), model: { providerID: "p", id: "plain" } });
  source.history.set("other", [message("other-a", 7)]);
  const config = parseCustomPricing({
    timezone: "Asia/Shanghai",
    models: { "p/m": { prices: { input: 10 }, discount: 0.5 } },
  });
  let state: UsageState = { status: "loading" };
  const controller = new UsageController(source, events.subscribe, value => { state = value; }, 2, 3_000, 2,
    undefined, false, undefined, () => config);
  t.after(() => controller.dispose());
  controller.select("root");
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(state.discount?.multiplier, 0.5);
  controller.select("other");
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.equal(state.summary?.total, 7);
  // The new model has no custom rule, so the previous session's row is dropped.
  assert.equal(state.discount, undefined);
});
