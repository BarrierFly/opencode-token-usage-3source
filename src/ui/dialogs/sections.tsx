import type { Plugin } from "@opencode/plugin/tui";
import { For, Show } from "solid-js";
import type { JSX } from "solid-js";
import type { ContextUsage, ModelCost, PriceLens, RequestDetails, Summary } from "../../core/types.js";
import { priceLenses } from "../../core/types.js";
import { bar, breakdownRows, countLabel, formatCompact, formatCostsWithOriginal, formatDiscount, formatDiscountFactors, formatRateTier, rateRows, requestRows, summaryRows } from "../presentation.js";
import { CostTriple } from "../components/CostTriple.js";
import type { ContextSources } from "../../services/context/context-sources.js";

type Theme = Plugin.Context["theme"]["text"];

/** Lens titles keep each rate group attributable when several lenses price a model. */
const LENS_TITLES: Readonly<Record<PriceLens, string>> = { opencode: "OpenCode", builtin: "Built-in", custom: "Custom" };

function requestRowsList(theme: Theme, rows: readonly (readonly [string, string])[], pairColumns: boolean) {
  const half = Math.ceil(rows.length / 2);
  const columns = [rows.slice(0, half), rows.slice(half)];
  const cell = ([label, value]: readonly [string, string]) => (
    <box flexDirection="row" justifyContent="space-between" gap={2}>
      <text fg={theme.muted} flexShrink={0}>{label}</text>
      <text fg={theme.base} wrapMode="word" minWidth={0}>{value}</text>
    </box>
  );
  return pairColumns
    ? <box flexDirection="row" gap={2}>{columns.map(column => <box flexDirection="column" flexGrow={1} minWidth={0}>{column.map(cell)}</box>)}</box>
    : <box flexDirection="column">{rows.map(cell)}</box>;
}

function barRow(theme: Theme, percent: number, size: number) {
  const cells = bar(percent, size);
  return (
    <box flexDirection="row">
      <text fg={theme.base} wrapMode="none">{"█".repeat(cells.filled)}</text>
      <text fg={theme.muted} wrapMode="none">{"░".repeat(cells.empty)}</text>
    </box>
  );
}

export function ContextWindowSection(props: {
  theme: () => Theme;
  context: () => ContextUsage | undefined;
  number: (value: number) => string;
  barWidth: () => number;
}): JSX.Element {
  return (
    <box>
      <text fg={props.theme().base}><b>Context Window</b></text>
      <Show when={props.context()} fallback={<text fg={props.theme().muted}>Context usage unavailable</text>}>
        {(details) => (
          <box>
            <box flexDirection="row" justifyContent="space-between" gap={2}>
              <text fg={props.theme().muted} flexShrink={0}>Used / Limit</text>
              <text fg={props.theme().base} wrapMode="word" minWidth={0}>
                {props.number(details().used)} / {props.number(details().limit)} ({details().percent.toFixed(1)}%)
              </text>
            </box>
            {barRow(props.theme(), details().percent, props.barWidth())}
          </box>
        )}
      </Show>
    </box>
  );
}

export function LastRequestSection(props: {
  theme: () => Theme;
  request: () => RequestDetails | undefined;
  time: () => string | undefined;
  compact: () => boolean;
  pairColumns: () => boolean;
}): JSX.Element {
  return (
    <box>
      <box flexDirection="row" justifyContent="space-between" gap={2}>
        <text fg={props.theme().base}><b>Last Request</b></text>
        <Show when={props.time()}>{(time) => (
          <text fg={props.theme().muted}>{time()}</text>
        )}</Show>
      </box>
      <Show when={props.request()} fallback={<text fg={props.theme().muted}>Request usage unavailable</text>}>
        {(details) => <box>{requestRowsList(props.theme(), requestRows(details(), props.compact()), props.pairColumns())}</box>}
      </Show>
    </box>
  );
}

export function ContextBreakdownSection(props: {
  theme: () => Theme;
  sources: () => ContextSources | undefined;
  detailed: () => boolean;
  number: (value: number) => string;
  barWidth: () => number;
}): JSX.Element {
  return (
    <box>
      <box flexDirection="row" justifyContent="space-between" gap={2}>
        <text fg={props.theme().base}><b>Context Breakdown</b></text>
        <Show when={props.sources()}>{(captured) => (
          <text fg={props.theme().muted}>{new Date(captured().capturedAt).toLocaleTimeString()}</text>
        )}</Show>
      </box>
      <Show when={props.sources()} fallback={<text fg={props.theme().muted}>Source estimates unavailable (no request snapshot or RPC)</text>}>
        {(captured) => <For each={breakdownRows(captured(), props.detailed())}>{(row) => (
          <box flexDirection="row" gap={1}>
            <box width={14} flexShrink={0}><text fg={props.theme().muted}>{row.label}</text></box>
            <box flexShrink={0} width={props.barWidth()}>{barRow(props.theme(), row.percent, props.barWidth())}</box>
            <text fg={props.theme().base} flexShrink={0}>{props.number(row.tokens)}</text>
            <text fg={props.theme().muted} flexShrink={0}>{row.percent.toFixed(1)}%</text>
          </box>
        )}</For>}
      </Show>
    </box>
  );
}

