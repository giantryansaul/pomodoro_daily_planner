import { expect, test } from "@playwright/test";
import { addTask, blockTimeRange, calendarBlocks, dayCalendar, hoverEmptySlot, openApp, reloadApp, taskRow } from "./support/app";

test.describe("tasks", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("adding a task from an empty slot lists it and schedules one session per pomodoro", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 3 });
    await expect(taskRow(page, "Write report")).toBeVisible();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(3);
    expect((await blockTimeRange(calendarBlocks(page, "Write report").first())).start).toBe("03:00 PM");
  });

  test("a new task defaults to one pomodoro", async ({ page }) => {
    await addTask(page, { title: "Quick fix", at: "15:00" });
    await expect(calendarBlocks(page, "Quick fix")).toHaveCount(1);
  });

  test("cancelling the task dialog adds nothing", async ({ page }) => {
    await hoverEmptySlot(page, "15:00");
    await dayCalendar(page).getByRole("button", { name: "Add task" }).click();
    const dialog = page.getByRole("dialog", { name: "Add task" });
    await dialog.getByLabel("Title").fill("Never mind");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(taskRow(page, "Never mind")).toHaveCount(0);
    await expect(calendarBlocks(page, "Never mind")).toHaveCount(0);
  });

  test("removing a task removes its row and its sessions", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    await taskRow(page, "Write report").getByRole("button", { name: "Remove task" }).click();
    await expect(taskRow(page, "Write report")).toHaveCount(0);
    await expect(calendarBlocks(page, "Write report")).toHaveCount(0);
  });

  test("deleting a task from one of its sessions removes the whole task", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    await calendarBlocks(page, "Write report").first().getByRole("button", { name: "Delete task" }).click();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(0);
    await expect(taskRow(page, "Write report")).toHaveCount(0);
  });

  test("renaming a session from the calendar relabels it there", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00" });
    await calendarBlocks(page, "Write report").getByRole("button", { name: "Edit Write report" }).click();
    await page.getByLabel("Timeline label", { exact: true }).fill("Write final report");
    await page.getByRole("button", { name: "Save timeline label" }).click();
    await expect(calendarBlocks(page, "Write final report")).toHaveCount(1);
    await expect(calendarBlocks(page, "Write report")).toHaveCount(0);
  });

  test("renaming a session from the calendar also renames the task in Today's Tasks", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00" });
    await calendarBlocks(page, "Write report").getByRole("button", { name: "Edit Write report" }).click();
    await page.getByLabel("Timeline label", { exact: true }).fill("Write final report");
    await page.getByRole("button", { name: "Save timeline label" }).click();
    await expect(taskRow(page, "Write final report")).toBeVisible();
  });

  test("renaming a recurring session from the calendar also renames it in Today's Tasks", async ({ page }) => {
    await calendarBlocks(page, "Exercise").getByRole("button", { name: "Edit Exercise" }).click();
    await page.getByLabel("Timeline label", { exact: true }).fill("Morning run");
    await page.getByRole("button", { name: "Save timeline label" }).click();
    await expect(taskRow(page, "Morning run")).toBeVisible();
    await expect(taskRow(page, "Exercise")).toHaveCount(0);
  });

  test("cancelling a calendar edit keeps the old label", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00" });
    await calendarBlocks(page, "Write report").getByRole("button", { name: "Edit Write report" }).click();
    await page.getByLabel("Timeline label", { exact: true }).fill("Something else");
    await page.getByRole("button", { name: "Cancel timeline edit" }).click();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(1);
  });

  test("make recurring turns a task into a recurring one, and stop repeating turns it back", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00" });
    await taskRow(page, "Write report").getByRole("button", { name: "Make recurring" }).click();
    const stopRepeating = taskRow(page, "Write report").getByRole("button", { name: /^Stop repeating/ });
    await expect(stopRepeating).toHaveAttribute("aria-pressed", "true");

    await stopRepeating.click();
    await expect(taskRow(page, "Write report").getByRole("button", { name: "Make recurring" })).toBeVisible();
  });

  test("a recurring task is still recurring after a reload", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00" });
    await taskRow(page, "Write report").getByRole("button", { name: "Make recurring" }).click();
    await expect(taskRow(page, "Write report").getByRole("button", { name: /^Stop repeating/ })).toBeVisible();
    await reloadApp(page);
    await expect(taskRow(page, "Write report").getByRole("button", { name: /^Stop repeating/ })).toBeVisible();
  });

  test("removing a recurring task asks first, then removes it", async ({ page }) => {
    page.once("dialog", (dialog) => void dialog.accept());
    await taskRow(page, "Read technical post").getByRole("button", { name: "Remove recurring task" }).click();
    await expect(taskRow(page, "Read technical post")).toHaveCount(0);
    await expect(calendarBlocks(page, "Read technical post")).toHaveCount(0);
  });
});
