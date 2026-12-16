import type { PerformanceSummary } from "../core/performance.js";
import type { RuntimeSummary } from "../core/runtime.js";
import { incoming } from "../core/usage.js";
import { formatCustomAmount, isNeutralFactors, localTime, uniformFactor } from "../core/pricing/custom.js";
import type { CustomDiscountStatus, CustomDiscountWindowView } from "../core/pricing/custom.js";
import type { AppliedRates, ContextUsage, Costs, RequestDetails, Summary, TokenRateFactors } from "../core/types.js";
import { sourceLabels } from "../services/context/context-sources.js";
import type { ContextSources } from "../services/context/context-sources.js";

const safe = (n: number | undefined) => n !== undefined && Number.isFinite(n) ? Math.max(0, n) : 0;

const statusLabels = {
  loading: "Loading…", ready: "", stale: "Not updated · retrying…", unavailable: "Unavailable · retrying…",
} as const;

export const formatStatus = (status: keyof typeof statusLabels) => statusLabels[status];

export function formatTokens(value: number): string {
  return Math.round(safe(value)).toLocaleString("en-US");
}

/** Native sub-minute precision; longer durations keep compact, readable units. */
export function formatDuration(milliseconds: number, compact = false): string {
  if (!Number.isFinite(milliseconds) || milliseconds < 0) return "—";
  if (milliseconds === 0) return "0s";
  if (milliseconds < 1_000) return `${milliseconds}ms`;
  if (milliseconds < 60_000) return `${(milliseconds / 1_000).toFixed(1)}s`;
  const seconds = Math.floor(milliseconds / 1_000);
  const hours = Math.floor(seconds / 3_600), minutes = Math.floor(seconds / 60) % 60, rest = seconds % 60;
  if (hours > 0) return compact ? `${hours}h${minutes}m${rest}s` : `${hours}h ${String(minutes).padStart(2, "0")}m ${String(rest).padStart(2, "0")}s`;
  if (minutes > 0) return compact ? `${minutes}m${rest}s` : `${minutes}m ${String(rest).padStart(2, "0")}s`;
  return `${rest}s`;
}

/** Hide confirmed zero totals, but preserve unavailable and stale timing. */
export function formatRunTime(runtime?: RuntimeSummary, compact = false): string | undefined {
  if (runtime?.milliseconds === undefined) return "—";
  const estimated = runtime.estimatedMilliseconds !== undefined;
  const milliseconds = runtime.estimatedMilliseconds ?? runtime.milliseconds;
  if (runtime.status === "ready" && milliseconds === 0) return undefined;
  const duration = formatDuration(milliseconds, compact);
  const time = estimated && duration !== "—" ? `~${duration}` : duration;
  return runtime.status === "stale" ? `${time} · ${compact ? "stale" : "Not updated"}` : time;
}

/** Preserve session-local time on narrow terminals without adding composer height. */
export function fitUsageSummary(fields: readonly (readonly [string, string | undefined])[], width: number, stale = false): string {
  let visible = fields.filter((field): field is readonly [string, string] => field[1] !== undefined);
  const suffix = stale ? " · Not updated" : "";
  const render = (title: string) => `${[title, ...visible.map(([label, value]) => `${label} ${value}`)].join(" · ")}${suffix}`;
  for (const label of ["TPS", "Context", "Cost", "Total"]) {
    if (render("Token Usage").length <= width) return render("Token Usage");
    // Keep a useful metric even when the zero-time field is hidden.
    if (visible.length > 1) visible = visible.filter(([name]) => name !== label);
  }
  if (render("Token Usage").length <= width) return render("Token Usage");
  if (render("Usage").length <= width) return render("Usage");
  // Remove the title before clipping any value; retain time when it is present.
  return `${visible.map(([label, value]) => `${label} ${value}`).join(" · ")}${stale ? " · stale" : ""}`.slice(0, Math.max(0, width));
}

/**
 * USD lens in the canonical two-decimal form. `$-` marks a lens that cannot
 * price any call; a positive amount below half a cent shows `<$0.01` so it is
 * never mistaken for free.
 */
const formatDollarLens = (cost: number, status: Costs["opencode"]["status"]) => {
  if (status === "unavailable") return "$-";
  const amount = safe(cost);
  const formatted = amount > 0 && amount < 0.005 ? "<$0.01" : `$${amount.toFixed(2)}`;
  return status === "partial" ? `${formatted}+` : formatted;
};

