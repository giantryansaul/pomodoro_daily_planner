export type BlockActionId = "break" | "play" | "complete" | "repeat" | "back" | "delete" | "edit";

export type BlockFit = {
  /** Whether the break's start time is printed beside its button. */
  showBreakTime: boolean;
  /** Name over time with smaller buttons, instead of everything on one line. */
  stacked: boolean;
  /** Buttons drawn on the block, in the order they were given. */
  inline: BlockActionId[];
  /** Buttons behind the block's "More actions" button, in the order they were given. */
  menu: BlockActionId[];
};

/** Who keeps a place on the block when there is not room for every button. */
const PRIORITY: BlockActionId[] = ["play", "break", "complete", "edit", "repeat", "back", "delete"];

// Sizes in px, matching `.calendar-block` and `.calendar-block-narrow` in index.css.
const ONE_LINE_FRAME = 23;
const ONE_LINE_TIME_AND_NAME = 262;
const ONE_LINE_BUTTON = 38.4;
const ONE_LINE_BREAK_BUTTON = 47;
const BREAK_TIME = 67;
const STACKED_FRAME = 15.6;
const STACKED_BUTTON = 27.2;
/** Least width a stacked name should get before buttons give way to it. */
const STACKED_NAME = 60;
const STACKED_NAME_SHARE = 0.35;
/** What the name may shrink to so that one button can stay beside the menu. */
const STACKED_NAME_SMALLEST = 40;

/** Width of a calendar block on a grid this wide; see `calendarItemStyle` for the lanes. */
export function calendarBlockWidth(gridWidth: number | null, laneCount: number): number | null {
  if (gridWidth === null) return null;
  if (laneCount === 1) return gridWidth - 24;
  return (gridWidth * (100 - (laneCount - 1))) / laneCount / 100 - 12;
}

/**
 * Fits a block's buttons to its width. As room runs out, first the break loses its time, then the name goes over
 * the time, then buttons move into the menu.
 */
export function fitBlockActions(blockWidth: number | null, actions: BlockActionId[]): BlockFit {
  if (blockWidth === null) return { showBreakTime: true, stacked: false, inline: actions, menu: [] };

  const hasBreak = actions.includes("break");
  const oneLine =
    ONE_LINE_FRAME
    + ONE_LINE_TIME_AND_NAME
    + (hasBreak ? ONE_LINE_BREAK_BUTTON + (actions.length - 1) * ONE_LINE_BUTTON : actions.length * ONE_LINE_BUTTON);
  if (blockWidth >= oneLine) {
    return { showBreakTime: hasBreak && blockWidth >= oneLine + BREAK_TIME, stacked: false, inline: actions, menu: [] };
  }

  const placesBeside = (nameWidth: number) => Math.floor((blockWidth - STACKED_FRAME - nameWidth) / STACKED_BUTTON);
  let places = placesBeside(Math.max(STACKED_NAME, blockWidth * STACKED_NAME_SHARE));
  if (places < 2) places = Math.min(2, placesBeside(STACKED_NAME_SMALLEST));

  // A menu holding a single button would take the same place as the button itself.
  if (actions.length <= Math.max(1, places)) {
    return { showBreakTime: false, stacked: true, inline: actions, menu: [] };
  }
  const kept = PRIORITY.filter((id) => actions.includes(id)).slice(0, Math.max(0, places - 1));
  return {
    showBreakTime: false,
    stacked: true,
    inline: actions.filter((id) => kept.includes(id)),
    menu: actions.filter((id) => !kept.includes(id)),
  };
}
