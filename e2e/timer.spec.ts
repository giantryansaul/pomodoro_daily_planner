import { expect, test } from "@playwright/test";
import { addTask, advance, calendarBlocks, openApp, reloadApp, timerCard } from "./support/app";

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
    await advance(page, 26 * 60);
    await expect(timer).toContainText("0:00");
    await expect(timer).not.toContainText("-");
  });

  test.fixme("when a session's time runs out the timer moves on by itself", async ({ page }) => {
    // Today nothing happens at 0:00: the block stays active and "running" until the user completes or skips it.
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 25 * 60 + 5);
    await expect(timer).not.toContainText("Inbox zero 1 of 1");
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

  test.fixme("a running session keeps its elapsed time across a reload", async ({ page }) => {
    // Today elapsed time is only saved on start, pause, reset and skip, so a reload while running restarts the countdown.
    await openApp(page);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await reloadApp(page);
    await expect(timerCard(page)).toContainText("24:00");
  });
});
