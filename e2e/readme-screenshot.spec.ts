import { mkdirSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import {
  addEvent,
  addTask,
  advance,
  calendarBlocks,
  openApp,
  openOptions,
  taskRow,
  timerCard,
} from "./support/app";

/**
 * Not a product test: this builds a realistic-looking day through the real UI and photographs it
 * for the README. CI publishes the result on every change to main (see .github/workflows/ci.yml).
 */
const OUTPUT_DIR = "test-results/screenshots";

/** The picture is taken nine minutes into a session that starts at 10:00 AM, so the now-line sits inside it. */
const MID_MORNING = new Date("2026-06-15T10:00:00-07:00");

async function buildDemoDay(page: Page): Promise<void> {
  // Events first, so the tasks are planned around them.
  await addEvent(page, { title: "Team standup", start: "09:30", end: "10:00" });
  await addEvent(page, { title: "Design review", start: "14:00", end: "15:00" });
  await addTask(page, { title: "Draft launch post", at: "08:00", pomodoros: 2 });
  await addTask(page, { title: "Review pull requests", at: "10:00", pomodoros: 2 });
  await addTask(page, { title: "Plan next sprint", at: "13:00", pomodoros: 2 });
  await addTask(page, { title: "Update onboarding docs", at: "15:00", pomodoros: 3 });

  // The early morning is already done.
  for (const done of ["Inbox zero", "Read technical post", "Draft launch post"]) {
    await taskRow(page, done).getByRole("button", { name: "Complete" }).click();
    await expect(taskRow(page, done).getByRole("button", { name: "Undo" })).toBeVisible();
  }

  // Mid-morning: nine minutes into the first "Review pull requests" session.
  await calendarBlocks(page, "Review pull requests").first().getByRole("button", { name: "Play Review pull requests" }).click();
  await expect(timerCard(page)).toContainText("Review pull requests 1 of 2");
  await advance(page, 9 * 60 + 18);
  await expect(timerCard(page)).toContainText("15:42");
}

for (const theme of ["light", "dark"] as const) {
  test(`README screenshot (${theme})`, async ({ page }) => {
    await openApp(page, { at: MID_MORNING, colorScheme: theme });
    await buildDemoDay(page);

    const panel = await openOptions(page);
    await panel.getByLabel(theme === "light" ? "Light" : "Dark").check();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

    // Park the pointer and focus away from the calendar so no hover popover or focus ring is in the shot.
    await page.mouse.move(0, 0);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.clock.runFor(200);
    await page.evaluate(() => window.scrollTo(0, 0));

    mkdirSync(OUTPUT_DIR, { recursive: true });
    await page.screenshot({ path: `${OUTPUT_DIR}/pomday-${theme}.png`, animations: "disabled" });
  });
}
