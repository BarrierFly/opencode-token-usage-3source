export interface Tokens {
  input: number;
  output: number;
  reasoning: number;
  cache: { read: number; write: number };
}

export interface TokenInput {
  input?: number;
  output?: number;
  reasoning?: number;
  cache?: { read?: number; write?: number };
}

export interface Price {
  tier?: { type: "context"; size: number };
  input?: number;
  output?: number;
  /** Optional separate rate when reasoning differs from ordinary output. */
  reasoning?: number;
  cache?: { read?: number; write?: number };
}

export interface ModelRef {
  providerID: string;
  id: string;
  variant?: string;
}

export type PriceCatalog = ReadonlyMap<string, readonly Price[]>;

export interface UsageMessage {
  id: string;
  type: string;
  status?: string;
  finish?: string;
  error?: unknown;
  retry?: unknown;
  model?: ModelRef;
  cost?: number;
  tokens?: TokenInput;
  time?: { created: number; firstToken?: number; streamed?: number; completed?: number };
  content?: readonly UsageContent[];
}

export type UsageContent =
  | { type: "text"; text: string }
  | { type: "reasoning"; text: string; native?: Readonly<Record<string, unknown>>; time?: { created: number; completed?: number } }
  | { type: "tool"; time: { created: number; ran?: number; completed?: number } }
  | { type: string; text?: string; native?: Readonly<Record<string, unknown>>; time?: { created: number; completed?: number } };

export type CostStatus = "empty" | "complete" | "partial" | "unavailable";

/**
 * The three independent price lenses shown as `$0.00/$0.00/$0.00`:
 * OpenCode's resolved catalog, the plugin's packaged snapshot, and the
 * user-configured custom rates.
 */
export const priceLenses = ["opencode", "builtin", "custom"] as const;
export type PriceLens = (typeof priceLenses)[number];

export type PriceSource = "OpenCode" | "Built-in snapshot" | "Free usage reference" | "Custom";

/** Multiplicative factors for each custom-priced token category. */
export interface TokenRateFactors {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

export interface AppliedRates {
  lens: PriceLens;
  source: PriceSource;
  lowerExclusive: number | undefined;
  upperInclusive: number | undefined;
  /** Applied uniform custom factor; omitted when neutral or categories differ. */
  discount?: number;
  /** Applied per-category custom factors when they differ; omitted otherwise. */
  discountFactors?: TokenRateFactors;
  calls: number;
  rates: {
    input: number | undefined;
    output: number | undefined;
    reasoning: number | undefined;
    cacheRead: number | undefined;
    cacheWrite: number | undefined;
  };
}

/** One lens's estimated total. `empty` means no billable call was considered. */
export interface CostLens {
  cost: number;
  status: CostStatus;
}

export interface Costs {
  opencode: CostLens;
  builtin: CostLens;
  custom: CostLens;
  /** Custom-lens template; `{amount}` is replaced by the formatted number. */
  template: string;
  /**
   * Pre-discount custom-lens total, present only when at least one priced call
   * had a factor other than 1 and the aggregate actually differs from `custom`.
   * The other lenses have no discounts, so they never carry this field.
   */
  customOriginal?: number;
}

export interface Summary {
  tokens: Tokens;
  total: number;
  cacheRate: number;
  steps: number;
  calls: number;
  costs: Costs;
}

export interface ModelCost {
  model: string;
  calls: number;
  tokens: number;
  costs: Costs;
  appliedRates: readonly AppliedRates[];
  unpriced: Readonly<Record<PriceLens, number>>;
}

export interface ContextUsage {
  used: number;
  limit: number;
  percent: number;
}

export interface RequestDetails {
  tokens: Tokens;
  total: number;
  /** The selected assistant's stream end, completion, or creation time, in that order. */
  time?: number | undefined;
}