import { billingMode } from "./pricing/price-identity.js";
import { builtInPrice, freeReferencePrice } from "./pricing/pricing.js";
import { customQuote, customTemplate, DEFAULT_CUSTOM_TEMPLATE, isNeutralFactors, uniformFactor } from "./pricing/custom.js";
import type { CustomPricing } from "./pricing/custom.js";
import { priceLenses } from "./types.js";
import type { AppliedRates, ContextUsage, Costs, CostLens, CostStatus, ModelCost, ModelRef, Price, PriceCatalog, PriceLens, PriceSource, RequestDetails, Summary, TokenInput, TokenRateFactors, Tokens, UsageMessage } from "./types.js";

export const modelKey = (model: Pick<ModelRef, "providerID" | "id">) => `${model.providerID}/${model.id}`;

const safe = (n: number | undefined) => n !== undefined && Number.isFinite(n) ? Math.max(0, n) : 0;

export function normalize(tokens?: TokenInput): Tokens {
  return {
    input: safe(tokens?.input), output: safe(tokens?.output), reasoning: safe(tokens?.reasoning),
    cache: { read: safe(tokens?.cache?.read), write: safe(tokens?.cache?.write) },
  };
}

export const incoming = (t: Tokens) => t.input + t.cache.read + t.cache.write;
export const total = (t: Tokens) => incoming(t) + t.output + t.reasoning;

// Matches OpenCode 2.0.11 SessionUsage.calculateCost: thresholds are exclusive.
function selectedPrice(tokens: Tokens, prices: readonly Price[]): Price | undefined {
  const tier = prices.filter(p => p.tier && incoming(tokens) > p.tier.size)
    .sort((a, b) => b.tier!.size - a.tier!.size)[0];
  return tier ?? prices.find(p => !p.tier);
}

export function estimate(tokens: Tokens, prices: readonly Price[] = []) {
  const price = selectedPrice(tokens, prices);
  const rates = [price?.input, price?.output, price?.reasoning ?? price?.output, price?.cache?.read, price?.cache?.write];
  const quantities = [tokens.input, tokens.output, tokens.reasoning, tokens.cache.read, tokens.cache.write];
  return {
    cost: quantities.reduce((sum, quantity, index) => sum + quantity * safe(rates[index]), 0) / 1_000_000,
    defaultPrice: total(tokens) > 0 && (!price || rates.some((rate, index) => quantities[index]! > 0
      && (rate === undefined || !Number.isFinite(rate) || rate < 0))),
  };
}

interface LensQuote {
  cost: number;
  source: PriceSource;
  price: Price;
  prices: readonly Price[];
  /** Applied uniform custom factor; omitted when neutral or categories differ. */
  discount?: number;
  /** Applied per-category custom factors when they differ; omitted otherwise. */
  discountFactors?: TokenRateFactors;
  /** Base amount at the rule's own rates, used only to show the pre-factor price. */
  original?: number;
}

/** One quote per lens is independent: a lens either prices the call or reports nothing. */
type MessageQuotes = Readonly<Record<PriceLens, LensQuote | undefined>>;

function quote(tokens: Tokens, prices: readonly Price[], source: PriceSource, factors?: TokenRateFactors): LensQuote | undefined {
  const value = estimate(tokens, prices);
  const price = selectedPrice(tokens, prices);
  if (value.defaultPrice || !price) return undefined;
  // A neutral factor is not a discount, so it is omitted from applied rates.
  const uniform = factors && !isNeutralFactors(factors) ? uniformFactor(factors) : undefined;
  return {
    cost: value.cost, source, price, prices,
    ...(uniform === undefined ? {} : { discount: uniform }),
    ...(factors === undefined || isNeutralFactors(factors) || uniform !== undefined ? {} : { discountFactors: factors }),
  };
}

/** OpenCode's resolved catalog only. A named billing mode has no catalog tariff. */
function opencodeQuote(tokens: Tokens, model: ModelRef, catalog: PriceCatalog): LensQuote | undefined {
  if (billingMode(model)) return undefined;
  const prices = catalog.get(modelKey(model));
  return prices ? quote(tokens, prices, "OpenCode") : undefined;
}