/** A partial lens shows a lower-bound subtotal, marked with a trailing plus. */
const partialMarker = (text: string, status: Costs["opencode"]["status"]) => status === "partial" ? `${text}+` : text;

/**
 * `$0.00/$0.00/￥0.00`: OpenCode catalog / built-in snapshot / custom. A lens
 * that cannot price any call shows the missing marker `-` with its unit
 * (`$-`, `￥-`), while a partially priced lens keeps its known subtotal with a
 * trailing `+`. The two USD lenses keep the plugin's precision-safe amount
 * format; the custom lens is governed entirely by its configured template.
 */
export function formatLensCosts(costs: Costs): string {
  const custom = partialMarker(
    formatCustomAmount(costs.template, costs.custom.status === "unavailable" ? undefined : costs.custom.cost),
    costs.custom.status,
  );
  return `${formatDollarLens(costs.opencode.cost, costs.opencode.status)}/${formatDollarLens(costs.builtin.cost, costs.builtin.status)}/${custom}`;
}

/** Discounted custom amount plus its pre-discount amount, e.g. `￥8.00 ￥10.00`. */
export interface CostAmountSegment {
  text: string;
  /** Render with a strike-through: this is the price without the factor. */
  original?: boolean;
}

/**
 * Splits the cost triple into display segments. The custom lens can carry a
 * pre-discount amount, which the caller renders with a strike-through right
 * after the charged amount. The two USD lenses never have discounts.
 */
/**
 * Splits the cost triple into display segments. The custom lens can carry a
 * pre-factor amount, rendered right after the charged amount. It is struck
 * through whenever the factor changed the price, so the billed amount reads
 * first and the base amount stays visible next to it.
 */
export function costAmountSegments(costs: Costs): readonly CostAmountSegment[] {
  // An empty session (no billable call in any lens) has nothing to price.
  if (costs.opencode.status === "empty" && costs.builtin.status === "empty" && costs.custom.status === "empty") {
    return [{ text: "—" }];
  }
  const dollars = `${formatDollarLens(costs.opencode.cost, costs.opencode.status)}/${formatDollarLens(costs.builtin.cost, costs.builtin.status)}/`;
  const charged = partialMarker(
    formatCustomAmount(costs.template, costs.custom.status === "unavailable" ? undefined : costs.custom.cost),
    costs.custom.status,
  );
  const original = costs.custom.status === "unavailable" ? undefined : costs.customOriginal;
  if (original === undefined) return [{ text: `${dollars}${charged}` }];
  const base = partialMarker(formatCustomAmount(costs.template, original), costs.custom.status);
  // Both amounts can round to the same visible string (for example two values
  // below the display precision). Repeating it would suggest a discount that
  // the configured precision cannot show, so keep the single amount.
  if (base === charged) return [{ text: `${dollars}${charged}` }];
  return [
    { text: `${dollars}${charged} ` },
    { text: base, original: true },
  ];
}

/**
 * Plain-text form for one-line summaries that cannot render a strike-through:
 * the pre-factor amount is appended as `(orig …)` when the formatted amounts
 * differ, so a rounding-identical repeat is omitted.
 */
export function formatCostsWithOriginal(costs: Costs): string {
  const lens = [costs.opencode, costs.builtin, costs.custom];
  if (lens.every(value => value.status === "empty")) return "—";
  const base = costAmountSegments(costs);
  // When the segments collapsed to one (no distinct base amount), the plain
  // text is exactly that segment. The charged segment carries a trailing space
  // for the struck amount, which the `(orig …)` form replaces.
  const original = base[1]?.text;
  const charged = base[0]!.text.trimEnd();
  const marker = original === undefined ? "" : ` (orig ${original})`;
  return `${charged}${marker}`;
}

/** The three-lens string, or `—` when no lens had any billable call to show. */
export function formatCosts(costs: Costs): string {
  const lens = [costs.opencode, costs.builtin, costs.custom];
  // An empty session (no billable call in any lens) has nothing to price.
  if (lens.every(value => value.status === "empty")) return "—";
  return formatLensCosts(costs);
}

/** Per-million rates need more precision than a rounded total cost. */
export function formatRate(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value < 0) return "—";
  if (value === 0) return "$0.00";
  const decimal = value.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 12 });
  return `$${decimal === "0.00" ? value.toExponential(2) : decimal}`;
}

