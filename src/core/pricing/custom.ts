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

/**
 * A multiplicative price factor for a time window. The factor scales every
 * configured rate: 1 keeps the price, below 1 is a discount (0.8 charges 80%,
 * 0 is free), and above 1 is a markup (1.2 charges 120%). At most one entry per
 * level applies, so overlapping windows should be merged into one entry with
 * several `windows`.
 */
export interface CustomDiscountWindow {
  /** Windows this factor covers. An entry without windows is the catch-all fallback. */
  windows?: readonly CustomWindow[];
  discount: number;
}

/** Provider-wide factors keyed by provider ID. `*` is the fallback entry. */
export interface CustomProviderRule {
  /** Always-on factor for every call of this provider. */
  discount?: number;
  /** Extra factors for matching time windows. */
  discountWindows?: readonly CustomDiscountWindow[];
}

export interface CustomModelRule {
  template?: string;
  /** Always-on factor for this model, on top of the provider level. */
  discount?: number;
  /** Extra factors for matching time windows. */
  discountWindows?: readonly CustomDiscountWindow[];
  schedules: readonly CustomSchedule[];
}

export interface CustomPricing {
  /** IANA timezone used to match schedules and discount windows. Omitted means the system timezone. */
  timezone?: string;
  /** Default display template for the custom lens. */
  template?: string;
  /** Provider-level discounts keyed by provider ID; `*` is the fallback. */
  providers: Readonly<Record<string, CustomProviderRule>>;
  models: Readonly<Record<string, CustomModelRule>>;
}

export const DEFAULT_CUSTOM_TEMPLATE = "$0.00";

const finiteNonNegative = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 ? (value === 0 ? 0 : value) : undefined;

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

/**
 * A level multiplier. 1 keeps the price, below 1 is a discount, above 1 is a
 * markup. Only finite non-negative numbers are accepted, so a call can never
 * become cheaper than free or negative.
 */
const parseMultiplier = (value: unknown): number | undefined => finiteNonNegative(value);

/** `discount` is the documented field; `multiplier`/`factor` are accepted aliases. */
const readMultiplier = (source: Record<string, unknown>): number | undefined =>
  parseMultiplier(source.discount ?? source.multiplier ?? source.factor);

const CLOCK = /^(\d{1,2}):(\d{2})$/;

/**
 * `HH:MM`, normalized to two-digit hours. `24:00` is the only valid hour-24
 * value; `24:30` would otherwise push a same-day window past the end of the
 * day and turn a cross-midnight rule into an all-day match.
 */
function parseClock(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const match = CLOCK.exec(value.trim());
  if (!match) return undefined;
  const hour = Number(match[1]), minute = Number(match[2]);
  if (minute > 59 || hour > 24 || (hour === 24 && minute !== 0)) return undefined;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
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
  const discount = readMultiplier(source);
  const discountWindows = parseDiscountWindows(source);
  return schedules.length ? {
    ...(template === undefined ? {} : { template }),
    ...(discount === undefined ? {} : { discount }),
    ...(discountWindows === undefined ? {} : { discountWindows }),
    schedules,
  } : undefined;
}

/** Shared by provider and model levels: `discount` plus an optional `discountWindows` list. */
function parseDiscountWindows(source: Record<string, unknown>): readonly CustomDiscountWindow[] | undefined {
  const raw = source.discountWindows ?? source.discounts;
  if (raw === undefined) return undefined;
  const entries = Array.isArray(raw) ? raw : [raw];
  const parsed = entries.map(parseDiscountWindow).filter((entry): entry is CustomDiscountWindow => entry !== undefined);
  return parsed.length ? parsed : undefined;
}

function parseDiscountWindow(value: unknown): CustomDiscountWindow | undefined {
  const source = record(value);
  if (!source) return undefined;
  const discount = readMultiplier(source);
  if (discount === undefined) return undefined;
  // As with schedules, a window list whose entries all fail to parse collapses
  // to the documented fallback form (an entry without windows). Misconfigured
  // fields are dropped individually rather than guessed.
  const windows = Array.isArray(source.windows)
    ? source.windows.map(parseWindow).filter((window): window is CustomWindow => window !== undefined)
    : [parseWindow(source)].filter((window): window is CustomWindow => window !== undefined);
  return { ...(windows.length ? { windows } : {}), discount };
}

