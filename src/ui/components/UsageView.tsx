import type { Plugin } from "@opencode/plugin/tui";
import { createEffect, createMemo, For, Show } from "solid-js";
import type { Accessor, JSX } from "solid-js";
import type { UsageState } from "../../services/controller.js";
import type { Costs } from "../../core/types.js";
import { formatDiscountStatus, formatStatus, usageRows } from "../presentation.js";
import { createClickHandlers, createHover } from "./click.js";
import { CostTriple } from "./CostTriple.js";
import { createMotionClock, createRollingValues } from "../motion-solid.js";

/**
 * Fields are animated on their raw numbers. Cost, cache rate and the context
 * percentage are scaled to integers so the rolling signal can round every
 * frame without losing the precision the existing formatters display.
 */
const COST_SCALE = 1_000_000;
const RATE_SCALE = 1_000;
const PERCENT_SCALE = 10;

type Field =
  | "steps" | "calls"
  | "input" | "output" | "reasoning" | "cacheRead" | "cacheWrite" | "total"
  | "cacheRateMilli" | "costOpenMicros" | "costBuiltinMicros" | "costCustomMicros" | "costCustomOriginalMicros"
  | "contextUsed" | "contextLimit" | "contextPercentTenths";

function UsageRow(props: {
  label: string;
  index: Accessor<number>;
  performanceStart: Accessor<number>;
  rows: Accessor<readonly (readonly [string, string])[]>;
  costs: Accessor<Costs | undefined>;
  theme: Plugin.Context["theme"];
}): JSX.Element {
  const value = createMemo(() => props.rows().find(([label]) => label === props.label)?.[1] ?? "");

  return (
    <box
      flexDirection="row"
      justifyContent="space-between"
      marginTop={props.index() === props.performanceStart() ? 1 : 0}
    >
      <text fg={props.theme.text.muted}>{props.label}</text>
      {/* The cost row renders struck/unstruck spans, so it keeps its own node
          instead of the plain-text row value. */}
      <Show when={props.label === "Est. Cost" && props.costs()} fallback={
        <text fg={props.theme.text.muted}>{value()}</text>
      }>
        {(costs) => <text fg={props.theme.text.muted}><CostTriple costs={costs()} /></text>}
      </Show>
    </box>
  );
}

