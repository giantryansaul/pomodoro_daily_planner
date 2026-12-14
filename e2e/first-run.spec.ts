import { expect, test } from "@playwright/test";
import { calendarBlocks, openApp, taskRow, eventRow, timerCard } from "./support/app";

test.describe("first run", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("shows the frozen date and weekday", async ({ page }) => {
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("June 15, 2026");
    await expect(page.getByText("Monday", { exact: true })).toBeVisible();
  });

  test("lists the four default recurring items", async ({ page }) => {
    await expect(taskRow(page, "Inbox zero")).toBeVisible();
    await expect(taskRow(page, "Read technical post")).toBeVisible();
    await expect(taskRow(page, "Exercise")).toBeVisible();
    await expect(eventRow(page, "Lunch")).toBeVisible();
  });

  test("generates a timeline on first load", async ({ page }) => {
    await expect(calendarBlocks(page, "Inbox zero")).not.toHaveCount(0);
    await expect(calendarBlocks(page, "Lunch")).toHaveCount(1);
  });

  test("timer starts idle on the first runnable block", async ({ page }) => {
    const timer = timerCard(page);
    await expect(timer).toContainText("State: idle");
    await expect(timer).toContainText("25:00");
    await expect(timer.getByRole("button", { name: "Start timer" })).toBeEnabled();
    await expect(timer.getByRole("button", { name: "Pause timer" })).toBeDisabled();
  });
});