/**
 * The packaged snapshot's own schedule. A verified Free-SKU reference price is
 * part of this lens, not of OpenCode's catalog, so the two columns stay honest.
 */
function builtinQuote(tokens: Tokens, model: ModelRef): LensQuote | undefined {
  const entry = builtInPrice(model);
  if (!entry) return undefined;
  const value = estimate(tokens, entry.prices);
  const runtime = selectedPrice(tokens, entry.prices);
  const hasPositiveRate = [runtime?.input, runtime?.output, runtime?.reasoning, runtime?.cache?.read, runtime?.cache?.write]
    .some(rate => rate !== undefined && Number.isFinite(rate) && rate > 0);
  if (value.defaultPrice || !hasPositiveRate) {
    const reference = freeReferencePrice(model)?.prices;
    if (reference) {
      const result = quote(tokens, reference, "Free usage reference");
      if (result) return result;
    }
  }
  return quote(tokens, entry.prices, "Built-in snapshot");
}

interface MessagePricing {
  quotes: MessageQuotes;
  /** Template of the actually applied custom schedule, when the call was priced. */
  template?: string;
}

function priceMessage(
  tokens: Tokens, model: ModelRef | undefined, catalog: PriceCatalog, custom: CustomPricing | undefined, createdAt: number | undefined,
): MessagePricing {
  if (!model) return { quotes: { opencode: undefined, builtin: undefined, custom: undefined } };
  const resolved = customQuote(custom, model, createdAt);
  if (!resolved) return { quotes: { opencode: opencodeQuote(tokens, model, catalog), builtin: builtinQuote(tokens, model), custom: undefined } };
  const charged = quote(tokens, resolved.prices, "Custom", resolved.factors);
  // The base total prices the same schedule under the same completeness rules,
  // so a partially priced call stays partial in both. A neutral factor needs no
  // second estimate: its base amount is by definition the charged amount, and
  // undiscounted calls must still contribute to a mixed peak/off-peak base.
  const base = isNeutralFactors(resolved.factors) ? charged : quote(tokens, resolved.basePrices, "Custom");
  return {
    quotes: {
      opencode: opencodeQuote(tokens, model, catalog),
      builtin: builtinQuote(tokens, model),
      custom: charged === undefined ? undefined : { ...charged, original: base?.cost ?? charged.cost },
    },
    template: resolved.template,
  };
}

/**
 * A single number must use one unit. When every priced call shares a template,
 * that template renders the aggregate; otherwise the configured default does.
 */
function aggregateTemplate(used: ReadonlySet<string>, custom: CustomPricing | undefined): string {
  return used.size === 1 ? [...used][0]! : custom?.template ?? DEFAULT_CUSTOM_TEMPLATE;
}

const validRate = (value: number | undefined) => value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;

function appliedRates(lens: PriceLens, value: LensQuote): AppliedRates {
  const lowerExclusive = value.price.tier?.size;
  const next = value.prices.reduce((size, price) => {
    const threshold = price.tier?.size;
    return threshold !== undefined && threshold > (lowerExclusive ?? -Infinity) && threshold < size ? threshold : size;
  }, Infinity);
  return {
    lens,
    source: value.source,
    lowerExclusive,
    upperInclusive: Number.isFinite(next) ? next : undefined,
    ...(value.discount === undefined ? {} : { discount: value.discount }),
    ...(value.discountFactors === undefined ? {} : { discountFactors: value.discountFactors }),
    calls: 1,
    rates: {
      input: validRate(value.price.input),
      output: validRate(value.price.output),
      reasoning: validRate(value.price.reasoning ?? value.price.output),
      cacheRead: validRate(value.price.cache?.read),
      cacheWrite: validRate(value.price.cache?.write),
    },
  };
}

function lensStatus(known: number, missing: number): CostStatus {
  if (known === 0 && missing === 0) return "empty";
  if (missing === 0) return "complete";
  if (known === 0) return "unavailable";
  return "partial";
}