export function SessionSection(props: {
  theme: () => Theme;
  summary: () => Summary | undefined;
  runtime: () => string | undefined;
  discountRows: () => readonly (readonly [string, string])[];
  detailed: () => boolean;
}): JSX.Element {
  return (
    <box>
      <text fg={props.theme().base}><b>Session</b></text>
      <Show when={props.summary()} fallback={<text fg={props.theme().muted}>Session usage unavailable</text>}>
        {(summary) => (
          <Show when={props.detailed()} fallback={
            <text fg={props.theme().base} wrapMode="word">
              {countLabel(summary().steps, "step")} · {countLabel(summary().calls, "call")} · {formatCompact(summary().total)} tokens · {(summary().cacheRate * 100).toFixed(1)}% cached · {formatCostsWithOriginal(summary().costs)}
            </text>
          }>
            <For each={summaryRows(summary())}>{([label, value]) => (
              <box flexDirection="row" justifyContent="space-between" gap={2}>
                <text fg={props.theme().muted} flexShrink={0}>{label}</text>
                <Show when={label === "Est. Cost"} fallback={<text fg={props.theme().base}>{value}</text>}>
                  <text fg={props.theme().base}><CostTriple costs={summary().costs} /></text>
                </Show>
              </box>
            )}</For>
          </Show>
        )}
      </Show>
      <For each={props.discountRows()}>{([label, value]) => (
        <box flexDirection="row" justifyContent="space-between" gap={2}>
          <text fg={props.theme().muted} flexShrink={0}>{label}</text>
          <text fg={props.theme().base} wrapMode="word" minWidth={0}>{value}</text>
        </box>
      )}</For>
      <Show when={props.runtime()}>{(time) => (
        <box flexDirection="row" justifyContent="space-between" gap={2}>
          <text fg={props.theme().muted} wrapMode="word" minWidth={0}>Run Time (this session)</text>
          <text fg={props.theme().base} wrapMode="word" minWidth={0}>{time()}</text>
        </box>
      )}</Show>
    </box>
  );
}

export function ByModelSection(props: {
  theme: () => Theme;
  models: () => readonly ModelCost[];
  detailed: () => boolean;
  number: (value: number) => string;
  pairColumns: () => boolean;
}): JSX.Element {
  return (
    <box>
      <text fg={props.theme().base}><b>By Model</b></text>
      <Show when={props.detailed() && props.models().length}>
        <text fg={props.theme().muted} wrapMode="word">Est. Cost order: OpenCode / built-in snapshot / custom · rates are per 1M text tokens · incoming = Input + Cache Read + Cache Write · custom rates include configured discounts · a struck amount after the custom total is its pre-discount price</text>
      </Show>
      <Show when={props.models().length} fallback={<text fg={props.theme().muted}>No model usage yet</text>}>
        <For each={props.models()}>{(model) => (
          <box>
            <box flexDirection="row" justifyContent="space-between" gap={2}>
              <text fg={props.theme().base} wrapMode="word" minWidth={0} flexGrow={1}>{model.model}</text>
              <text fg={props.theme().base} flexShrink={0}><CostTriple costs={model.costs} /></text>
            </box>
            <text fg={props.theme().muted}>{props.number(model.tokens)} tokens · {countLabel(model.calls, "call")}</text>
            <Show when={!props.detailed() && model.unpriced.custom > 0}>
              <text fg={props.theme().muted}>Custom price missing for {countLabel(model.unpriced.custom, "call")}</text>
            </Show>
            <Show when={props.detailed()}>
              <For each={model.appliedRates}>{(rates) => {
                const factor = rates.discount !== undefined ? formatDiscount(rates.discount) : formatDiscountFactors(rates.discountFactors);
                return (
                  <box marginTop={1}>
                    <text fg={props.theme().muted} wrapMode="word">{LENS_TITLES[rates.lens]} · {rates.source} · {formatRateTier(rates)} · {countLabel(rates.calls, "call")}{factor ? ` · ${factor}` : ""}</text>
                    {requestRowsList(props.theme(), rateRows(rates), props.pairColumns())}
                  </box>
                );
              }}</For>
              <Show when={priceLenses.some(lens => model.unpriced[lens] > 0)}>
                <text fg={props.theme().muted} wrapMode="word">
                  Unpriced: {priceLenses.filter(lens => model.unpriced[lens] > 0).map(lens => `${LENS_TITLES[lens]} ${countLabel(model.unpriced[lens], "call")}`).join(" · ")}
                </text>
              </Show>
            </Show>
          </box>
        )}</For>
      </Show>
    </box>
  );
}