export function formatRateTier(value: Pick<AppliedRates, "lowerExclusive" | "upperInclusive">): string {
  const lower = value.lowerExclusive, upper = value.upperInclusive;
  if (lower === undefined && upper === undefined) return "all incoming sizes";
  if (lower === undefined) return `≤${formatTokens(upper!)} incoming`;
  if (upper === undefined) return `>${formatTokens(lower)} incoming`;
  return `>${formatTokens(lower)} to ≤${formatTokens(upper)} incoming`;
}

/**
 * A custom price factor, e.g. `0.72× (28% off)` or `1.25× (25% markup)`.
 * A factor of exactly 1 means no adjustment and is omitted.
 */
export function formatDiscount(multiplier: number | undefined): string | undefined {
  if (multiplier === undefined || !Number.isFinite(multiplier) || multiplier === 1) return undefined;
  const factor = multiplier.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 4 });
  const percent = Math.round(Math.abs(1 - multiplier) * 10_000) / 100;
  const label = `${percent.toLocaleString("en-US", { maximumFractionDigits: 2 })}%`;
  return multiplier < 1 ? `${factor}× (${label} off)` : `${factor}× (${label} markup)`;
}

const WEEKDAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** `Mon–Fri`, `Mon, Wed`, `daily`; undefined when every day is covered. */
export function formatWeekdays(days: readonly number[]): string | undefined {
  const values = [...new Set(days)].sort((a, b) => a - b);
  if (values.length === 0 || values.length === 7) return undefined;
  const parts: string[] = [];
  for (let index = 0; index < values.length;) {
    let end = index;
    while (end + 1 < values.length && values[end + 1] === values[end]! + 1) end++;
    const first = WEEKDAY_NAMES[values[index]! - 1], last = WEEKDAY_NAMES[values[end]! - 1];
    parts.push(end > index ? `${first}–${last}` : first!);
    index = end + 1;
  }
  return parts.join(", ");
}

/** Compact clock: whole hours keep two digits (`06`), minutes are preserved (`06:15`). */
const compactClock = (value: string) => value.endsWith(":00") ? value.slice(0, 2) : value;

/** `Fri 22:00–06:00`; compact drops whole hours (`Fri 22–06`). */
export function formatDiscountWindow(window: CustomDiscountWindowView, detailed: boolean): string {
  const clock = detailed ? `${window.start}–${window.end}` : `${compactClock(window.start)}–${compactClock(window.end)}`;
  // For a cross-midnight window the weekday list names the opening day, so the
  // day belongs in front of the clock range.
  const days = window.days?.length ? formatWeekdays(window.days) : undefined;
  return days ? `${days} ${clock}` : clock;
}

const factorText = (multiplier: number) =>
  `${multiplier.toLocaleString("en-US", { maximumFractionDigits: 4 })}×`;

/** `0.5×` in both modes; detailed mode adds `(50% off)` or `(full price)`. */
function describeFactor(multiplier: number, detailed: boolean): string {
  if (!detailed) return factorText(multiplier);
  return formatDiscount(multiplier) ?? `${factorText(multiplier)} (full price)`;
}

const TOKEN_FACTOR_FIELDS: readonly (readonly [keyof TokenRateFactors, string])[] = [
  ["input", "input"], ["output", "output"], ["cacheRead", "cacheRead"], ["cacheWrite", "cacheWrite"],
];

/** Uniform factors keep the single factor label; mixed factors name each changed category. */
function describeFactorSet(factors: TokenRateFactors, detailed: boolean): string {
  const uniform = uniformFactor(factors);
  if (uniform !== undefined) return describeFactor(uniform, detailed);
  return TOKEN_FACTOR_FIELDS
    .filter(([key]) => Math.abs(factors[key] - 1) > 1e-12)
    .map(([key, label]) => `${label} ${describeFactor(factors[key], detailed)}`)
    .join(", ");
}

/** Detailed per-category factor labels for By Model; omitted when neutral. */
export function formatDiscountFactors(factors: TokenRateFactors | undefined): string | undefined {
  if (!factors || isNeutralFactors(factors)) return undefined;
  return describeFactorSet(factors, true);
}

