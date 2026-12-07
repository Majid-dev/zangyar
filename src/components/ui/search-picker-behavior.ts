/**
 * The picker's open/closed state machine, kept as a pure function so the rule that made
 * the list need two clicks is a thing with tests rather than a thing with comments.
 *
 * The bug it exists to prevent is a race between two events one gesture produces. A
 * pointer press on the field focuses it and *then* clicks it, and both handlers wanted to
 * write the same piece of state: `focus` opened the list, and the `click` immediately
 * behind it toggled — open and closed inside one gesture, so the list looked unresponsive.
 * The second click then had no focus to change, so its toggle worked, and the field
 * appeared to need two clicks. Only the fields whose surrounding form re-rendered between
 * the two (which is what the manager attendance page did) escaped it, which is why one
 * page looked correct and the rest did not.
 *
 * Two facts have to survive the race:
 *
 * - **Opening is idempotent and claimed.** `focus` and `pointerdown` both ask to open,
 *   either may arrive first, and both must record that *this gesture* opened the list —
 *   so the click behind them is recognised as the completing half of an opening rather
 *   than a request to close. The claim is sticky (a second opening event does not clear
 *   it) precisely so the order of the two does not matter.
 * - **A click that did not open the list still toggles.** Picking an option
 *   deliberately leaves focus on the field, so the next click raises no focus event at
 *   all — the toggle is the only way back to an open list, and it has to keep working.
 *   A press on an already-open list therefore claims nothing, and the click behind it
 *   closes.
 */
export type PickerState = {
  /** Whether the option list is drawn. */
  open: boolean;
  /**
   * Whether an opening event has already happened in the gesture now in progress, and
   * the click behind it has not yet been seen. Claimed by `open`/`press`, spent by `click`.
   */
  claimedByGesture: boolean;
};

export type PickerEvent =
  /** An event that asks for the list to be shown: `focus`, `pointerdown`, or typing. */
  | "open"
  /** A pointer press, which is `open` plus a claim on the click it will produce. */
  | "press"
  /** The click behind a press. Consumes the claim, or toggles when there is none. */
  | "click"
  /** The field lost focus, which discards an unspent claim. */
  | "blur"
  /** The list was closed by choosing, by Escape, or by the blur timer. */
  | "close";

export const PICKER_CLOSED: PickerState = { open: false, claimedByGesture: false };

export function pickerTransition(state: PickerState, event: PickerEvent): PickerState {
  switch (event) {
    case "open":
    case "press": {
      // The claim is `||`-ed rather than assigned so that `focus` and `pointerdown`
      // arriving in either order still leave the click behind them recognised. A press on
      // an already-open list — the second click — reaches here with the claim already
      // spent, so it claims nothing and the click toggles as it should.
      return { open: true, claimedByGesture: state.claimedByGesture || !state.open };
    }
    case "click": {
      if (state.claimedByGesture) return { open: state.open, claimedByGesture: false };
      return { open: !state.open, claimedByGesture: false };
    }
    case "blur":
      return { open: state.open, claimedByGesture: false };
    case "close":
      return PICKER_CLOSED;
  }
}
