import type { ModelRef, Price } from "../types.js";

/**
 * User-configured custom prices. Every rate is per 1M tokens in whatever unit
 * `template` renders; no currency conversion is performed. A rule may define
 * several schedules so a model can bill differently at different times.
 */
export interface CustomRates {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheWrite?: number;
}

/** A time window in the configured timezone. Omitted fields default to 00:00–24:00 / every day. */
export interface CustomWindow {
  start?: string;
  end?: string;
  /** ISO weekdays, 1 = Monday … 7 = Sunday. Omitted or empty means every day. */
  days?: readonly number[];
}

export interface CustomSchedule {
  /** Windows this schedule covers. A schedule without windows is the catch-all fallback. */
  windows?: readonly CustomWindow[];
  prices: CustomRates;
  template?: string;
}

export interface CustomModelRule {
  template?: string;
  schedules: readonly CustomSchedule[];
}

export interface CustomPricing {
  /** IANA timezone used to match schedules. Omitted means the system timezone. */
  timezone?: string;
  /** Default display template for the custom lens. */
  template?: string;
  models: Readonly<Record<string, CustomModelRule>>;
}

export const DEFAULT_CUSTOM_TEMPLATE = "$0.00";

const finiteNonNegative = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : undefined;

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

function parsePrices(value: unknown): CustomRates | undefined {
  const source = record(value);
  if (!source) return undefined;
  const prices: CustomRates = {};
  const input = finiteNonNegative(source.input);
  const output = finiteNonNegative(source.output);
  const cacheRead = finiteNonNegative(source.cacheRead);
  const cacheWrite = finiteNonNegative(source.cacheWrite);
  if (input !== undefined) prices.input = input;
  if (output !== undefined) prices.output = output;
  if (cacheRead !== undefined) prices.cacheRead = cacheRead;
  if (cacheWrite !== undefined) prices.cacheWrite = cacheWrite;
  return Object.keys(prices).length ? prices : undefined;
}

const CLOCK = /^(\d{1,2}):(\d{2})$/;

function parseClock(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = CLOCK.exec(value.trim());
  if (!match) return undefined;
  const hour = Number(match[1]), minute = Number(match[2]);
  return hour <= 24 && minute <= 59 ? value.trim() : undefined;
}

function parseDays(value: unknown): number[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const days = [...new Set(value.filter((day): day is number =>
    typeof day === "number" && Number.isInteger(day) && day >= 1 && day <= 7))].sort((a, b) => a - b);
  return days.length ? days : undefined;
}

function parseWindow(value: unknown): CustomWindow | undefined {
  const source = record(value);
  if (!source) return undefined;
  const window: CustomWindow = {};
  const start = parseClock(source.start), end = parseClock(source.end), days = parseDays(source.days);
  if (start !== undefined) window.start = start;
  if (end !== undefined) window.end = end;
  if (days !== undefined) window.days = days;
  return Object.keys(window).length ? window : undefined;
}

function parseSchedule(value: unknown): CustomSchedule | undefined {
  const source = record(value);
  if (!source) return undefined;
  const prices = parsePrices(source.prices ?? source.rates);
  if (!prices) return undefined;
  const windows = Array.isArray(source.windows)
    ? source.windows.map(parseWindow).filter((window): window is CustomWindow => window !== undefined)
    : [parseWindow(source)].filter((window): window is CustomWindow => window !== undefined);
  const template = typeof source.template === "string" ? source.template : undefined;
  return {
    ...(windows.length ? { windows } : {}),
    prices,
    ...(template === undefined ? {} : { template }),
  };
}

function parseRule(value: unknown): CustomModelRule | undefined {
  const source = record(value);
  if (!source) return undefined;
  const schedules = Array.isArray(source.schedules)
    ? source.schedules.map(parseSchedule).filter((schedule): schedule is CustomSchedule => schedule !== undefined)
    : [];
  if (!schedules.length && record(source.prices ?? source.rates)) {
    const single = parseSchedule({ prices: source.prices ?? source.rates });
    if (single) schedules.push(single);
  }
  const template = typeof source.template === "string" ? source.template : undefined;
  return schedules.length ? { ...(template === undefined ? {} : { template }), schedules } : undefined;
}

