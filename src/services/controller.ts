import { loadSnapshot, uniqueMessages, viewedMessages } from "./source.js";
import type { Snapshot, UsageSource } from "./source.js";
import { preparePerformance } from "../core/performance.js";
import type { PerformanceSummary, PreparedPerformance } from "../core/performance.js";
import { PerformanceMonitor } from "./performance-monitor.js";
import { prepareRuntime, projectRuntime } from "../core/runtime.js";
import type { PreparedRuntime, RuntimeSummary } from "../core/runtime.js";
import { RuntimeMonitor } from "./runtime-monitor.js";
import type { ContextSources } from "./context/context-sources.js";
import { contextUsage, requestDetails, summarize, summarizeModels } from "../core/usage.js";
import type { ContextUsage, ModelCost, ModelRef, RequestDetails, Summary } from "../core/types.js";
import { customDiscountStatus, isNeutralFactors } from "../core/pricing/custom.js";
import type { CustomDiscountStatus, CustomPricing } from "../core/pricing/custom.js";

export interface UsageState {
  status: "loading" | "ready" | "stale" | "unavailable";
  summary?: Summary;
  context?: ContextUsage | undefined;
  details?: { request?: RequestDetails | undefined; models: readonly ModelCost[]; sources?: ContextSources | undefined; sessionTitle?: string | undefined };
  performance?: PerformanceSummary;
  runtime?: RuntimeSummary;
  model?: string;
  /** Active model's custom discount state right now, when it has one configured. */
  discount?: CustomDiscountStatus;
}

export interface UsageEvent { type: string; data: unknown; id?: string; created?: number }
export type Subscribe = (listener: (event: UsageEvent) => void) => () => void;

const sessionEvents = new Set([
  "session.created", "session.deleted", "session.forked", "session.moved",
  "session.model.selected", "session.agent.selected", "session.step.ended", "session.step.failed",
  "session.compaction.ended", "session.compaction.failed", "session.message.content.updated",
  "session.usage.recorded", "session.usage.updated", "session.revert.committed",
  "session.revert.staged", "session.revert.cleared",
  "session.execution.succeeded", "session.execution.failed", "session.execution.interrupted",
]);
const globalEvents = new Set([
  "server.connected", "model.updated", "provider.updated", "models-dev.refreshed",
  "config.updated", "location.shutdown", "global.disposed",
]);
const runtimeEvents = new Set(["session.step.started", "session.inbox.delivered", "session.retry.scheduled", "session.compaction.started"]);

/** Upper bound for the discount re-check timer (Node's setTimeout limit). */
const MAX_DISCOUNT_TIMER = 2 ** 31 - 1;

/** Everything that changes what the discount row renders, ignoring resolution time. */
const discountSignature = (value: CustomDiscountStatus | undefined): string => JSON.stringify([
  value?.factors ?? null,
  value?.active.map(window => [window.start, window.end, window.days ?? []]),
  value?.nextAt ?? null,
  value?.nextFactors ?? null,
  value?.nextActive?.map(window => [window.start, window.end, window.days ?? []]),
  value?.timezone ?? null,
]);

