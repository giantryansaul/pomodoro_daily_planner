import { expect, test, type Page } from "@playwright/test";
import {
  addEvent,
  addTask,
  addTaskToList,
  advance,
  calendarBlocks,
  dragTaskOver,
  eventRow,
  FROZEN_NOW,
  openApp,
  reloadApp,
  taskRow,
  timerCard,
} from "./support/app";

test.describe("timer", () => {
  test("start runs the first unfinished block and names it", async ({ page }) => {
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await expect(timer).toContainText("Inbox zero 1 of 1");
    await expect(timer).toContainText("State: running");
    await expect(timer.getByRole("button", { name: "Start timer" })).toBeDisabled();
    await expect(timer.getByRole("button", { name: "Pause timer" })).toBeEnabled();
    await expect(calendarBlocks(page, "Inbox zero")).toContainClass("active");
  });

  test("the clock counts down one second per second while running", async ({ page }) => {
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 1);
    await expect(timer).toContainText("24:59");
    await advance(page, 59);
    await expect(timer).toContainText("24:00");
    await advance(page, 14 * 60);
    await expect(timer).toContainText("10:00");
  });

  test("the timer does not move until it is started", async ({ page }) => {
    await openApp(page);
    await advance(page, 120);
    await expect(timerCard(page)).toContainText("25:00");
    await expect(timerCard(page)).toContainText("State: idle");
  });

  test("pause freezes the time and start resumes from there", async ({ page }) => {
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await timer.getByRole("button", { name: "Pause timer" }).click();
    await expect(timer).toContainText("State: paused");
    await advance(page, 300);
    await expect(timer).toContainText("24:00");

    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await expect(timer).toContainText("23:00");
    await expect(timer).toContainText("State: running");
  });

  test("reset returns the block to its full length, paused", async ({ page }) => {
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 90);
    await expect(timer).toContainText("23:30");
    await timer.getByRole("button", { name: "Reset pomodoro timer" }).click();
    await expect(timer).toContainText("25:00");
    await expect(timer).toContainText("State: paused");
    await advance(page, 60);
    await expect(timer).toContainText("25:00");
  });

  test("go to next break starts the five-minute break after the current session", async ({ page }) => {
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await timer.getByRole("button", { name: "Go to next break" }).click();
    await expect(timer).toContainText("5:00");
    await expect(timer).toContainText("State: running");
    await advance(page, 60);
    await expect(timer).toContainText("4:00");
  });

  test("skip to next task moves on to the next focus session", async ({ page }) => {
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await timer.getByRole("button", { name: "Skip to next task" }).click();
    await expect(timer).toContainText("Read technical post 1 of 1");
    await expect(timer).toContainText("25:00");
    await expect(timer).toContainText("State: running");
    await expect(calendarBlocks(page, "Read technical post")).toContainClass("active");
    await expect(calendarBlocks(page, "Inbox zero")).not.toContainClass("active");
  });

  test("a multi-pomodoro task counts its sessions in the label", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Deep work", at: "08:30", pomodoros: 2 });
    const timer = timerCard(page);
    await calendarBlocks(page, "Deep work").first().getByRole("button", { name: "Play Deep work" }).click();
    await expect(timer).toContainText("Deep work 1 of 2");
    await timer.getByRole("button", { name: "Skip to next task" }).click();
    await expect(timer).toContainText("Deep work 2 of 2");
  });

  test("playing a block from the calendar makes it the running block", async ({ page }) => {
    await openApp(page);
    await calendarBlocks(page, "Exercise").getByRole("button", { name: "Play Exercise" }).click();
    const timer = timerCard(page);
    await expect(timer).toContainText("Exercise 1 of 1");
    await expect(timer).toContainText("State: running");
    await expect(calendarBlocks(page, "Exercise")).toContainClass("active");
  });

  test("playing a break from the calendar starts that break", async ({ page }) => {
    await openApp(page);
    await calendarBlocks(page, "Inbox zero").getByRole("button", { name: "Play break" }).click();
    await expect(timerCard(page)).toContainText("5:00");
    await expect(timerCard(page)).toContainText("State: running");
  });

  test("the time never goes below zero", async ({ page }) => {
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 25 * 60 - 1);
    await expect(timer).toContainText("0:01");
    await advance(page, 61);
    await expect(timer).toContainText("4:00");
    await expect(timer).not.toContainText("-");
  });

  test("when a session's time runs out the timer moves on by itself", async ({ page }) => {
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 25 * 60);
    await expect(timer).toContainText("5:00");
    await expect(timer).toContainText("State: running");
    await expect(calendarBlocks(page, "Inbox zero").getByRole("button", { name: "Undo complete Inbox zero" })).toBeVisible();
    await expect(taskRow(page, "Inbox zero").getByRole("button", { name: "Undo" })).toBeVisible();
    await expect(taskRow(page, "Read technical post").getByRole("button", { name: "Complete" })).toBeVisible();
    await advance(page, 60);
    await expect(timer).toContainText("4:00");
  });

  test("when a break's time runs out the next session starts", async ({ page }) => {
    await openApp(page);
    const timer = timerCard(page);
    await calendarBlocks(page, "Inbox zero").getByRole("button", { name: "Play break" }).click();
    await advance(page, 5 * 60);
    await expect(timer).toContainText("Read technical post 1 of 1");
    await expect(timer).toContainText("25:00");
    await expect(timer).toContainText("State: running");
    await advance(page, 60);
    await expect(timer).toContainText("24:00");
  });

  test("when the last block of the day runs out the timer ends", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "18:00" });
    const timer = timerCard(page);
    await calendarBlocks(page, "Write report").getByRole("button", { name: "Play Write report" }).click();
    await advance(page, 25 * 60);
    await expect(timer).toContainText("5:00");
    await advance(page, 5 * 60);
    await expect(timer).toContainText("State: completed");
    await expect(timer.getByRole("button", { name: "Pause timer" })).toBeDisabled();
    await expect(calendarBlocks(page, "Write report")).not.toContainClass("active");
  });

  test("time that ran out while the page was closed moves the timer on by one block, starting now", async ({ page }) => {
    await openApp(page);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await page.goto("about:blank");
    await advance(page, 3 * 60 * 60);
    await page.goto("/");
    const timer = timerCard(page);
    await expect(timer).toContainText("Inbox zero 1 of 1");
    await expect(timer).toContainText("5:00");
    await expect(timer).toContainText("State: running");
    await expect(taskRow(page, "Inbox zero").getByRole("button", { name: "Undo" })).toBeVisible();
    await expect(taskRow(page, "Read technical post").getByRole("button", { name: "Complete" })).toBeVisible();
    await advance(page, 60);
    await expect(timer).toContainText("4:00");
  });

  test("time that ran out while the computer slept moves the timer on by one block, starting now", async ({ page }) => {
    // Sleep stops the page's timers but not the clock, so on waking only the time of day has moved.
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await page.clock.setSystemTime(new Date(FROZEN_NOW.getTime() + 3 * 60 * 60_000));
    await advance(page, 1);
    await expect(timer).toContainText("Inbox zero 1 of 1");
    await expect(timer).toContainText("5:00");
    await advance(page, 60);
    await expect(timer).toContainText("4:00");
    await expect(taskRow(page, "Read technical post").getByRole("button", { name: "Complete" })).toBeVisible();
  });

  test("a running session that is already marked done still moves on when its time runs out", async ({ page }) => {
    // Completing one session of a recurring task marks them all, including the one that is running.
    await openApp(page);
    await taskRow(page, "Exercise").getByRole("button", { name: "Add pomodoro" }).click();
    await expect(calendarBlocks(page, "Exercise")).toHaveCount(2);
    const timer = timerCard(page);
    await calendarBlocks(page, "Exercise").first().getByRole("button", { name: "Play Exercise" }).click();
    await calendarBlocks(page, "Exercise").last().getByRole("button", { name: "Complete Exercise", exact: true }).click();
    await expect(calendarBlocks(page, "Exercise").getByRole("button", { name: "Undo complete Exercise" })).toHaveCount(2);
    await advance(page, 25 * 60);
    await expect(timer).toContainText("5:00");
    await expect(timer).toContainText("State: running");
  });

  test("a session paused in another tab is not completed by this one", async ({ page }) => {
    await openApp(page);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    // What pausing in another tab leaves in the storage the two share.
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.startsWith("pomDay.day."))!;
      const day = JSON.parse(localStorage.getItem(key)!);
      day.timerSession = { ...day.timerSession, state: "paused", startedAt: null, elapsedSeconds: 60 };
      localStorage.setItem(key, JSON.stringify(day));
    });
    await advance(page, 24 * 60);
    await expect(timerCard(page)).toContainText("State: paused");
    await expect(timerCard(page)).toContainText("24:00");
    await expect(taskRow(page, "Inbox zero").getByRole("button", { name: "Complete" })).toBeVisible();
  });

  test("reloading mid-session keeps the same block active and running", async ({ page }) => {
    await openApp(page);
    await calendarBlocks(page, "Exercise").getByRole("button", { name: "Play Exercise" }).click();
    await advance(page, 60);
    await reloadApp(page);
    await expect(timerCard(page)).toContainText("Exercise 1 of 1");
    await expect(timerCard(page)).toContainText("State: running");
    await expect(calendarBlocks(page, "Exercise")).toContainClass("active");
  });

  test("a paused session keeps its elapsed time across a reload", async ({ page }) => {
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await timer.getByRole("button", { name: "Pause timer" }).click();
    await reloadApp(page);
    await expect(timerCard(page)).toContainText("24:00");
    await expect(timerCard(page)).toContainText("State: paused");
  });

  test("a running session keeps its elapsed time across a reload", async ({ page }) => {
    await openApp(page);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await reloadApp(page);
    await expect(timerCard(page)).toContainText("24:00");
    await advance(page, 60);
    await expect(timerCard(page)).toContainText("23:00");
  });

  test("a running session saved without a start time carries on counting", async ({ page }) => {
    // Sessions saved by earlier versions of the app are "running" with no startedAt.
    await openApp(page);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await page.evaluate(() => {
      const key = Object.keys(localStorage).find((name) => name.startsWith("pomDay.day."))!;
      const day = JSON.parse(localStorage.getItem(key)!);
      day.timerSession = { ...day.timerSession, startedAt: null, elapsedSeconds: 60 };
      localStorage.setItem(key, JSON.stringify(day));
    });
    await reloadApp(page);
    await expect(timerCard(page)).toContainText("24:00");
    await advance(page, 60);
    await expect(timerCard(page)).toContainText("23:00");
    await reloadApp(page);
    await expect(timerCard(page)).toContainText("23:00");
  });

  test("the time stays right when the browser slows the page's timers down", async ({ page }) => {
    // Hidden tabs can get as little as one tick a minute; fastForward fires each due timer only once.
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    for (let minute = 0; minute < 5; minute += 1) await page.clock.fastForward(60_000);
    await expect(timer).toContainText("20:00");
  });
});