/** Parse unknown JSON into a validated configuration. Invalid entries are dropped, not guessed. */
export function parseCustomPricing(value: unknown): CustomPricing {
  const source = record(value) ?? {};
  const models: Record<string, CustomModelRule> = {};
  for (const [key, raw] of Object.entries(record(source.models) ?? {})) {
    const rule = parseRule(raw);
    if (rule) models[key.toLowerCase()] = rule;
  }
  const template = typeof source.template === "string" ? source.template : undefined;
  const timezone = typeof source.timezone === "string" && source.timezone.trim() ? source.timezone.trim() : undefined;
  return { ...(template === undefined ? {} : { template }), ...(timezone === undefined ? {} : { timezone }), models };
}

/**
 * Merge the file and plugin-options sources. Model rules merge per key, with
 * option values taking precedence, so a project can extend a global file.
 */
export function mergeCustomPricing(file: unknown, options: unknown): CustomPricing {
  const base = parseCustomPricing(file);
  const override = parseCustomPricing(options);
  const models: Record<string, CustomModelRule> = { ...base.models };
  for (const [key, rule] of Object.entries(override.models)) {
    models[key] = rule.template === undefined && base.models[key]?.template !== undefined
      ? { template: base.models[key]!.template, schedules: rule.schedules }
      : rule;
  }
  return {
    ...(override.timezone ?? base.timezone) === undefined ? {} : { timezone: (override.timezone ?? base.timezone)! },
    ...(override.template ?? base.template) === undefined ? {} : { template: (override.template ?? base.template)! },
    models,
  };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string | undefined): Intl.DateTimeFormat | undefined {
  if (!timezone) return undefined;
  const cached = formatters.get(timezone);
  if (cached) return cached;
  try {
    const created = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, hour12: false,
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
    formatters.set(timezone, created);
    return created;
  } catch {
    // An unknown zone must not hide the configured prices; fall back to local time.
    return undefined;
  }
}

interface LocalTime { minute: number; weekday: number }

/** Minute-of-day and ISO weekday at `timestamp`, in the configured or system timezone. */
export function localTime(timestamp: number, timezone?: string): LocalTime {
  const date = new Date(timestamp);
  const format = formatter(timezone);
  if (!format) return { minute: date.getHours() * 60 + date.getMinutes(), weekday: ((date.getDay() + 6) % 7) + 1 };
  const parts = Object.fromEntries(format.formatToParts(date).map(part => [part.type, part.value]));
  let hour = Number(parts.hour);
  const minute = Number(parts.minute);
  if (hour === 24) hour = 0;
  const weekday = ((new Date(Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day))).getUTCDay() + 6) % 7) + 1;
  return { minute: hour * 60 + minute, weekday };
}

const WEEKDAY_MINUTES = 24 * 60;

function clockMinutes(value: string): number {
  const [hour, minute] = value.split(":").map(Number);
  return hour! * 60 + minute!;
}

function windowMatch(value: CustomWindow, time: LocalTime): boolean {
  const start = value.start === undefined ? 0 : clockMinutes(value.start);
  const end = value.end === undefined ? WEEKDAY_MINUTES : clockMinutes(value.end);
  const days = value.days?.length ? value.days : undefined;
  if (start <= end) {
    // Same-day window: the current day must be open.
    if (days && !days.includes(time.weekday)) return false;
    return time.minute >= start && time.minute < end;
  }
  // Cross-midnight window: the evening part belongs to today, the morning part
  // to the previous day; the `days` list always refers to the open day.
  const previous = ((time.weekday - 2 + 7) % 7) + 1;
  if (time.minute >= start) return days ? days.includes(time.weekday) : true;
  if (time.minute < end) return days ? days.includes(previous) : true;
  return false;
}

function matchSchedule(rule: CustomModelRule, timestamp: number, timezone?: string): CustomSchedule | undefined {
  const time = localTime(timestamp, timezone);
  let fallback: CustomSchedule | undefined;
  for (const schedule of rule.schedules) {
    if (!schedule.windows?.length) { fallback ??= schedule; continue; }
    if (schedule.windows.some(window => windowMatch(window, time))) return schedule;
  }
  return fallback;
}