/** Owns snapshot refreshes and throttled in-memory performance updates for one mounted view. */
export class UsageController {
  private state: UsageState = { status: "loading" };
  private snapshot: Snapshot | undefined;
  private sessionID: string | undefined;
  private generation = 0;
  private request: AbortController | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private retry: ReturnType<typeof setTimeout> | undefined;
  private performanceTimer: ReturnType<typeof setTimeout> | undefined;
  private sessions = new Set<string>();
  private changed = new Set<string>();
  private fullScan = true;
  private prepared: PreparedPerformance | undefined;
  private pending = false;
  private disposed = false;
  private unsubscribe: () => void;
  private readonly unsubscribePerformance: () => void;
  private readonly performance: PerformanceMonitor;
  private readonly ownsPerformance: boolean;
  private readonly runtime: RuntimeMonitor;
  private readonly ownsRuntime: boolean;
  private readonly unsubscribeRuntime: () => void;
  private stopRuntimeTick: (() => void) | undefined;
  private preparedRuntime: PreparedRuntime | undefined;
  private running = false;
  private runtimeFresh = false;
  private activeModel: ModelRef | undefined;
  private discountTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    private readonly source: UsageSource,
    subscribe: Subscribe,
    private readonly publish: (state: UsageState) => void,
    private readonly delay = 80,
    private readonly retryDelay = 3_000,
    private readonly performanceDelay = 100,
    performance?: PerformanceMonitor,
    private readonly detailed = false,
    runtime?: RuntimeMonitor,
    /** Resolved per refresh so edits to the custom pricing file apply without a restart. */
    private readonly customPricing?: (() => CustomPricing | undefined) | undefined,
  ) {
    this.ownsPerformance = performance === undefined;
    this.performance = performance ?? new PerformanceMonitor(subscribe, { active: source.active });
    this.unsubscribePerformance = this.performance.listen(sessionID => {
      if (this.sessions.has(sessionID)) this.refreshPerformance();
    });
    this.ownsRuntime = runtime === undefined;
    this.runtime = runtime ?? new RuntimeMonitor(subscribe);
    this.unsubscribeRuntime = this.runtime.listen(sessionID => {
      if (!sessionID || sessionID === this.sessionID) this.refreshRuntime();
    });
    this.unsubscribe = subscribe(event => {
      const data = (event.data && typeof event.data === "object" ? event.data : {}) as { sessionID?: string; parentID?: string };
      if (globalEvents.has(event.type)) {
        if (["server.connected", "location.shutdown", "global.disposed"].includes(event.type)) {
          this.runtimeFresh = false;
          this.stopRuntime();
        }
        return this.refresh();
      }
      if (!sessionEvents.has(event.type) && !(this.running && data.sessionID === this.sessionID && runtimeEvents.has(event.type))) return;
      if (event.type === "session.created") {
        if (data.sessionID && data.parentID && (this.sessions.has(data.parentID) || data.parentID === this.sessionID)) {
          this.sessions.add(data.sessionID); // Stream updates can precede discovery.
          this.schedule(false);
        } else if (data.sessionID === this.sessionID) this.schedule(false);
        return;
      }
      const related = data.sessionID === this.sessionID || !!(data.sessionID && this.sessions.has(data.sessionID));
      if (!related) return;
      if (event.type === "session.deleted" && data.sessionID) this.sessions.delete(data.sessionID);
      if (data.sessionID) this.changed.add(data.sessionID);
      this.schedule(event.type === "session.moved");
    });
  }

  select(sessionID: string) {
    if (this.disposed || sessionID === this.sessionID) return;
    this.generation++;
    this.request?.abort();
    this.request = undefined;
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    clearTimeout(this.performanceTimer);
    clearTimeout(this.discountTimer);
    this.stopRuntime();
    this.timer = undefined;
    this.performanceTimer = undefined;
    this.discountTimer = undefined;
    this.activeModel = undefined;
    this.pending = false;
    this.snapshot = undefined;
    this.prepared = undefined;
    this.preparedRuntime = undefined;
    this.running = this.runtimeFresh = false;
    this.sessions.clear();
    this.changed.clear();
    this.fullScan = true;
    this.sessionID = sessionID;
    this.update({ status: "loading", runtime: { status: "loading" } });
    void this.run();
  }

  refresh() {
    this.schedule(true);
  }

  /** The TUI supplies the viewed session's reactive native status, never its children's status. */
  setRunning(running: boolean) {
    if (this.disposed || running === this.running) return;
    this.running = running;
    this.refreshRuntime();
    // Read once at activity transitions, not on clock ticks or text deltas.
    if (this.sessionID) this.changed.add(this.sessionID);
    this.schedule(false);
  }

  private schedule(full: boolean) {
    if (this.disposed || !this.sessionID) return;
    if (full) this.fullScan = true;
    clearTimeout(this.retry);
    if (this.request) { this.pending = true; return; }
    // Fixed window, rather than resetting on every event: streams cannot starve refreshes.
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = undefined; void this.run(); }, this.delay);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    this.request?.abort();
    clearTimeout(this.timer);
    clearTimeout(this.retry);
    clearTimeout(this.performanceTimer);
    clearTimeout(this.discountTimer);
    this.stopRuntime();
    this.unsubscribeRuntime();
    this.unsubscribePerformance();
    this.unsubscribe();
    if (this.ownsPerformance) this.performance.dispose();
    if (this.ownsRuntime) this.runtime.dispose();
  }

  private update(state: UsageState) { this.state = state; this.publish(state); }

  /**
   * The discount row depends on the wall clock, not on new messages. When the
   * next factor change is known, re-resolve exactly then so the sidebar does not
   * keep showing an expired period until the next unrelated event. The timer is
   * clamped because a far-future boundary can exceed the setTimeout limit.
   */
  private scheduleDiscount() {
    clearTimeout(this.discountTimer);
    this.discountTimer = undefined;
    const next = this.state.discount?.nextAt;
    if (this.disposed || next === undefined) return;
    const delay = Math.min(MAX_DISCOUNT_TIMER, Math.max(0, next - Date.now()) + 50);
    this.discountTimer = setTimeout(() => {
      this.discountTimer = undefined;
      if (this.disposed || this.state.status !== "ready" || !this.activeModel) return;
      this.refreshDiscount();
    }, delay);
  }

  /** Re-resolve the discount row without reading history or calling the API. */
  private refreshDiscount() {
    if (this.disposed || this.state.status !== "ready" || !this.activeModel) return;
    const custom = this.customPricing?.();
    const resolved = customDiscountStatus(custom, this.activeModel, Date.now());
    const next = resolved && (!isNeutralFactors(resolved.factors) || resolved.nextAt !== undefined || resolved.active.length)
      ? resolved : undefined;
    if (next === undefined) {
      if (this.state.discount !== undefined) {
        const { discount: _discount, ...rest } = this.state;
        this.update(rest);
      }
      return;
    }
    // Republish only when something visible changed; the timer target always
    // moves forward even when the rendered line stays identical.
    if (discountSignature(next) !== discountSignature(this.state.discount)) {
      this.update({ ...this.state, discount: next });
    } else {
      this.state = { ...this.state, discount: next };
    }
    this.scheduleDiscount();
  }

  private stopRuntime() { this.stopRuntimeTick?.(); this.stopRuntimeTick = undefined; }

  private runtimeSummary(now = this.runtime.now()): RuntimeSummary | undefined {
    const prepared = this.preparedRuntime;
    if (!prepared) return undefined;
    return this.running && this.runtimeFresh && this.sessionID && prepared.turn
      && this.runtime.canEstimate(this.sessionID, prepared.turn.messageID)
      ? projectRuntime(prepared, now) : prepared.summary;
  }

  private refreshRuntime(now = this.runtime.now()) {
    if (this.disposed || this.state.status !== "ready") { this.stopRuntime(); return; }
    const runtime = this.runtimeSummary(now);
    if (runtime?.estimatedMilliseconds === undefined) {
      // Freeze the last projection until a fresh snapshot can replace it with
      // native completion metadata, rather than briefly showing the old subtotal.
      this.stopRuntime();
      return;
    }
    this.stopRuntimeTick ??= this.runtime.tick(time => this.refreshRuntime(time));
    if (runtime.estimatedMilliseconds !== this.state.runtime?.estimatedMilliseconds) this.update({ ...this.state, runtime });
  }

  private refreshPerformance() {
    if (this.disposed || !this.snapshot || this.performanceTimer) return;
    this.performanceTimer = setTimeout(() => {
      this.performanceTimer = undefined;
      if (this.disposed || !this.snapshot || !this.state.summary) return;
      if (this.prepared) this.update({ ...this.state, performance: this.performance.summaryPrepared(this.prepared, this.sessions) });
    }, this.performanceDelay);
  }

  private async run() {
    if (this.disposed || !this.sessionID) return;
    const generation = this.generation;
    const request = new AbortController();
    this.request = request;
    const full = this.fullScan;
    const changed = new Set(this.changed);
    this.fullScan = false;
    this.changed.clear();
    try {
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(30_000)]);
      const snapshot = await loadSnapshot(this.source, this.sessionID, signal,
        full ? undefined : this.snapshot, full ? undefined : changed);
      if (this.disposed || generation !== this.generation) return;
      this.snapshot = snapshot;
      const messages = [...uniqueMessages(snapshot)];
      this.sessions = new Set(snapshot.sessions.keys());
      this.performance.reconcile(messages, this.sessions);
      this.prepared = preparePerformance(messages);
      clearTimeout(this.performanceTimer);
      this.performanceTimer = undefined;
      const history = viewedMessages(snapshot);
      const session = snapshot.sessions.get(snapshot.viewedID)!;
      const revertMessageID = session.revert?.messageID;
      const previousRuntime = this.preparedRuntime;
      this.preparedRuntime = prepareRuntime(history, !!session.fork, session.time);
      this.runtimeFresh = true;
      let runtime = this.runtimeSummary()!;
      const estimated = this.state.runtime?.estimatedMilliseconds;
      const turn = this.preparedRuntime.turn, previousTurn = previousRuntime?.turn;
      // A reconnect can finish reading history before its optional clock RPC.
      // Keep the last trusted projection only for the same retained open turn
      // and unchanged historical subtotal. This is not a maximum-value latch:
      // native completion, reverts and replacement histories remain authoritative.
      if (runtime.status === "ready" && runtime.estimatedMilliseconds === undefined && estimated !== undefined
        && turn && previousTurn && turn.started === previousTurn.started
        && runtime.milliseconds !== undefined && previousRuntime?.summary.milliseconds !== undefined
        && runtime.milliseconds - turn.milliseconds === previousRuntime.summary.milliseconds - previousTurn.milliseconds
        && runtime.milliseconds <= estimated && snapshot.messages.get(snapshot.viewedID)?.has(previousTurn.messageID)) {
        runtime = { ...runtime, estimatedMilliseconds: estimated };
      }
      const custom = this.customPricing?.();
      this.activeModel = session.model ?? snapshot.model.ref;
      this.update({
        status: "ready",
        summary: summarize(messages, snapshot.model.catalog, custom),
        context: contextUsage(history, snapshot.model.context, revertMessageID),
        ...(this.detailed ? { details: { request: requestDetails(history, revertMessageID), models: summarizeModels(messages, snapshot.model.catalog, custom), sessionTitle: session.title } } : {}),
        performance: this.performance.summaryPrepared(this.prepared, this.sessions),
        runtime,
        model: snapshot.model.label,
        ...(() => {
          const active = this.activeModel;
          if (!active) return {};
          const discount = customDiscountStatus(custom, active, Date.now());
          return discount && (!isNeutralFactors(discount.factors) || discount.nextAt !== undefined || discount.active.length)
            ? { discount } : {};
        })(),
      });
      this.scheduleDiscount();
      this.refreshRuntime();
      // The server plugin may be absent. An optional RPC must not delay measured usage.
      if (this.detailed && this.source.composition) {
        void this.source.composition(session, AbortSignal.any([request.signal, AbortSignal.timeout(5_000)]))
          .then(sources => {
            if (this.disposed || generation !== this.generation || this.snapshot !== snapshot || this.state.status !== "ready" || !this.state.details) return;
            this.update({ ...this.state, details: { ...this.state.details, sources } });
          })
          .catch(() => {});
      }
    } catch {
      if (this.disposed || generation !== this.generation) return;
      this.fullScan = true;
      this.runtimeFresh = false;
      this.stopRuntime();
      this.update({
        ...this.state, status: this.state.summary ? "stale" : "unavailable",
        runtime: this.state.runtime?.milliseconds === undefined
          ? { status: "unavailable" } : { ...this.state.runtime, status: "stale" },
      });
      this.retry = setTimeout(() => this.schedule(false), this.retryDelay);
    } finally {
      if (generation === this.generation && !this.disposed) {
        this.request = undefined;
        if (this.pending) { this.pending = false; this.schedule(false); }
      }
    }
  }
}
