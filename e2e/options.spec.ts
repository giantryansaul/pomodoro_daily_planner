import { expect, test } from "@playwright/test";
import { addEvent, addTask, advance, eventRow, openApp, openOptions, reloadApp, taskRow, timerCard } from "./support/app";

test.describe("options menu", () => {
  test("first run follows the system colour preference", async ({ page }) => {
    await openApp(page, { colorScheme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  });

  for (const theme of ["Light", "Dark", "Paper"] as const) {
    test(`choosing the ${theme} theme applies it and survives a reload`, async ({ page }) => {
      await openApp(page, { colorScheme: theme === "Light" ? "dark" : "light" });
      const panel = await openOptions(page);
      await panel.getByLabel(theme).check();
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
      await reloadApp(page);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme.toLowerCase());
    });
  }

  test("the panel closes on Escape and on a click outside", async ({ page }) => {
    await openApp(page);
    const panel = await openOptions(page);
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await openOptions(page);
    await page.getByRole("heading", { level: 1 }).click();
    await expect(panel).toBeHidden();
  });

  test("reset day clears completions and timer progress but keeps tasks", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "15:00" });
    await taskRow(page, "Exercise").getByRole("button", { name: "Complete" }).click();
    await expect(taskRow(page, "Exercise").getByRole("button", { name: "Undo" })).toBeVisible();
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await expect(timerCard(page)).toContainText("24:00");

    const panel = await openOptions(page);
    page.once("dialog", (dialog) => void dialog.accept());
    await panel.getByRole("button", { name: "Reset day" }).click();

    await expect(taskRow(page, "Exercise").getByRole("button", { name: "Complete" })).toBeVisible();
    await expect(taskRow(page, "Write report")).toBeVisible();
    await expect(timerCard(page)).toContainText("25:00");
    await expect(timerCard(page)).not.toContainText("State: running");
  });

  test("clear day removes one-off tasks and events and keeps recurring items", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "15:00" });
    await addEvent(page, { title: "Standup", start: "16:00", end: "16:30" });

    const panel = await openOptions(page);
    page.once("dialog", (dialog) => void dialog.accept());
    await panel.getByRole("button", { name: "Clear day" }).click();

    await expect(taskRow(page, "Write report")).toHaveCount(0);
    await expect(eventRow(page, "Standup")).toHaveCount(0);
    await expect(taskRow(page, "Inbox zero")).toBeVisible();
    await expect(eventRow(page, "Lunch")).toBeVisible();
  });

  test("declining the clear day confirmation changes nothing", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "15:00" });
    const panel = await openOptions(page);
    page.once("dialog", (dialog) => void dialog.dismiss());
    await panel.getByRole("button", { name: "Clear day" }).click();
    await expect(taskRow(page, "Write report")).toBeVisible();
  });
});
