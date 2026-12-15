import { expect, test } from "@playwright/test";
import { addEvent, addTask, calendarBlocks, eventRow, openApp, reloadApp, taskRow } from "./support/app";

test.describe("persistence", () => {
  test("tasks, events and their calendar blocks survive a reload", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    await addEvent(page, { title: "Standup", start: "16:00", end: "16:30" });

    await reloadApp(page);

    await expect(taskRow(page, "Write report")).toBeVisible();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(2);
    await expect(eventRow(page, "Standup")).toContainText("4:00 PM–4:30 PM");
    await expect(calendarBlocks(page, "Standup")).toHaveCount(1);
  });

  test("a new browser profile starts from first-run defaults", async ({ page, browser }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "15:00" });

    const fresh = await browser.newContext({ locale: "en-US", timezoneId: "America/Los_Angeles" });
    const freshPage = await fresh.newPage();
    await openApp(freshPage);
    await expect(taskRow(freshPage, "Write report")).toHaveCount(0);
    await expect(taskRow(freshPage, "Inbox zero")).toBeVisible();
    await fresh.close();
  });
});
