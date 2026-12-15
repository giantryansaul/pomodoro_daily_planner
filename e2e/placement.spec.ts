import { expect, test, type Page } from "@playwright/test";
import {
  addEvent,
  addTaskToList,
  blockTimeRange,
  calendarBlocks,
  dayCalendar,
  dragTaskOver,
  openApp,
  reloadApp,
  taskRow,
} from "./support/app";

async function startTimes(page: Page, title: string): Promise<string[]> {
  const starts: string[] = [];
  for (const block of await calendarBlocks(page, title).all()) starts.push((await blockTimeRange(block)).start);
  return starts;
}

test.describe("placing tasks on the calendar", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("a task added from the list is marked as not on the calendar", async ({ page }) => {
    await addTaskToList(page, { title: "Write report", pomodoros: 2 });
    await expect(taskRow(page, "Write report")).toContainText("Not on calendar");
    await expect(calendarBlocks(page, "Write report")).toHaveCount(0);
  });

  test("dragging a task onto the calendar places its pomodoros back to back", async ({ page }) => {
    await addTaskToList(page, { title: "Write report", pomodoros: 2 });
    await dragTaskOver(page, "Write report", "10:05");
    await page.mouse.up();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(2);
    expect(await startTimes(page, "Write report")).toEqual(["10:05 AM", "10:35 AM"]);
    await expect(taskRow(page, "Write report")).not.toContainText("on calendar");
  });

  test("pomodoros that would overlap an event go after it, and the preview shows that first", async ({ page }) => {
    await addEvent(page, { title: "Standup", start: "10:30", end: "11:00" });
    await addTaskToList(page, { title: "Write report", pomodoros: 3 });

    await dragTaskOver(page, "Write report", "10:00");
    const calendar = dayCalendar(page);
    for (const range of ["10:00 AM - 10:25 AM", "11:00 AM - 11:25 AM", "11:30 AM - 11:55 AM"]) {
      await expect(calendar.getByText(range, { exact: true })).toBeVisible();
    }
    await expect(calendarBlocks(page, "Write report")).toHaveCount(0);

    await page.mouse.up();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(3);
    expect(await startTimes(page, "Write report")).toEqual(["10:00 AM", "11:00 AM", "11:30 AM"]);
  });

  test("Escape cancels a drag and places nothing", async ({ page }) => {
    await addTaskToList(page, { title: "Write report" });
    await dragTaskOver(page, "Write report", "10:00");
    await page.keyboard.press("Escape");
    await page.mouse.up();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(0);
    await expect(taskRow(page, "Write report")).toContainText("Not on calendar");
  });

  test("the next open slot names the next task and places it with a click", async ({ page }) => {
    const band = dayCalendar(page).getByRole("button", { name: /Write report/ });
    await expect(page.locator(".calendar-next-slot")).toHaveCount(0);
    await addTaskToList(page, { title: "Write report" });
    await band.click();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(1);
    expect((await blockTimeRange(calendarBlocks(page, "Write report"))).startMin).toBeGreaterThanOrEqual(9 * 60);
    await expect(page.locator(".calendar-next-slot")).toHaveCount(0);
  });

  test("Back to list takes a task off the calendar but keeps it", async ({ page }) => {
    await addTaskToList(page, { title: "Write report", pomodoros: 2 });
    await dragTaskOver(page, "Write report", "10:00");
    await page.mouse.up();
    await calendarBlocks(page, "Write report").first().getByRole("button", { name: "Back to list" }).click();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(0);
    await expect(taskRow(page, "Write report")).toContainText("Not on calendar");
  });

  test("adding an event over a placed task does not move the task", async ({ page }) => {
    await addTaskToList(page, { title: "Write report" });
    await dragTaskOver(page, "Write report", "10:30");
    await page.mouse.up();
    await addEvent(page, { title: "Standup", start: "10:00", end: "11:00" });
    expect(await startTimes(page, "Write report")).toEqual(["10:30 AM"]);
    await expect(page.getByRole("alert")).toContainText("Write report");
  });

  test("placements survive a reload", async ({ page }) => {
    await addTaskToList(page, { title: "Write report", pomodoros: 2 });
    await dragTaskOver(page, "Write report", "10:00");
    await page.mouse.up();
    await reloadApp(page);
    await expect(calendarBlocks(page, "Write report")).toHaveCount(2);
    expect(await startTimes(page, "Write report")).toEqual(["10:00 AM", "10:30 AM"]);
  });
});