export function UsageView(props: {
  context: Plugin.Context;
  state: () => UsageState;
  sessionID?: string;
  hideTitle?: boolean;
  openDetails?: () => void;
}): JSX.Element {
  const titleClick = createClickHandlers(
    () => props.openDetails?.(),
    () => !!props.context.renderer.getSelection()?.getSelectedText(),
  );
  const titleHover = createHover();
  const clock = createMotionClock();

  // TPS and Run Time refresh on their own cadence; a stable source keeps those
  // updates from re-running the tween effect when no cumulative value changed.
  const sameSource = (left: Partial<Record<Field, number>>, right: Partial<Record<Field, number>>) => {
    const leftKeys = Object.keys(left) as Field[];
    if (leftKeys.length !== Object.keys(right).length) return false;
    return leftKeys.every(key => left[key] === right[key]);
  };
  const source = createMemo<Partial<Record<Field, number>>>(() => {
    const current = props.state();
    const summary = current.summary;
    if (!summary) return {};
    const context = current.context;
    return {
      steps: summary.steps,
      calls: summary.calls,
      input: summary.tokens.input,
      output: summary.tokens.output,
      reasoning: summary.tokens.reasoning,
      cacheRead: summary.tokens.cache.read,
      cacheWrite: summary.tokens.cache.write,
      total: summary.total,
      cacheRateMilli: Math.round(summary.cacheRate * RATE_SCALE),
      costOpenMicros: Math.round(summary.costs.opencode.cost * COST_SCALE),
      costBuiltinMicros: Math.round(summary.costs.builtin.cost * COST_SCALE),
      costCustomMicros: Math.round(summary.costs.custom.cost * COST_SCALE),
      ...(summary.costs.customOriginal === undefined ? {}
        : { costCustomOriginalMicros: Math.round(summary.costs.customOriginal * COST_SCALE) }),
      ...(context ? {
        contextUsed: context.used,
        contextLimit: context.limit,
        contextPercentTenths: Math.round(context.percent * PERCENT_SCALE),
      } : {}),
    };
  }, {}, { equals: sameSource });

  const rolled = createRollingValues(source, clock);

  let session = props.sessionID;
  createEffect(() => {
    const next = props.sessionID;
    if (next === session) return;
    session = next;
    // A session switch never rolls from the previous session's numbers.
    rolled.reset();
  });

  const animated = createMemo(() => {
    const current = props.state();
    const summary = current.summary;
    if (!summary) return undefined;
    const values = rolled();
    const context = current.context;
    const micros = (key: Field, lens: "opencode" | "builtin" | "custom") =>
      (values[key] ?? Math.round(summary.costs[lens].cost * COST_SCALE)) / COST_SCALE;
    return {
      summary: {
        tokens: {
          input: values.input ?? summary.tokens.input,
          output: values.output ?? summary.tokens.output,
          reasoning: values.reasoning ?? summary.tokens.reasoning,
          cache: {
            read: values.cacheRead ?? summary.tokens.cache.read,
            write: values.cacheWrite ?? summary.tokens.cache.write,
          },
        },
        total: values.total ?? summary.total,
        cacheRate: (values.cacheRateMilli ?? Math.round(summary.cacheRate * RATE_SCALE)) / RATE_SCALE,
        steps: values.steps ?? summary.steps,
        calls: values.calls ?? summary.calls,
        costs: {
          opencode: { cost: micros("costOpenMicros", "opencode"), status: summary.costs.opencode.status },
          builtin: { cost: micros("costBuiltinMicros", "builtin"), status: summary.costs.builtin.status },
          custom: { cost: micros("costCustomMicros", "custom"), status: summary.costs.custom.status },
          template: summary.costs.template,
          // The original price is displayed next to the rolling discounted
          // amount; its tween keeps both values in step during the roll.
          ...(summary.costs.customOriginal === undefined || values.costCustomOriginalMicros === undefined ? {}
            : { customOriginal: values.costCustomOriginalMicros / COST_SCALE }),
        },
      },
      context: context ? {
        used: values.contextUsed ?? context.used,
        limit: values.contextLimit ?? context.limit,
        percent: (values.contextPercentTenths ?? Math.round(context.percent * PERCENT_SCALE)) / PERCENT_SCALE,
      } : undefined,
    };
  });

  const rows = createMemo(() => {
    const current = animated();
    return usageRows(current?.summary, current?.context, props.state().performance, props.state().runtime,
      formatDiscountStatus(props.state().discount, props.state().discount?.at, false));
  });
  const animatedCosts = createMemo(() => animated()?.summary.costs);
  // For keys these stable label strings, so animation frames update the same
  // row components instead of recreating them from freshly built tuples.
  const rowLabels = createMemo(() => rows().map(([label]) => label));
  const performanceStart = createMemo(() => rowLabels().findIndex(label => label === "Run Time" || label === "TPS" || label === "TTFT"));
  const status = () => formatStatus(props.state().status);

  return (
    <box flexDirection="column" marginTop={props.hideTitle ? 0 : 1} flexShrink={0}>
      <Show when={!props.hideTitle}>
        <box
          flexShrink={0}
          backgroundColor={titleHover.hovered() ? props.context.theme.background.action.primary.hovered : "transparent"}
          {...titleHover.handlers}
        >
          <text fg={props.context.theme.text.base} {...titleClick}><b>Token Usage</b></text>
        </box>
      </Show>
      <Show when={props.state().status !== "ready"}>
        <text fg={props.context.theme.text.muted}>{status()}</text>
      </Show>
      <For each={rowLabels()}>{(label, index) => (
        <UsageRow
          label={label}
          index={index}
          performanceStart={performanceStart}
          rows={rows}
          costs={animatedCosts}
          theme={props.context.theme}
        />
      )}</For>
    </box>
  );
}