test.describe("editing the day while the timer runs", () => {
  /** Five minutes into "Exercise", so a reset would show 25:00 instead of 20:00. */
  async function runExerciseForFiveMinutes(page: Page): Promise<void> {
    await calendarBlocks(page, "Exercise").getByRole("button", { name: "Play Exercise" }).click();
    await advance(page, 300);
    await expect(timerCard(page)).toContainText("20:00");
  }

  async function expectTimerUntouched(page: Page): Promise<void> {
    const timer = timerCard(page);
    await expect(timer).toContainText("Exercise 1 of 1");
    await expect(timer).toContainText("State: running");
    // The hover that opens the add popover moves the clock on by a fraction of a second.
    await expect(timer).toContainText("20:00");
    await advance(page, 60);
    await expect(timer).toContainText("19:00");
  }

  test("adding a task", async ({ page }) => {
    await openApp(page);
    await runExerciseForFiveMinutes(page);
    await addTask(page, { title: "Write report", at: "15:00" });
    await expectTimerUntouched(page);
  });

  test("adding an event", async ({ page }) => {
    await openApp(page);
    await runExerciseForFiveMinutes(page);
    await addEvent(page, { title: "Design review", start: "15:00", end: "16:00" });
    await expectTimerUntouched(page);
  });

  test("removing another task", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "15:00" });
    await runExerciseForFiveMinutes(page);
    await calendarBlocks(page, "Write report").getByRole("button", { name: "Delete task" }).click();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(0);
    await expectTimerUntouched(page);
  });

  test("removing an event", async ({ page }) => {
    await openApp(page);
    await addEvent(page, { title: "Design review", start: "15:00", end: "16:00" });
    await runExerciseForFiveMinutes(page);
    await eventRow(page, "Design review").getByRole("button", { name: "Remove event from calendar" }).click();
    await expect(eventRow(page, "Design review")).toHaveCount(0);
    await expectTimerUntouched(page);
  });

  test("renaming another task on the calendar", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "15:00" });
    await runExerciseForFiveMinutes(page);
    await calendarBlocks(page, "Write report").getByRole("button", { name: "Edit Write report" }).click();
    await page.getByLabel("Timeline label", { exact: true }).fill("Write final report");
    await page.getByRole("button", { name: "Save timeline label" }).click();
    await expect(taskRow(page, "Write final report")).toBeVisible();
    await expectTimerUntouched(page);
  });

  test("completing another task", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "15:00" });
    await runExerciseForFiveMinutes(page);
    await taskRow(page, "Write report").getByRole("button", { name: "Complete" }).click();
    await expect(taskRow(page, "Write report").getByRole("button", { name: "Undo" })).toBeVisible();
    await expectTimerUntouched(page);
  });

  test("adding a pomodoro to another task", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "15:00" });
    await runExerciseForFiveMinutes(page);
    await taskRow(page, "Write report").getByRole("button", { name: "Add pomodoro" }).click();
    await expect(taskRow(page, "Write report")).toContainText("1 of 2 on calendar");
    await expectTimerUntouched(page);
  });

  test("dragging a task onto the calendar", async ({ page }) => {
    await openApp(page);
    await addTaskToList(page, { title: "Write report" });
    await runExerciseForFiveMinutes(page);
    await dragTaskOver(page, "Write report", "10:05");
    await page.mouse.up();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(1);
    await expectTimerUntouched(page);
  });

  test("moving another task back to the list", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "15:00" });
    await runExerciseForFiveMinutes(page);
    await calendarBlocks(page, "Write report").getByRole("button", { name: "Back to list" }).click();
    await expect(calendarBlocks(page, "Write report")).toHaveCount(0);
    await expectTimerUntouched(page);
  });

  test("adding a pomodoro to the running task", async ({ page }) => {
    await openApp(page);
    await addTask(page, { title: "Write report", at: "15:00" });
    await calendarBlocks(page, "Write report").getByRole("button", { name: "Play Write report" }).click();
    await advance(page, 300);
    await taskRow(page, "Write report").getByRole("button", { name: "Add pomodoro" }).click();
    await expect(taskRow(page, "Write report")).toContainText("1 of 2 on calendar");
    await expect(timerCard(page)).toContainText("Write report 1 of 1");
    await expect(timerCard(page)).toContainText("20:00");
  });
});