interface LensTally {
  cost: number;
  known: number;
  missing: number;
  /** Sum of the same calls priced before the custom factor; only the custom lens sets it. */
  original?: number;
}

const tally = (): LensTally => ({ cost: 0, known: 0, missing: 0 });

function costsOf(tallies: Readonly<Record<PriceLens, LensTally>>, template: string): Costs {
  const lens = (name: PriceLens): CostLens => ({
    cost: tallies[name].cost,
    status: lensStatus(tallies[name].known, tallies[name].missing),
  });
  const custom = tallies.custom;
  // The original total is priced from the same calls as the custom subtotal,
  // so it is a subtotal as well when the lens is `partial`. It is only shown
  // when it actually differs from what the factors charge.
  const original = custom.original !== undefined && Math.abs(custom.original - custom.cost) > 1e-9
    ? custom.original : undefined;
  return {
    opencode: lens("opencode"), builtin: lens("builtin"), custom: lens("custom"), template,
    ...(original === undefined ? {} : { customOriginal: original }),
  };
}

/** Any lens marked `partial` means at least one call in the tree had no complete schedule for it. */
export const costsPartial = (costs: Costs) => priceLenses.some(name => costs[name].status === "partial");

/** Prices every call with its recorded model for all three lenses. */
export function summarize(messages: Iterable<UsageMessage>, catalog: PriceCatalog = new Map(), custom?: CustomPricing): Summary {
  const tokens = normalize();
  let steps = 0;
  let calls = 0;
  const tallies = { opencode: tally(), builtin: tally(), custom: tally() };
  const templates = new Set<string>();
  for (const message of messages) {
    // Matches OpenCode SessionStats: every assistant message is one step,
    // with or without reported usage; compaction and user messages are not.
    if (message.type === "assistant") steps++;
    if (message.type !== "assistant" && message.type !== "compaction") continue;
    const t = normalize(message.tokens);
    tokens.input += t.input;
    tokens.output += t.output;
    tokens.reasoning += t.reasoning;
    tokens.cache.read += t.cache.read;
    tokens.cache.write += t.cache.write;
    if (total(t) === 0) continue;
    // Same population the per-model rows price, so the dialog's call count reconciles with them.
    calls++;
    const { quotes, template } = priceMessage(t, message.model, catalog, custom, message.time?.created);
    if (template !== undefined && quotes.custom !== undefined) templates.add(template);
    for (const name of priceLenses) {
      const value = quotes[name];
      if (value === undefined) { tallies[name].missing++; continue; }
      tallies[name].cost += value.cost;
      tallies[name].known++;
      if (value.original !== undefined) tallies[name].original = (tallies[name].original ?? 0) + value.original;
    }
  }
  return {
    tokens, total: total(tokens), cacheRate: incoming(tokens) ? tokens.cache.read / incoming(tokens) : 0,
    steps, calls, costs: costsOf(tallies, aggregateTemplate(templates, custom)),
  };
}