function parseProviderRule(value: unknown): CustomProviderRule | undefined {
  const source = record(value);
  if (!source) return undefined;
  const discount = readMultiplier(source);
  const discountWindows = parseDiscountWindows(source);
  return discount === undefined && discountWindows === undefined
    ? undefined
    : { ...(discount === undefined ? {} : { discount }), ...(discountWindows === undefined ? {} : { discountWindows }) };
}

/** Parse unknown JSON into a validated configuration. Invalid entries are dropped, not guessed. */
export function parseCustomPricing(value: unknown): CustomPricing {
  const source = record(value) ?? {};
  const models: Record<string, CustomModelRule> = {};
  for (const [key, raw] of Object.entries(record(source.models) ?? {})) {
    const rule = parseRule(raw);
    if (rule) models[key.toLowerCase()] = rule;
  }
  const providers: Record<string, CustomProviderRule> = {};
  for (const [key, raw] of Object.entries(record(source.providers) ?? {})) {
    const rule = parseProviderRule(raw);
    if (rule) providers[key.toLowerCase()] = rule;
  }
  const template = typeof source.template === "string" ? source.template : undefined;
  const timezone = typeof source.timezone === "string" && source.timezone.trim() ? source.timezone.trim() : undefined;
  return {
    ...(template === undefined ? {} : { template }),
    ...(timezone === undefined ? {} : { timezone }),
    providers, models,
  };
}

/**
 * Merge the file and plugin-options sources. Model and provider rules merge per
 * key, with option values taking precedence, so a project can extend a global
 * file. A model rule keeps the file's template when options omit it.
 */
export function mergeCustomPricing(file: unknown, options: unknown): CustomPricing {
  const base = parseCustomPricing(file);
  const override = parseCustomPricing(options);
  const models: Record<string, CustomModelRule> = { ...base.models };
  for (const [key, rule] of Object.entries(override.models)) {
    models[key] = rule.template === undefined && base.models[key]?.template !== undefined
      ? { ...rule, template: base.models[key]!.template }
      : rule;
  }
  const providers: Record<string, CustomProviderRule> = { ...base.providers, ...override.providers };
  return {
    ...(override.timezone ?? base.timezone) === undefined ? {} : { timezone: (override.timezone ?? base.timezone)! },
    ...(override.template ?? base.template) === undefined ? {} : { template: (override.template ?? base.template)! },
    providers, models,
  };
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timezone: string | undefined): Intl.DateTimeFormat | undefined {
  if (!timezone) return undefined;
  const cached = formatters.get(timezone);
  if (cached) return cached;
  try {
    const created = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone, hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
    });
    formatters.set(timezone, created);
    return created;
  } catch {
    // An unknown zone must not hide the configured prices; fall back to local time.
    return undefined;
  }
}

interface CalendarDate { year: number; month: number; day: number }

/** Local wall-clock date, minute-of-day and ISO weekday at `timestamp`. */
export interface LocalTime extends CalendarDate { minute: number; weekday: number }

const weekdayOf = (date: CalendarDate) =>
  ((new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay() + 6) % 7) + 1;

const shiftDate = (date: CalendarDate, days: number): CalendarDate => {
  const shifted = new Date(Date.UTC(date.year, date.month - 1, date.day + days));
  return { year: shifted.getUTCFullYear(), month: shifted.getUTCMonth() + 1, day: shifted.getUTCDate() };
};

/** Minute-of-day and ISO weekday at `timestamp`, in the configured or system timezone. */
export function localTime(timestamp: number, timezone?: string): LocalTime {
  const instant = Number.isFinite(timestamp) ? timestamp : Date.now();
  const date = new Date(instant);
  // An out-of-range timestamp is not a usable clock reading; fall back to the
  // current time instead of letting Intl throw and hide configured prices.
  if (!Number.isFinite(date.getTime())) return localTime(Date.now(), timezone);
  const format = formatter(timezone);
  if (!format) {
    return {
      year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate(),
      minute: date.getHours() * 60 + date.getMinutes(), weekday: ((date.getDay() + 6) % 7) + 1,
    };
  }
  const parts = Object.fromEntries(format.formatToParts(date).map(part => [part.type, part.value]));
  const hour = Number(parts.hour) % 24;
  const minute = Number(parts.minute);
  const value: LocalTime = {
    year: Number(parts.year), month: Number(parts.month), day: Number(parts.day),
    minute: hour * 60 + minute, weekday: 1,
  };
  value.weekday = weekdayOf(value);
  return value;
}

