import { expect, test } from "@playwright/test";
import { addEvent, addTask, blockTimeRange, calendarBlocks, dayCalendar, eventRow, hoverEmptySlot, openApp, type TimeRange } from "./support/app";

test.describe("events", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("adding an event lists it with its time range and shows it on the calendar", async ({ page }) => {
    await addEvent(page, { title: "Design review", start: "13:30", end: "14:30" });
    await expect(eventRow(page, "Design review")).toContainText("1:30 PM–2:30 PM");
    const range = await blockTimeRange(calendarBlocks(page, "Design review"));
    expect([range.start, range.end]).toEqual(["01:30 PM", "02:30 PM"]);
  });

  test("a new event defaults to thirty minutes from the slot that was hovered", async ({ page }) => {
    await hoverEmptySlot(page, "15:00");
    await dayCalendar(page).getByRole("button", { name: "Add event" }).click();
    const dialog = page.getByRole("dialog", { name: "Add calendar event" });
    await expect(dialog.getByLabel("Event start")).toHaveValue("15:00");
    await expect(dialog.getByLabel("Event end")).toHaveValue("15:30");
  });

  test("cancelling the event dialog adds nothing", async ({ page }) => {
    await hoverEmptySlot(page, "15:00");
    await dayCalendar(page).getByRole("button", { name: "Add event" }).click();
    const dialog = page.getByRole("dialog", { name: "Add calendar event" });
    await dialog.getByLabel("Title").fill("Never mind");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(eventRow(page, "Never mind")).toHaveCount(0);
  });

  test("tasks added after an event are scheduled around it", async ({ page }) => {
    await addEvent(page, { title: "Design review", start: "15:30", end: "16:30" });
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 3 });

    const event = await blockTimeRange(calendarBlocks(page, "Design review"));
    const sessions = calendarBlocks(page, "Write report");
    await expect(sessions).toHaveCount(3);
    const ranges: TimeRange[] = [];
    for (const session of await sessions.all()) ranges.push(await blockTimeRange(session));
    for (const range of ranges) {
      const overlaps = range.startMin < event.endMin && event.startMin < range.endMin;
      expect(overlaps, `${range.start} - ${range.end} overlaps the event`).toBe(false);
    }
  });

  test("editing an event's times on the calendar moves it there", async ({ page }) => {
    await addEvent(page, { title: "Design review", start: "15:00", end: "16:00" });
    await calendarBlocks(page, "Design review").getByRole("button", { name: "Edit Design review" }).click();
    await page.getByLabel("Timeline start time").fill("16:00");
    await page.getByLabel("Timeline end time").fill("17:00");
    await page.getByRole("button", { name: "Save timeline label" }).click();
    const range = await blockTimeRange(calendarBlocks(page, "Design review"));
    expect([range.start, range.end]).toEqual(["04:00 PM", "05:00 PM"]);
  });

  test("editing an event's times on the calendar also updates the Calendar events list", async ({ page }) => {
    await addEvent(page, { title: "Design review", start: "15:00", end: "16:00" });
    await calendarBlocks(page, "Design review").getByRole("button", { name: "Edit Design review" }).click();
    await page.getByLabel("Timeline start time").fill("16:00");
    await page.getByLabel("Timeline end time").fill("17:00");
    await page.getByRole("button", { name: "Save timeline label" }).click();
    await expect(eventRow(page, "Design review")).toContainText("4:00 PM–5:00 PM");
  });

  test("editing a recurring event's times on the calendar also updates the Calendar events list", async ({ page }) => {
    await calendarBlocks(page, "Lunch").getByRole("button", { name: "Edit Lunch" }).click();
    await page.getByLabel("Timeline start time").fill("13:00");
    await page.getByLabel("Timeline end time").fill("14:00");
    await page.getByRole("button", { name: "Save timeline label" }).click();
    await expect(eventRow(page, "Lunch")).toContainText("1:00 PM–2:00 PM");
  });

  test("removing an event from the list removes it from the calendar", async ({ page }) => {
    await addEvent(page, { title: "Design review", start: "15:00", end: "16:00" });
    await eventRow(page, "Design review").getByRole("button", { name: "Remove event from calendar" }).click();
    await expect(eventRow(page, "Design review")).toHaveCount(0);
    await expect(calendarBlocks(page, "Design review")).toHaveCount(0);
  });

  test("removing an event from the calendar removes it from the list", async ({ page }) => {
    await addEvent(page, { title: "Design review", start: "15:00", end: "16:00" });
    await calendarBlocks(page, "Design review").getByRole("button", { name: "Remove from calendar" }).click();
    await expect(calendarBlocks(page, "Design review")).toHaveCount(0);
    await expect(eventRow(page, "Design review")).toHaveCount(0);
  });

  test("make recurring turns an event into a recurring one, and stop repeating turns it back", async ({ page }) => {
    await addEvent(page, { title: "Design review", start: "15:00", end: "16:00" });
    await eventRow(page, "Design review").getByRole("button", { name: "Make recurring" }).click();
    const stopRepeating = eventRow(page, "Design review").getByRole("button", { name: "Stop repeating" });
    await expect(stopRepeating).toHaveAttribute("aria-pressed", "true");
    await expect(eventRow(page, "Design review")).toContainText("3:00 PM–4:00 PM");

    await stopRepeating.click();
    await expect(eventRow(page, "Design review").getByRole("button", { name: "Make recurring" })).toBeVisible();
  });
});