const clockOf = (minute: number, detailed: boolean) => {
  const hour = Math.floor(minute / 60), rest = minute % 60;
  const value = `${String(hour).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
  return detailed ? value : compactClock(value);
};

/**
 * Rows for the custom discount state: the active period and combined factor
 * on `Discount`, then the next change on its own `Next` row. The two rows keep
 * a long period from being squeezed into one line. A session with no effective
 * discount and no upcoming change returns no rows, so the block is hidden. The
 * active period comes from the matched windows; an always-on factor has no
 * period and is labelled `always-on`.
 */
export function discountStatusRows(
  status: CustomDiscountStatus | undefined, now = Date.now(), detailed = false,
): readonly (readonly [string, string])[] {
  if (!status) return [];
  const currentNeutral = isNeutralFactors(status.factors);
  const currentWindows = status.active.map(window => formatDiscountWindow(window, detailed));
  // A neutral factor is the full price. With no period shown the factor comes
  // from always-on levels, which the prefix names so the row is not mistaken
  // for an expired window.
  const currentPart = currentNeutral
    ? (detailed ? "full price" : "full")
    : currentWindows.length
      ? `${currentWindows.join(" + ")} ${describeFactorSet(status.factors, detailed)}`
      : `always-on ${describeFactorSet(status.factors, detailed)}`;

  let nextPart: string | undefined;
  if (status.nextAt !== undefined) {
    const at = status.nextAt;
    const local = localTime(at, status.timezone);
    const today = localTime(now, status.timezone);
    const sameDay = local.year === today.year && local.month === today.month && local.day === today.day;
    const factors = status.nextFactors;
    // The upcoming period is worth showing, not just its start: `22:00–06:00
    // 0.5×` explains the change, while an expiring discount ends with `full
    // price`. A weekday-limited window already names its opening day, so the
    // instant's weekday is only needed for a bare clock time.
    const windows = status.nextActive ?? [];
    const period = windows.length
      ? windows.map(window => formatDiscountWindow(window, detailed)).join(" + ")
      : `${sameDay ? "" : `${WEEKDAY_NAMES[local.weekday - 1]} `}${clockOf(local.minute, detailed)}`;
    nextPart = factors === undefined || isNeutralFactors(factors)
      ? `${period} full price`
      : `${period} ${describeFactorSet(factors, detailed)}`;
  }

  // A neutral factor with nothing scheduled has no row. `full` is only shown
  // when a scheduled change is what the rows are explaining.
  if (currentNeutral && !currentWindows.length && nextPart === undefined) return [];
  const rows: Array<readonly [string, string]> = [["Discount", currentPart]];
  if (nextPart !== undefined) rows.push(["Next", nextPart]);
  return rows;
}

export function rateRows(value: AppliedRates): readonly (readonly [string, string])[] {
  const rates = value.rates;
  return [
    ["Input", formatRate(rates.input)], ["Output", formatRate(rates.output)],
    ["Reasoning", formatRate(rates.reasoning)], ["Cache Read", formatRate(rates.cacheRead)],
    ["Cache Write", formatRate(rates.cacheWrite)],
  ];
}

/** Compact display for scan-first views: 812, 139.4K, 3.70M. Detailed views keep formatTokens. */
export function formatCompact(value: number): string {
  const n = safe(value);
  if (n < 1_000) return String(Math.round(n));
  const k = n / 1_000;
  return k >= 999.95 ? `${(n / 1_000_000).toFixed(2)}M` : `${k.toFixed(1)}K`;
}

/** Splits a percentage into filled and empty cell counts for a plain-text bar. */
export function bar(percent: number, width: number): { filled: number; empty: number } {
  const size = Math.max(0, Math.floor(width));
  const filled = Math.max(0, Math.min(size, Math.round(percent / 100 * size)));
  return { filled, empty: size - filled };
}

/**
 * One model request: the five categories of the last assistant call plus its cache rate.
 * Compact mode hides zero rows and drops percentages; detailed mode keeps both.
 */
export function requestRows(details: RequestDetails, compact: boolean): readonly (readonly [string, string])[] {
  const t = details.tokens;
  const rows = ([
    ["Input", t.input], ["Output", t.output], ["Reasoning", t.reasoning],
    ["Cache Read", t.cache.read], ["Cache Write", t.cache.write],
  ] as const).filter(([, count]) => !compact || count > 0);
  const incomingTokens = incoming(t);
  return [
    ...rows.map(([label, count]) => [
      label,
      compact ? formatCompact(count) : `${formatTokens(count)} (${(count / details.total * 100).toFixed(1)}%)`,
    ] as const),
    ["Cache Rate", `${(incomingTokens ? t.cache.read / incomingTokens * 100 : 0).toFixed(1)}%`] as const,
  ];
}

