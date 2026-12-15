import { expect, test } from "@playwright/test";
import { addTask, calendarBlocks, openApp, reloadApp, taskRow } from "./support/app";

test.describe("pomodoro count", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("add pomodoro raises the estimate and leaves the new session to be placed", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    await taskRow(page, "Write report").getByRole("button", { name: "Add pomodoro" }).click();
    await expect(taskRow(page, "Write report")).toContainText("2 of 3 on calendar");
    await expect(calendarBlocks(page, "Write report")).toHaveCount(2);
  });

  test("remove pomodoro removes one session for that task", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 3 });
    await taskRow(page, "Write report").getByRole("button", { name: "Remove pomodoro" }).click();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(2);
  });

  test("remove is disabled at one pomodoro and add at five", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "14:00" });
    const row = taskRow(page, "Write report");
    await expect(row.getByRole("button", { name: "Remove pomodoro" })).toBeDisabled();
    for (let count = 2; count <= 5; count += 1) {
      await row.getByRole("button", { name: "Add pomodoro" }).click();
      await expect(row).toContainText(`1 of ${count} on calendar`);
    }
    await expect(row.getByRole("button", { name: "Add pomodoro" })).toBeDisabled();
    await expect(row.getByRole("button", { name: "Remove pomodoro" })).toBeEnabled();
  });

  test("changing one task's count leaves other tasks alone", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    await taskRow(page, "Write report").getByRole("button", { name: "Add pomodoro" }).click();
    await expect(taskRow(page, "Write report")).toContainText("2 of 3 on calendar");
    await expect(calendarBlocks(page, "Inbox zero")).toHaveCount(1);
    await expect(calendarBlocks(page, "Exercise")).toHaveCount(1);
  });

  test("a recurring task's count can be raised and lowered", async ({ page }) => {
    const row = taskRow(page, "Read technical post");
    await row.getByRole("button", { name: "Add pomodoro" }).click();
    await expect(calendarBlocks(page, "Read technical post")).toHaveCount(2);
    await row.getByRole("button", { name: "Remove pomodoro" }).click();
    await expect(calendarBlocks(page, "Read technical post")).toHaveCount(1);
  });

  test("the count survives a reload", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "15:00", pomodoros: 2 });
    await taskRow(page, "Write report").getByRole("button", { name: "Add pomodoro" }).click();
    await expect(taskRow(page, "Write report")).toContainText("2 of 3 on calendar");
    await reloadApp(page);
    await expect(taskRow(page, "Write report")).toContainText("2 of 3 on calendar");
    await expect(calendarBlocks(page, "Write report")).toHaveCount(2);
  });
});
