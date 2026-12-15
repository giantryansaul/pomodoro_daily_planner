import { expect, test } from "@playwright/test";
import { addEvent, addTask, blockTimeRange, calendarBlocks, openApp } from "./support/app";

/** Moves "Design review" on top of the "Write report" session by editing its times on the calendar. */
async function makeOverlap(page: import("@playwright/test").Page): Promise<void> {
  await addTask(page, { title: "Write report", at: "15:00" });
  await addEvent(page, { title: "Design review", start: "16:00", end: "17:00" });
  await calendarBlocks(page, "Design review").getByRole("button", { name: "Edit Design review" }).click();
  await page.getByLabel("Timeline start time").fill("15:00");
  await page.getByLabel("Timeline end time").fill("16:00");
  await page.getByRole("button", { name: "Save timeline label" }).click();
}

test.describe("timeline conflicts", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("a plan with no overlaps shows no conflict banner", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00" });
    await addEvent(page, { title: "Design review", start: "16:00", end: "17:00" });
    await expect(page.getByRole("alert")).toHaveCount(0);
  });

  test("overlapping blocks raise a banner that names the clash", async ({ page }) => {
    await makeOverlap(page);
    const banner = page.getByRole("alert");
    await expect(banner).toContainText("timeline conflict");
    await expect(banner).toContainText("Write report");
    await expect(banner).toContainText("Design review");
  });

  test("both clashing blocks are marked on the calendar", async ({ page }) => {
    await makeOverlap(page);
    await expect(calendarBlocks(page, "Write report")).toContainClass("calendar-block-conflict");
    await expect(calendarBlocks(page, "Design review")).toContainClass("calendar-block-conflict");
  });

  test("a clash is left for the person to fix, and clears once the event moves away", async ({ page }) => {
    await makeOverlap(page);
    await expect(page.getByRole("alert")).toBeVisible();
    expect((await blockTimeRange(calendarBlocks(page, "Write report"))).start).toBe("03:00 PM");

    await calendarBlocks(page, "Design review").getByRole("button", { name: "Edit Design review" }).click();
    await page.getByLabel("Timeline start time").fill("16:00");
    await page.getByLabel("Timeline end time").fill("17:00");
    await page.getByRole("button", { name: "Save timeline label" }).click();
    await expect(page.getByRole("alert")).toHaveCount(0);
    expect((await blockTimeRange(calendarBlocks(page, "Write report"))).start).toBe("03:00 PM");
  });
});
