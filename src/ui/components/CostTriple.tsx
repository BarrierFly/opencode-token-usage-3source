import { Show } from "solid-js";
import type { JSX } from "solid-js";
import { costsPartial } from "../../core/usage.js";
import { costAmountSegments } from "../presentation.js";
import type { Costs } from "../../core/types.js";

/**
 * The three-lens cost triple in one `<text>` line. A discounted custom total is
 * followed by its pre-factor amount with a terminal strike-through, so the
 * charged price stays the readable value while the base price remains visible.
 *
 * Segments come from the same formatter the plain-text triple uses. The leading
 * segment updates its text in place; the struck segment is a separate node that
 * only exists while an original price is shown, so it is never reused for a
 * different amount (OpenTUI 0.5 only ever ORs span attributes). The `partial`
 * marker is appended once, matching the plain-text form.
 */
export function CostTriple(props: { costs: Costs }): JSX.Element {
  const segments = () => costAmountSegments(props.costs);
  return (
    <>
      <span>{segments()[0]!.text}</span>
      <Show when={segments()[1]}>{(segment) => (
        <span style={{ strikethrough: true }}>{segment().text}</span>
      )}</Show>
      <Show when={costsPartial(props.costs)}>{" · partial"}</Show>
    </>
  );
}
