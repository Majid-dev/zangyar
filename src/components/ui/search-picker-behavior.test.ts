import { describe, expect, it } from "vitest";

import { PICKER_CLOSED, pickerTransition, type PickerEvent, type PickerState } from "./search-picker-behavior";

/** Runs a gesture's events in order, from the closed state. */
function run(events: PickerEvent[], from: PickerState = PICKER_CLOSED) {
  return events.reduce(pickerTransition, from);
}

describe("pickerTransition", () => {
  it("is open after a mouse click, whichever order focus and the press arrive in", () => {
    // The bug this exists for: the field used to open on focus and then close on the
    // click behind it, so the first click did nothing at all. Both orderings of the two
    // events one click produces have to end open.
    expect(run(["open", "press", "click"]).open).toBe(true);
    expect(run(["press", "open", "click"]).open).toBe(true);
    expect(run(["press", "click"]).open).toBe(true);
    expect(run(["open", "click"]).open).toBe(true);
  });

  it("closes on a genuine second click", () => {
    // Open, then click again: the press claims nothing because the list was already
    // open, so the click behind it closes. Without this the field could never be closed
    // by clicking it, because the first click's claim would still be standing.
    const open = run(["press", "click"]);
    expect(open.open).toBe(true);
    expect(run(["press", "click"], open).open).toBe(false);
  });

  it("reopens on a third press after that close", () => {
    const closed = run(["press", "click", "press", "click"]);
    expect(closed.open).toBe(false);
    expect(run(["press", "click"], closed).open).toBe(true);
  });

  it("opens for keyboard focus, and does not leave a claim behind to swallow a later click", () => {
    // Tab onto the field. Nothing clicks it, so the claim stays unspent until the blur
    // that ends the visit throws it away — otherwise it would still be standing when the
    // user came back and clicked, and that click would be read as the completing half of
    // a gesture that ended minutes ago instead of as a request to open.
    expect(run(["open"]).open).toBe(true);
    expect(run(["open"]).claimedByGesture).toBe(true);

    const afterBlur = run(["open", "blur"]);
    expect(afterBlur.claimedByGesture).toBe(false);
    // The blur discards the claim but does not itself close the list; the timer behind it
    // does, which is `close`.
    expect(afterBlur.open).toBe(true);

    // The whole visit, in order: focus opens, blur discards, the timer closes. The click
    // that starts the next visit then opens, exactly as the first one did.
    const afterVisit = run(["open", "blur", "close"]);
    expect(afterVisit).toEqual(PICKER_CLOSED);
    expect(run(["press", "click"], afterVisit).open).toBe(true);
  });

  it("closes on the blur timer and on Escape, leaving nothing behind", () => {
    expect(run(["press", "click", "close"])).toEqual(PICKER_CLOSED);
    expect(run(["open", "close"])).toEqual(PICKER_CLOSED);
  });

  it("opens on typing, which arrives without a pointer gesture", () => {
    expect(run(["open"]).open).toBe(true);
  });
});