/** Wall-clock offset of `timezone` at `timestamp`, in milliseconds; undefined for an unknown zone. */
function zoneOffset(timezone: string | undefined, timestamp: number): number | undefined {
  const format = formatter(timezone);
  if (!format) return undefined;
  const whole = Math.floor(timestamp / 60_000) * 60_000;
  const parts = Object.fromEntries(format.formatToParts(new Date(whole)).map(part => [part.type, part.value]));
  const hour = Number(parts.hour) % 24;
  return Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), hour, Number(parts.minute)) - whole;
}

/**
 * Epoch milliseconds for a local wall-clock time. Minute-of-day values at or
 * above 1440 roll into the following day. The offset is resolved twice so a
 * boundary on a daylight-saving transition still lands on the right instant.
 */
function localEpoch(timezone: string | undefined, date: CalendarDate, minuteOfDay: number): number {
  const shift = Math.floor(minuteOfDay / WEEKDAY_MINUTES);
  const minute = minuteOfDay - shift * WEEKDAY_MINUTES;
  const shifted = shiftDate(date, shift);
  const hour = Math.floor(minute / 60), rest = minute % 60;
  const utc = Date.UTC(shifted.year, shifted.month - 1, shifted.day, hour, rest);
  const offset = zoneOffset(timezone, utc);
  if (offset === undefined) return new Date(shifted.year, shifted.month - 1, shifted.day, hour, rest).getTime();
  const first = utc - offset;
  const refined = zoneOffset(timezone, first);
  return refined === undefined ? first : utc - refined;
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

function matchSchedule(rule: CustomModelRule, time: LocalTime): CustomSchedule | undefined {
  let fallback: CustomSchedule | undefined;
  for (const schedule of rule.schedules) {
    if (!schedule.windows?.length) { fallback ??= schedule; continue; }
    if (schedule.windows.some(window => windowMatch(window, time))) return schedule;
  }
  return fallback;
}

/** The first matching discount window wins; an entry without windows is the fallback. */
function matchDiscountEntry(
  entries: readonly CustomDiscountWindow[], time: LocalTime,
): CustomDiscountWindow | undefined {
  let fallback: CustomDiscountWindow | undefined;
  for (const entry of entries) {
    if (!entry.windows?.length) { fallback ??= entry; continue; }
    if (entry.windows.some(window => windowMatch(window, time))) return entry;
  }
  return fallback;
}

/** Resolved custom rule for one message: absolute per-1M prices plus the display template. */
export interface CustomQuote {
  prices: readonly Price[];
  /** The schedule's own rates before any factor is applied. */
  basePrices: readonly Price[];
  template: string;
  /** Product of every applied factor; 1 when no discount or markup matched. */
  multiplier: number;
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

/**
 * Provider-level factors are keyed by provider ID with `*` as the fallback.
 * The exact provider entry overrides the fields it sets, so `*` can act as a
 * default level and a provider can override only its own rate or windows.
 * A call without a matching model rule has no price to scale.
 */
function providerRule(config: CustomPricing | undefined, model: ModelRef): CustomProviderRule | undefined {
  if (!config || !Object.keys(config.providers).length) return undefined;
  const id = model.providerID.toLowerCase();
  const exact = config.providers[id], fallback = id === "*" ? undefined : config.providers["*"];
  if (!exact) return fallback;
  if (!fallback) return exact;
  return {
    ...(exact.discount ?? fallback.discount) === undefined ? {} : { discount: (exact.discount ?? fallback.discount)! },
    ...(exact.discountWindows ?? fallback.discountWindows) === undefined ? {}
      : { discountWindows: (exact.discountWindows ?? fallback.discountWindows)! },
  };
}

/**
 * Four independent levels multiply: the provider's always-on factor, a matching
 * provider time window, the model's always-on factor and a matching model time
 * window. Omitted levels are 1, so a factor below 1 stacks into a larger
 * discount, a factor above 1 stacks into a markup, and a zero at any level
 * makes the call free.
 */
function discountMultiplier(
  config: CustomPricing | undefined, model: ModelRef, time: LocalTime,
): number {
  // The same resolver feeds the status display, so the amount a call is charged
  // and the factor shown next to it can never diverge.
  return discountState(config, model, time).multiplier;
}

/** The display template a model's custom lens uses when no schedule is active. */
export function customTemplate(config: CustomPricing | undefined, model: ModelRef): string {
  return customRule(config, model)?.template ?? config?.template ?? DEFAULT_CUSTOM_TEMPLATE;
}

/** Resolve the custom rule for a model at the message's creation time. */
export function customQuote(config: CustomPricing | undefined, model: ModelRef, createdAt?: number): CustomQuote | undefined {
  const rule = customRule(config, model);
  if (!config || !rule) return undefined;
  const time = localTime(createdAt ?? Date.now(), config.timezone);
  const schedule = matchSchedule(rule, time);
  if (!schedule) return undefined;
  const multiplier = discountMultiplier(config, model, time);
  const scale = (rate: number | undefined, factor: number) => rate === undefined ? undefined : rate * factor;
  const rates = schedule.prices;
  const input = scale(rates.input, multiplier), output = scale(rates.output, multiplier);
  const cacheRead = scale(rates.cacheRead, multiplier), cacheWrite = scale(rates.cacheWrite, multiplier);
  const price: Price = {
    ...(input === undefined ? {} : { input }),
    ...(output === undefined ? {} : { output }),
    ...(cacheRead === undefined && cacheWrite === undefined ? {}
      : { cache: { ...(cacheRead === undefined ? {} : { read: cacheRead }),
        ...(cacheWrite === undefined ? {} : { write: cacheWrite }) } }),
  };
  return {
    prices: [price],
    // Base rates are the schedule's own numbers, which let a view show the
    // pre-discount price next to the discounted one without re-reading config.
    basePrices: [{
      ...(rates.input === undefined ? {} : { input: rates.input }),
      ...(rates.output === undefined ? {} : { output: rates.output }),
      ...(rates.cacheRead === undefined && rates.cacheWrite === undefined ? {}
        : { cache: { ...(rates.cacheRead === undefined ? {} : { read: rates.cacheRead }),
          ...(rates.cacheWrite === undefined ? {} : { write: rates.cacheWrite }) } }),
    }],
    template: schedule.template ?? rule.template ?? config.template ?? DEFAULT_CUSTOM_TEMPLATE,
    multiplier,
  };
}

export interface ParsedTemplate {
  prefix: string;
  suffix: string;
  /** Decimal places read from the template's sample number, 0–6. */
  decimals: number;
}

// ---------------------------------------------------------------------------
// Discount status
// ---------------------------------------------------------------------------

/** A configured discount window as matched at one instant, for display. */
export interface CustomDiscountWindowView {
  /** Normalized `HH:MM`, defaulting to the window's effective start. */
  start: string;
  /** Normalized `HH:MM`, defaulting to `24:00` when the window has no end. */
  end: string;
  days?: readonly number[];
}

/**
 * Discount state for one model at one instant. Only meaningful when the model
 * has a custom rule with a non-neutral factor or at least one configured
 * window; otherwise the caller gets `undefined` and hides the row.
 */
export interface CustomDiscountStatus {
  /** Instant this status was resolved at (epoch ms). */
  at: number;
  /** Product of the four levels at `now`; `1` when nothing applies. */
  multiplier: number;
  /** Time windows contributing to the current factor (empty for always-on factors). */
  active: readonly CustomDiscountWindowView[];
  /** Next instant (epoch ms) at which the combined factor changes. */
  nextAt?: number;
  nextMultiplier?: number;
  /** Windows contributing to the factor at `nextAt`; empty when the discount expires. */
  nextActive?: readonly CustomDiscountWindowView[];
  /** IANA timezone used for matching; the same zone should format these instants. */
  timezone?: string;
}

const MAX_BOUNDARY_DAYS = 9;

const windowView = (value: CustomWindow): CustomDiscountWindowView => ({
  start: value.start ?? "00:00",
  end: value.end ?? "24:00",
  ...(value.days?.length ? { days: value.days } : {}),
});

/**
 * One level's windowed contribution: the factor of the first matching entry,
 * or of the entry without windows when it is the fallback. A level with no
 * matching entry contributes 1. `windows` lists every configured window so
 * callers can enumerate future boundaries.
 */
function levelState(
  entries: readonly CustomDiscountWindow[] | undefined,
  time: LocalTime,
): { factor: number; active: CustomDiscountWindowView[]; windows: CustomWindow[] } {
  const windows: CustomWindow[] = [];
  for (const entry of entries ?? []) {
    if (entry.windows?.length) windows.push(...entry.windows);
  }
  const matched = matchDiscountEntry(entries ?? [], time);
  const factor = matched === undefined ? 1 : matched.discount;
  // The matched entry is either a windowed one (its open windows are the
  // current period) or the entry without windows (no period to show).
  const active = matched?.windows?.length
    ? matched.windows.filter(window => windowMatch(window, time)).map(windowView)
    : [];
  return { factor, active, windows };
}

/**
 * Combined factor of the four levels plus the windows open right now.
 */
function discountState(
  config: CustomPricing | undefined, model: ModelRef, time: LocalTime,
): { multiplier: number; active: CustomDiscountWindowView[]; windows: CustomWindow[] } {
  const provider = providerRule(config, model);
  const rule = customRule(config, model);
  const providerState = levelState(provider?.discountWindows, time);
  const modelState = levelState(rule?.discountWindows, time);
  // As in `discountMultiplier`, an always-on factor multiplies independently of
  // the window factor; a missing always-on level is 1.
  const multiplier = (provider?.discount ?? 1) * providerState.factor * (rule?.discount ?? 1) * modelState.factor;
  return {
    multiplier,
    active: [...providerState.active, ...modelState.active],
    windows: [...providerState.windows, ...modelState.windows],
  };
}

/** Every configured window boundary minute, with its owning windows resolved per day. */
function boundaryMinutes(windows: readonly CustomWindow[]): number[] {
  const minutes = new Set<number>();
  for (const window of windows) {
    minutes.add(window.start === undefined ? 0 : clockMinutes(window.start));
    minutes.add(window.end === undefined ? WEEKDAY_MINUTES : clockMinutes(window.end));
  }
  return [...minutes].sort((a, b) => a - b);
}

/**
 * Two resolved states render the same discount row. A neutral factor always
 * renders as `full` regardless of which (offsetting or no-op) windows are open,
 * so only a non-neutral factor needs its windows compared.
 */
function sameDiscountState(left: ReturnType<typeof discountState>, right: ReturnType<typeof discountState>): boolean {
  if (Math.abs(left.multiplier - right.multiplier) > 1e-12) return false;
  if (Math.abs(left.multiplier - 1) <= 1e-12) return true;
  if (left.active.length !== right.active.length) return false;
  return left.active.every((window, index) => {
    const other = right.active[index]!;
    return window.start === other.start && window.end === other.end
      && (window.days ?? []).join(",") === (other.days ?? []).join(",");
  });
}

/**
 * Next instant at which the rendered discount state changes: either the factor
 * changes or the open period does (adjacent equal-factor windows still change
 * the displayed range).
 */
function nextDiscountChange(
  config: CustomPricing | undefined, model: ModelRef, now: number,
): { at: number; state: ReturnType<typeof discountState> } | undefined {
  const time = localTime(now, config?.timezone);
  const state = discountState(config, model, time);
  const minutes = boundaryMinutes(state.windows);
  if (!minutes.length) return undefined;
  const candidates: number[] = [];
  for (let offset = -1; offset <= MAX_BOUNDARY_DAYS; offset++) {
    const date = shiftDate(time, offset);
    for (const minute of minutes) candidates.push(localEpoch(config?.timezone, date, minute));
  }
  candidates.sort((a, b) => a - b);
  const seen = new Set<number>();
  for (const instant of candidates) {
    if (instant <= now || seen.has(instant)) continue;
    seen.add(instant);
    const next = discountState(config, model, localTime(instant, config?.timezone));
    if (!sameDiscountState(next, state)) return { at: instant, state: next };
  }
  return undefined;
}

/**
 * Current discount period and factor for a model, plus the next change. The
 * caller supplies `now` so tests and refreshes are deterministic. Returns
 * `undefined` when the model has no custom rule at all; a rule without any
 * effective factor still reports `multiplier: 1` so callers can decide.
 */
export function customDiscountStatus(
  config: CustomPricing | undefined, model: ModelRef, now = Date.now(),
): CustomDiscountStatus | undefined {
  // A provider factor scales only a call that a model rule already prices, so
  // the status belongs to models with a matching custom rule.
  if (!config || !customRule(config, model)) return undefined;
  const time = localTime(now, config.timezone);
  const state = discountState(config, model, time);
  const next = nextDiscountChange(config, model, now);
  return {
    at: now,
    multiplier: state.multiplier,
    active: state.active,
    ...(config.timezone === undefined ? {} : { timezone: config.timezone }),
    ...(next === undefined ? {} : {
      nextAt: next.at,
      nextMultiplier: next.state.multiplier,
      nextActive: next.state.active,
    }),
  };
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
