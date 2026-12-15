import { expect, test } from "@playwright/test";
import { addTask, calendarBlocks, openApp, reloadApp, taskRow, eventRow, timerCard } from "./support/app";

test.describe("completion", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("completing a task strikes it through and offers undo", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    const row = taskRow(page, "Write report");
    await row.getByRole("button", { name: "Complete" }).click();
    await expect(row.getByRole("button", { name: "Undo" })).toBeVisible();
    await expect(row.getByText("Write report", { exact: true })).toHaveCSS("text-decoration-line", "line-through");
  });

  test("completing a task marks every one of its sessions done on the calendar", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    await taskRow(page, "Write report").getByRole("button", { name: "Complete" }).click();
    await expect(calendarBlocks(page, "Write report").getByRole("button", { name: "Undo complete Write report" })).toHaveCount(2);
    await expect(calendarBlocks(page, "Write report").getByRole("button", { name: "Play Write report" }).first()).toBeDisabled();
  });

  test("undo makes the task and its sessions unfinished again", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    const row = taskRow(page, "Write report");
    await row.getByRole("button", { name: "Complete" }).click();
    await row.getByRole("button", { name: "Undo" }).click();
    await expect(row.getByRole("button", { name: "Complete" })).toBeVisible();
    await expect(row.getByText("Write report", { exact: true })).not.toHaveCSS("text-decoration-line", "line-through");
    await expect(calendarBlocks(page, "Write report").getByRole("button", { name: "Complete Write report" })).toHaveCount(2);
  });

  test("completing one session of several leaves the other sessions to do", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    await calendarBlocks(page, "Write report").first().getByRole("button", { name: "Complete Write report", exact: true }).click();
    await expect(calendarBlocks(page, "Write report").getByRole("button", { name: "Undo complete Write report" })).toHaveCount(1);
    await expect(calendarBlocks(page, "Write report").getByRole("button", { name: "Complete Write report", exact: true })).toHaveCount(1);
  });

  test.fixme("completing one session of several leaves the task itself unfinished", async ({ page }) => {
    // Today finishing any one session marks the whole task completed in Today's Tasks, while its other sessions are still to do.
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    await calendarBlocks(page, "Write report").first().getByRole("button", { name: "Complete Write report", exact: true }).click();
    await expect(calendarBlocks(page, "Write report").getByRole("button", { name: "Undo complete Write report" })).toHaveCount(1);
    await expect(taskRow(page, "Write report").getByRole("button", { name: "Complete" })).toBeVisible();
  });

  test("completing the last session completes the task", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    for (let done = 0; done < 2; done += 1) {
      await calendarBlocks(page, "Write report").getByRole("button", { name: "Complete Write report", exact: true }).first().click();
      await expect(calendarBlocks(page, "Write report").getByRole("button", { name: "Undo complete Write report" })).toHaveCount(done + 1);
    }
    await expect(taskRow(page, "Write report").getByRole("button", { name: "Undo" })).toBeVisible();
  });

  test("undoing a session on the calendar makes it playable again", async ({ page }) => {
    const block = calendarBlocks(page, "Exercise");
    await block.getByRole("button", { name: "Complete Exercise", exact: true }).click();
    await expect(block.getByRole("button", { name: "Play Exercise" })).toBeDisabled();
    await block.getByRole("button", { name: "Undo complete Exercise" }).click();
    await expect(block.getByRole("button", { name: "Play Exercise" })).toBeEnabled();
  });

  test("completing the running session moves the timer to the next block", async ({ page }) => {
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await expect(timer).toContainText("Inbox zero 1 of 1");
    await calendarBlocks(page, "Inbox zero").getByRole("button", { name: "Complete Inbox zero", exact: true }).click();
    await expect(timer).toContainText("State: running");
    await expect(timer).toContainText("5:00");
    await expect(calendarBlocks(page, "Inbox zero").getByRole("button", { name: "Undo complete Inbox zero" })).toBeVisible();
  });

  test("a completed recurring task is still completed after a reload", async ({ page }) => {
    await taskRow(page, "Read technical post").getByRole("button", { name: "Complete" }).click();
    await expect(taskRow(page, "Read technical post").getByRole("button", { name: "Undo" })).toBeVisible();
    await reloadApp(page);
    await expect(taskRow(page, "Read technical post").getByRole("button", { name: "Undo" })).toBeVisible();
    await expect(taskRow(page, "Inbox zero").getByRole("button", { name: "Complete" })).toBeVisible();
  });

  test("a recurring event can be completed and undone", async ({ page }) => {
    const row = eventRow(page, "Lunch");
    await row.getByRole("button", { name: "Complete" }).click();
    await expect(row.getByRole("button", { name: "Undo" })).toBeVisible();
    await row.getByRole("button", { name: "Undo" }).click();
    await expect(row.getByRole("button", { name: "Complete" })).toBeVisible();
  });
});