/** Groups the same per-message estimates used by the tree total; unlabelled calls stay visible. */
export function summarizeModels(messages: Iterable<UsageMessage>, catalog: PriceCatalog = new Map(), custom?: CustomPricing): ModelCost[] {
  const groups = new Map<string | undefined, {
    model: ModelRef | undefined;
    calls: number; tokens: number; tallies: Record<PriceLens, LensTally>;
    rates: Map<string, AppliedRates>;
  }>();
  for (const message of messages) {
    if (message.type !== "assistant" && message.type !== "compaction") continue;
    const tokens = normalize(message.tokens);
    const count = total(tokens);
    if (count === 0) continue;
    const key = message.model && modelKey(message.model);
    const group = groups.get(key) ?? {
      model: message.model, calls: 0, tokens: 0,
      tallies: { opencode: tally(), builtin: tally(), custom: tally() }, rates: new Map<string, AppliedRates>(),
    };
    group.calls++;
    group.tokens += count;
    const { quotes } = priceMessage(tokens, message.model, catalog, custom, message.time?.created);
    for (const name of priceLenses) {
      const value = quotes[name];
      if (value === undefined) { group.tallies[name].missing++; continue; }
      group.tallies[name].cost += value.cost;
      group.tallies[name].known++;
      if (value.original !== undefined) group.tallies[name].original = (group.tallies[name].original ?? 0) + value.original;
      const applied = appliedRates(name, value);
      const rateKey = JSON.stringify([applied.lens, applied.source, applied.lowerExclusive, applied.upperInclusive, applied.discount, applied.discountFactors, ...Object.values(applied.rates)]);
      const existing = group.rates.get(rateKey);
      if (existing) existing.calls++;
      else group.rates.set(rateKey, applied);
    }
    groups.set(key, group);
  }
  const totalCost = (costs: Costs) => priceLenses.reduce((sum, name) => sum + costs[name].cost, 0);
  return [...groups].map(([model, group]) => ({
    model: model ?? "Unknown model", calls: group.calls, tokens: group.tokens,
    costs: costsOf(group.tallies, group.model ? customTemplate(custom, group.model) : custom?.template ?? DEFAULT_CUSTOM_TEMPLATE),
    appliedRates: [...group.rates.values()].sort((a, b) => {
      const lens = priceLenses.indexOf(a.lens) - priceLenses.indexOf(b.lens);
      const lowerA = a.lowerExclusive ?? -Infinity, lowerB = b.lowerExclusive ?? -Infinity;
      return lens === 0 ? (lowerA === lowerB ? a.source.localeCompare(b.source) : lowerA - lowerB) : lens;
    }),
    unpriced: { opencode: group.tallies.opencode.missing, builtin: group.tallies.builtin.missing, custom: group.tallies.custom.missing },
  })).sort((a, b) => totalCost(b.costs) - totalCost(a.costs) || a.model.localeCompare(b.model));
}

const usableLimit = (value: number | undefined): value is number => value !== undefined && Number.isFinite(value) && value > 0;
const usableTime = (value: number | undefined): value is number => value !== undefined && value >= 0 && Number.isFinite(new Date(value).getTime());

// Matches the OpenCode 2.0.10 sidebar: the last assistant message with tokens that follows
// the last completed compaction carries the current context size. Running or failed
// compactions do not reset it. Missing token reports are skipped, while an explicit
// zero report is not replaced by older usage. Request details need no model limit.
export function requestDetails(
  messages: readonly UsageMessage[], revertMessageID?: string,
): RequestDetails | undefined {
  // The staged revert excludes its boundary message and every later message.
  // Session.message.list is ascending; an absent marker can occur during a
  // concurrent commit, in which case the ordered ID still gives the cutoff.
  const found = revertMessageID ? messages.findIndex(message => message.id === revertMessageID) : -1;
  const next = revertMessageID && found < 0 ? messages.findIndex(message => message.id > revertMessageID) : -1;
  const end = !revertMessageID ? messages.length : found >= 0 ? found
    : next >= 0 ? next : messages.length;
  let boundary = -1;
  for (let index = end - 1; index >= 0; index--) {
    const message = messages[index]!;
    if (message.type === "compaction" && message.status === "completed") { boundary = index; break; }
  }
  for (let index = end - 1; index > boundary; index--) {
    const message = messages[index]!;
    if (message.type !== "assistant" || !message.tokens) continue;
    const tokens = normalize(message.tokens);
    const used = total(tokens);
    const time = [message.time?.streamed, message.time?.completed, message.time?.created].find(usableTime);
    return used > 0 ? { tokens, total: used, time } : undefined;
  }
  return undefined;
}

export function contextUsage(messages: readonly UsageMessage[], limit?: number, revertMessageID?: string): ContextUsage | undefined {
  if (!usableLimit(limit)) return undefined;
  const request = requestDetails(messages, revertMessageID);
  return request ? { used: request.total, limit, percent: request.total / limit * 100 } : undefined;
}
