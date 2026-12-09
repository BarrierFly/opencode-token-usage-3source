import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync, utimesSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// The module resolves the config directory once at import, so point XDG_CONFIG_HOME
// at a temporary directory before importing it.
const home = mkdtempSync(join(tmpdir(), "token-usage-pricing-"));
process.env.XDG_CONFIG_HOME = home;
const configDir = join(home, "opencode");
const { mkdirSync: mk } = await import("node:fs");
mk(configDir, { recursive: true });
const { CUSTOM_PRICING_PATH, loadCustomPricing } = await import("../src/services/pricing-config.js");

test.after(() => rmSync(home, { recursive: true, force: true }));

test("custom pricing config is absent until a file exists", () => {
  assert.equal(CUSTOM_PRICING_PATH, join(configDir, "opencode-token-usage.json"));
  assert.equal(loadCustomPricing(), undefined);
  assert.equal(loadCustomPricing({ customPricing: { models: {} } }), undefined);
});

test("reads JSONC from the config file and honors comments and trailing commas", () => {
  writeFileSync(CUSTOM_PRICING_PATH, `{
    // Custom model rates
    "timezone": "Asia/Shanghai",
    "models": {
      "p/m": { "prices": { "input": 1, "output": 2 }, "template": "￥0.00" },
      /* fallback */
      "*": { "prices": { "input": 9 } },
    },
  }`);
  const config = loadCustomPricing();
  assert.equal(config?.timezone, "Asia/Shanghai");
  assert.deepEqual(config?.models["p/m"]?.schedules[0]?.prices, { input: 1, output: 2 });
  assert.deepEqual(config?.models["*"]?.schedules[0]?.prices, { input: 9 });
});

test("plugin options override the file's matching model rules", () => {
  const config = loadCustomPricing({ customPricing: { models: { "p/m": { prices: { input: 5 } } } } });
  assert.deepEqual(config?.models["p/m"]?.schedules[0]?.prices, { input: 5 });
  // The file template is preserved when options only replace prices.
  assert.equal(config?.models["p/m"]?.template, "￥0.00");
});

test("a malformed file is treated as absent while options still apply", () => {
  writeFileSync(CUSTOM_PRICING_PATH, "{ not valid json ");
  assert.equal(loadCustomPricing(), undefined);
  assert.deepEqual(loadCustomPricing({ customPricing: { models: { "*": { prices: { input: 3 } } } } })?.models["*"]?.schedules[0]?.prices,
    { input: 3 });
});

test("a provider-only discount configuration still loads", () => {
  writeFileSync(CUSTOM_PRICING_PATH, JSON.stringify({
    providers: { acme: { discount: 0.8, discountWindows: [{ windows: [{ start: "00:00", end: "06:00" }], discount: 0.5 }] } },
  }));
  const config = loadCustomPricing();
  assert.equal(config?.providers.acme?.discount, 0.8);
  assert.equal(config?.providers.acme?.discountWindows?.[0]?.discount, 0.5);
  // With no model rule there is still no base price, so the lens stays missing.
  assert.deepEqual(config?.models, {});
});

test("provider rules merge per key while other providers survive", () => {
  writeFileSync(CUSTOM_PRICING_PATH, JSON.stringify({ providers: { acme: { discount: 0.9 }, beta: { discount: 0.7 } } }));
  const merged = loadCustomPricing({ customPricing: { providers: { acme: { discount: 1.2 } } } });
  assert.equal(merged?.providers.acme?.discount, 1.2);
  assert.equal(merged?.providers.beta?.discount, 0.7);
});

test("editing the file is picked up without a restart", () => {
  writeFileSync(CUSTOM_PRICING_PATH, JSON.stringify({ models: { "*": { prices: { input: 1 } } } }));
  assert.deepEqual(loadCustomPricing()?.models["*"]?.schedules[0]?.prices, { input: 1 });
  writeFileSync(CUSTOM_PRICING_PATH, JSON.stringify({ models: { "*": { prices: { input: 7 } } } }));
  // mtime granularity can be coarse on some filesystems; bump it forward explicitly.
  const next = new Date(Date.now() + 2_000);
  utimesSync(CUSTOM_PRICING_PATH, next, next);
  assert.deepEqual(loadCustomPricing()?.models["*"]?.schedules[0]?.prices, { input: 7 });
});
