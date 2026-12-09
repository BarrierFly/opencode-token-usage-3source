import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { mergeCustomPricing } from "../core/pricing/custom.js";
import type { CustomPricing } from "../core/pricing/custom.js";

/** Strip JSONC comments and trailing commas while preserving string contents. */
function stripComments(source: string): string {
  let output = "";
  let inString = false, escaped = false;
  for (let index = 0; index < source.length; index++) {
    const char = source[index], next = source[index + 1];
    if (inString) {
      output += char;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; output += char; continue; }
    if (char === "/" && next === "/") { while (index < source.length && source[index] !== "\n") index++; continue; }
    if (char === "/" && next === "*") {
      index += 2;
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) index++;
      index++;
      continue;
    }
    if (char === "}" || char === "]") {
      let end = output.length;
      while (end > 0 && /\s/.test(output[end - 1]!)) end--;
      if (end > 0 && output[end - 1] === ",") output = output.slice(0, end - 1);
    }
    output += char;
  }
  return output;
}

const CONFIG_DIR = process.env.XDG_CONFIG_HOME?.trim() || join(homedir(), ".config");
/** Stable user-editable override that survives plugin updates. */
export const CUSTOM_PRICING_PATH = join(CONFIG_DIR, "opencode", "opencode-token-usage.json");

interface Cached { path?: string; mtime?: number | undefined; size?: number | undefined; value: unknown }

/**
 * Reads the custom pricing file once per content change. A malformed file is
 * treated as absent rather than failing the panel; plugin options still apply.
 */
function readFileConfig(cache: Cached): unknown {
  if (!existsSync(CUSTOM_PRICING_PATH)) {
    cache.path = CUSTOM_PRICING_PATH;
    cache.mtime = undefined;
    cache.size = undefined;
    cache.value = undefined;
    return undefined;
  }
  try {
    const stat = statSync(CUSTOM_PRICING_PATH);
    if (cache.path === CUSTOM_PRICING_PATH && cache.mtime === stat.mtimeMs && cache.size === stat.size) return cache.value;
    const value = JSON.parse(stripComments(readFileSync(CUSTOM_PRICING_PATH, "utf8")));
    cache.path = CUSTOM_PRICING_PATH;
    cache.mtime = stat.mtimeMs;
    cache.size = stat.size;
    cache.value = value;
    return value;
  } catch {
    return undefined;
  }
}

const cache: Cached = { value: undefined };

/**
 * The plugin accepts custom prices from a JSON/JSONC file and from the plugin
 * entry's `options.customPricing`. Option values win per model and provider.
 */
export function loadCustomPricing(options?: Readonly<Record<string, unknown>>): CustomPricing | undefined {
  const custom = mergeCustomPricing(readFileConfig(cache), options?.customPricing);
  if (!Object.keys(custom.models).length && !Object.keys(custom.providers).length && custom.template === undefined) return undefined;
  return custom;
}