/** Resolved custom rule for one message: absolute per-1M prices plus the display template. */
export interface CustomQuote {
  prices: readonly Price[];
  template: string;
}

/**
 * Lookup order is exact `provider/model#variant`, `provider/model`, bare model
 * ID, then `*`. `billingMode` variants inherit the same custom rule.
 */
function customRule(config: CustomPricing | undefined, model: ModelRef): CustomModelRule | undefined {
  if (!config || !Object.keys(config.models).length) return undefined;
  const provider = model.providerID.toLowerCase(), id = model.id.toLowerCase();
  return config.models[`${provider}/${model.variant ? `${id}#${model.variant.toLowerCase()}` : id}`]
    ?? config.models[`${provider}/${id}`] ?? config.models[id] ?? config.models["*"];
}

/** The display template a model's custom lens uses when no schedule is active. */
export function customTemplate(config: CustomPricing | undefined, model: ModelRef): string {
  return customRule(config, model)?.template ?? config?.template ?? DEFAULT_CUSTOM_TEMPLATE;
}

/** Resolve the custom rule for a model at the message's creation time. */
export function customQuote(config: CustomPricing | undefined, model: ModelRef, createdAt?: number): CustomQuote | undefined {
  const rule = customRule(config, model);
  if (!config || !rule) return undefined;
  const schedule = matchSchedule(rule, createdAt ?? Date.now(), config.timezone);
  if (!schedule) return undefined;
  const rates = schedule.prices;
  const price: Price = {
    ...(rates.input === undefined ? {} : { input: rates.input }),
    ...(rates.output === undefined ? {} : { output: rates.output }),
    ...(rates.cacheRead === undefined && rates.cacheWrite === undefined ? {}
      : { cache: { ...(rates.cacheRead === undefined ? {} : { read: rates.cacheRead }),
        ...(rates.cacheWrite === undefined ? {} : { write: rates.cacheWrite }) } }),
  };
  return { prices: [price], template: schedule.template ?? rule.template ?? config.template ?? DEFAULT_CUSTOM_TEMPLATE };
}

export interface ParsedTemplate {
  prefix: string;
  suffix: string;
  /** Decimal places read from the template's sample number, 0–6. */
  decimals: number;
}

/**
 * Templates place the number where their sample number appears: `$0.00` →
 * `$` + number, `0.00 credits` → number + ` credits`. `{amount}` is an
 * explicit placeholder; an empty template renders the number alone.
 */
export function parseTemplate(template: string | undefined): ParsedTemplate {
  const value = template ?? DEFAULT_CUSTOM_TEMPLATE;
  const placeholder = value.indexOf("{amount}");
  if (placeholder >= 0) {
    return { prefix: value.slice(0, placeholder), suffix: value.slice(placeholder + "{amount}".length), decimals: 2 };
  }
  const sample = /\d+(?:[.,]\d+)?/.exec(value);
  if (!sample) return { prefix: value, suffix: "", decimals: 2 };
  const decimals = Math.min(6, sample[0].includes(".") ? sample[0].split(".")[1]!.length : 0);
  return { prefix: value.slice(0, sample.index), suffix: value.slice(sample.index + sample[0].length), decimals };
}

/** Render an amount (or the missing marker) with the template's decoration. */
export function renderTemplate(parsed: ParsedTemplate, amount: string): string {
  return `${parsed.prefix}${amount}${parsed.suffix}`;
}

/**
 * Format a cost with the template's unit and decimal places. A positive amount
 * smaller than half the smallest displayed unit shows `<` plus that unit
 * instead of rounding to a misleading zero. A missing cost renders the `-`
 * marker inside the template's decoration (`$-`, `￥-`, `- credits`).
 */
export function formatCustomAmount(template: string | undefined, cost: number | undefined): string {
  const parsed = parseTemplate(template);
  if (cost === undefined || !Number.isFinite(cost)) return renderTemplate(parsed, "-");
  const step = 10 ** -parsed.decimals;
  if (cost > 0 && cost < step / 2) return `<${renderTemplate(parsed, step.toFixed(parsed.decimals))}`;
  return renderTemplate(parsed, cost.toFixed(parsed.decimals));
}