/** Tree summary rows for the dialog's detailed Session view, calls included. */
export function summaryRows(summary: Summary): readonly (readonly [string, string])[] {
  return [
    ["Steps", formatTokens(summary.steps)], ["Calls", formatTokens(summary.calls)],
    ...usageRows(summary).filter(([label]) => label !== "Steps"),
  ];
}

/** `1 step` reads better than `1 steps` in the dialog's single-line summaries. */
export const countLabel = (value: number, noun: string) => `${formatTokens(value)} ${noun}${value === 1 ? "" : "s"}`;

export function formatTps(performance?: PerformanceSummary): string | undefined {
  const tps = performance?.tps;
  if (tps === undefined || !Number.isFinite(tps)) return undefined;
  return `${performance?.tpsEstimated ? "~" : ""}${tps > 0 && tps < 0.1 ? "<0.1" : Math.max(0, tps).toFixed(1)} tok/s`;
}

export function usageRows(
  summary?: Summary, context?: ContextUsage, performance?: PerformanceSummary, runtime?: RuntimeSummary,
  /** Pre-formatted custom discount rows, shown after Est. Cost and before performance rows. */
  discountRows?: readonly (readonly [string, string])[] | undefined,
): readonly (readonly [string, string])[] {
  const t = summary?.tokens;
  const number = (value?: number) => value === undefined ? "—" : formatTokens(value);
  const rows: Array<readonly [string, string]> = [];
  if (context) rows.push(["Context", `${formatTokens(context.used)} / ${formatTokens(context.limit)} (${context.percent.toFixed(1)}%)`]);
  rows.push(
    ["Steps", number(summary?.steps)],
    ["Input", number(t?.input)], ["Output", number(t?.output)], ["Reasoning", number(t?.reasoning)],
    ["Cache Read", number(t?.cache.read)],
  );
  if (t && t.cache.write > 0) rows.push(["Cache Write", number(t.cache.write)]);
  rows.push(
    ["Cache Rate", summary ? `${(summary.cacheRate * 100).toFixed(1)}%` : "—"],
    ["Total", number(summary?.total)],
  );
  // Hidden only when every lens has nothing to show (an empty session).
  if (summary && (summary.calls > 0)) rows.push(["Est. Cost", formatCostsWithOriginal(summary.costs)]);
  // The discount period is a property of the active model, not of priced calls,
  // so it stays visible even before the first call in a fresh session.
  if (discountRows?.length) rows.push(...discountRows);
  const tps = formatTps(performance);
  if (tps !== undefined) rows.push(["TPS", tps]);
  if (performance?.ttft !== undefined && Number.isFinite(performance.ttft)) {
    rows.push(["TTFT", `${(Math.max(0, performance.ttft) / 1_000).toFixed(1)}s`]);
  }
  const time = runtime && formatRunTime(runtime);
  if (time !== undefined) rows.push(["Run Time", time]);
  return rows;
}

export interface BreakdownRow {
  label: string;
  tokens: number;
  percent: number;
}

/**
 * Presentation rows for the estimated sources, largest first. Compact mode merges the
 * two tool families into one `Tools` row and hides empty rows; detailed mode keeps the
 * six stored labels apart, including zeroes.
 */
export function breakdownRows(sources: ContextSources, detailed: boolean): readonly BreakdownRow[] {
  const t = sources.tokens;
  const entries: readonly (readonly [string, number])[] = detailed
    ? sourceLabels.map(label => [label, t[label]] as const)
    : [["Messages", t.Messages], ["Tools", t["System Tools"] + t["MCP Tools"]],
      ["System Prompt", t["System Prompt"]], ["Skills", t.Skills], ["Other", t.Other]] as const;
  const sum = sourceLabels.reduce((total, label) => total + t[label], 0);
  return entries
    .filter(([, tokens]) => detailed || tokens > 0)
    .map(([label, tokens]) => ({ label, tokens, percent: sum ? tokens / sum * 100 : 0 }))
    .sort((a, b) => b.tokens - a.tokens || a.label.localeCompare(b.label));
}