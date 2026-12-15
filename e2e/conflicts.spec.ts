import { expect, test, type Page } from "@playwright/test";
import { addEvent, addTask, blockTimeRange, calendarBlocks, openApp, reloadApp, taskRow } from "./support/app";

/** Puts a calendar block at new times through its edit row. Pomodoros have a start only. */
async function editTimes(page: Page, label: string, start: string, end?: string): Promise<void> {
  await calendarBlocks(page, label).getByRole("button", { name: `Edit ${label}` }).click();
  await page.getByLabel("Timeline start time").fill(start);
  if (end) await page.getByLabel("Timeline end time").fill(end);
  await page.getByRole("button", { name: "Save timeline label" }).click();
}

/** Moves "Design review" on top of the "Write report" session by editing its times on the calendar. */
async function makeOverlap(page: Page): Promise<void> {
  await addTask(page, { title: "Write report", at: "15:00" });
  await addEvent(page, { title: "Design review", start: "16:00", end: "17:00" });
  await editTimes(page, "Design review", "15:00", "16:00");
}

const notice = (page: Page) => page.getByRole("alert");

test.describe("overlapping tasks", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("a plan with no overlaps shows no message", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00" });
    await addEvent(page, { title: "Design review", start: "16:00", end: "17:00" });
    await expect(notice(page)).toHaveCount(0);
  });

  test("the message says which tasks overlap", async ({ page }) => {
    await makeOverlap(page);
    await expect(notice(page)).toContainText("Overlapping tasks");
    await expect(notice(page).getByRole("listitem")).toHaveText(/Write report overlaps Design review/);
    await expect(notice(page)).not.toContainText("conflict");
  });

  test("every overlapping block has a red outline, recurring tasks and the active one included", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00" });
    await editTimes(page, "Exercise", "15:15");
    await calendarBlocks(page, "Write report").getByRole("button", { name: "Play Write report" }).click();
    const danger = "rgb(220, 38, 38)";
    for (const label of ["Write report", "Exercise"]) {
      await expect(calendarBlocks(page, label)).toContainClass("calendar-block-conflict");
      await expect(calendarBlocks(page, label)).toHaveCSS("outline-color", danger);
    }
    await expect(calendarBlocks(page, "Lunch")).not.toContainClass("calendar-block-conflict");
  });

  test("side by side, the break is one button and the buttons stay off the task's name", async ({ page }) => {
    await makeOverlap(page);
    const block = calendarBlocks(page, "Write report");
    const playBreak = block.getByRole("button", { name: "Play break" });
    await expect(playBreak).toBeVisible();
    await expect(block.getByText("03:25 PM", { exact: true })).toHaveCount(0);

    const name = await block.getByText("Write report", { exact: true }).boundingBox();
    const firstButton = await playBreak.boundingBox();
    if (!name || !firstButton) throw new Error("The task name or the break button is not visible");
    expect(name.width).toBeGreaterThan(40);
    expect(name.x + name.width).toBeLessThanOrEqual(firstButton.x);
  });

  test("on a small screen an overlapping task still shows its name", async ({ page }) => {
    await makeOverlap(page);
    await page.setViewportSize({ width: 420, height: 800 });
    const block = calendarBlocks(page, "Write report");
    const name = await block.getByText("Write report", { exact: true }).boundingBox();
    const play = await block.getByRole("button", { name: "Play Write report" }).boundingBox();
    if (!name || !play) throw new Error("The task name or Play is not visible");
    expect(name.width).toBeGreaterThan(40);
    expect(name.x + name.width).toBeLessThanOrEqual(play.x);
  });

  test("moving a task takes it to the next free time and clears the overlap", async ({ page }) => {
    await makeOverlap(page);
    await notice(page).getByRole("button", { name: "Move Write report to 04:00 PM" }).click();
    await expect(notice(page)).toHaveCount(0);
    expect((await blockTimeRange(calendarBlocks(page, "Write report"))).start).toBe("04:00 PM");
    expect((await blockTimeRange(calendarBlocks(page, "Design review"))).start).toBe("03:00 PM");

    await reloadApp(page);
    expect((await blockTimeRange(calendarBlocks(page, "Write report"))).start).toBe("04:00 PM");
  });

  test("removing a task takes it off the calendar but keeps it in the list", async ({ page }) => {
    await makeOverlap(page);
    await notice(page).getByRole("button", { name: "Remove Write report from calendar" }).click();
    await expect(notice(page)).toHaveCount(0);
    await expect(calendarBlocks(page, "Write report")).toHaveCount(0);
    await expect(taskRow(page, "Write report")).toContainText("Not on calendar");
  });

  test("a recurring task can be moved but not removed", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00" });
    await editTimes(page, "Exercise", "15:15");
    await expect(notice(page).getByRole("button", { name: "Remove Write report from calendar" })).toBeVisible();
    await expect(notice(page).getByRole("button", { name: "Remove Exercise from calendar" })).toHaveCount(0);
    await notice(page).getByRole("button", { name: /^Move Exercise to/ }).click();
    await expect(notice(page)).toHaveCount(0);
    expect((await blockTimeRange(calendarBlocks(page, "Exercise"))).start).toBe("03:30 PM");
  });

  test("an overlap is left for the person to fix, and clears once the event moves away", async ({ page }) => {
    await makeOverlap(page);
    await expect(notice(page)).toBeVisible();
    expect((await blockTimeRange(calendarBlocks(page, "Write report"))).start).toBe("03:00 PM");

    await editTimes(page, "Design review", "16:00", "17:00");
    await expect(notice(page)).toHaveCount(0);
    expect((await blockTimeRange(calendarBlocks(page, "Write report"))).start).toBe("03:00 PM");
  });
});
