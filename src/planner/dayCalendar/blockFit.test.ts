import { describe, expect, it } from "vitest";
import { calendarBlockWidth, fitBlockActions, type BlockActionId } from "./blockFit";

/** Every button a placed one-off task can have, in the order they are drawn. */
const TASK: BlockActionId[] = ["break", "play", "complete", "repeat", "back", "delete", "edit"];
const RECURRING: BlockActionId[] = ["break", "play", "complete", "repeat", "delete", "edit"];
const EVENT: BlockActionId[] = ["repeat", "delete", "edit"];

describe("fitBlockActions", () => {
  it("shows everything, the break's time included, when there is room", () => {
    expect(fitBlockActions(800, TASK)).toEqual({ showBreakTime: true, stacked: false, inline: TASK, menu: [] });
  });

  it("drops the break's time before anything else", () => {
    expect(fitBlockActions(590, TASK)).toEqual({ showBreakTime: false, stacked: false, inline: TASK, menu: [] });
  });

  it("then puts the name over the time, still with every button", () => {
    expect(fitBlockActions(380, TASK)).toEqual({ showBreakTime: false, stacked: true, inline: TASK, menu: [] });
  });

  it("moves what still does not fit into the menu, least used first", () => {
    const fit = fitBlockActions(202, TASK);
    expect(fit.inline).toEqual(["break", "play", "complete"]);
    expect(fit.menu).toEqual(["repeat", "back", "delete", "edit"]);
  });

  it("keeps the break and Play on the smallest phone", () => {
    const fit = fitBlockActions(172, RECURRING);
    expect(fit.inline).toEqual(["break", "play"]);
    expect(fit.menu).toEqual(["complete", "repeat", "delete", "edit"]);
  });

  it("does not use the menu for an event whose few buttons fit", () => {
    expect(fitBlockActions(172, EVENT)).toEqual({ showBreakTime: false, stacked: true, inline: EVENT, menu: [] });
  });

  it("keeps only Play beside the menu when two blocks share a phone's width", () => {
    const fit = fitBlockActions(113, TASK);
    expect(fit.inline).toEqual(["play"]);
    expect(fit.menu).toEqual(["break", "complete", "repeat", "back", "delete", "edit"]);
  });

  it("puts every button in the menu when even Play would squeeze out the name", () => {
    expect(fitBlockActions(80, TASK)).toMatchObject({ inline: [], menu: TASK });
  });

  it("never loses a button or shows it twice, at any width", () => {
    for (const actions of [TASK, RECURRING, EVENT]) {
      for (let width = 40; width <= 900; width += 1) {
        const fit = fitBlockActions(width, actions);
        expect([...fit.inline, ...fit.menu].sort()).toEqual([...actions].sort());
        expect(fit.menu, `a menu of one at ${width}`).not.toHaveLength(1);
      }
    }
  });

  it("shows everything until the calendar has been measured", () => {
    expect(fitBlockActions(null, TASK)).toMatchObject({ showBreakTime: true, stacked: false, menu: [] });
  });
});

describe("calendarBlockWidth", () => {
  it("is the grid less its side margins for a block on its own", () => {
    expect(calendarBlockWidth(400, 1)).toBe(376);
  });

  it("is one lane of the grid for a block that shares the width", () => {
    expect(calendarBlockWidth(400, 2)).toBeCloseTo(186);
  });

  it("is unknown until the grid has been measured", () => {
    expect(calendarBlockWidth(null, 1)).toBeNull();
  });
});
