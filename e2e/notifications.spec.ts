import { expect, test, type Page } from "@playwright/test";
import { advance, calendarBlocks, FROZEN_NOW, openApp, reloadApp, taskRow, timerCard } from "./support/app";

type ShownNotification = { title: string; body: string };

type NotificationRecord = { shown: ShownNotification[]; timesAsked: number };

/**
 * Headless Chromium cannot show a notification or its permission prompt, so this stands in for the browser's
 * side: it answers the prompt with `answer` and records what the app shows. A reload starts a new record.
 */
async function recordNotifications(
  page: Page,
  options: { permission?: NotificationPermission; answer?: NotificationPermission } = {},
): Promise<void> {
  const { permission = "default", answer = "granted" } = options;
  await page.addInitScript(({ permission, answer }) => {
    const record: NotificationRecord = { shown: [], timesAsked: 0 };
    class RecordedNotification {
      static permission = permission;
      static async requestPermission(): Promise<NotificationPermission> {
        record.timesAsked += 1;
        RecordedNotification.permission = answer;
        return answer;
      }
      onclick: (() => void) | null = null;
      constructor(title: string, init: NotificationOptions = {}) {
        // As in a real browser: without permission nothing is shown, and nothing throws.
        if (RecordedNotification.permission === "granted") record.shown.push({ title, body: init.body ?? "" });
      }
      close(): void {}
    }
    Object.assign(window, { Notification: RecordedNotification, notificationRecord: record });
  }, { permission, answer });
}

async function notificationRecord(page: Page): Promise<NotificationRecord> {
  return page.evaluate(() => (window as unknown as { notificationRecord: NotificationRecord }).notificationRecord);
}

async function shownNotifications(page: Page): Promise<ShownNotification[]> {
  return (await notificationRecord(page)).shown;
}

const INBOX_ZERO_TIME_UP: ShownNotification = { title: "Pomodoro time is up", body: "Inbox zero 1 of 1" };

test.describe("notifications when the time runs out", () => {
  test("a pomodoro running out shows one notification", async ({ page }) => {
    await recordNotifications(page);
    await openApp(page);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 25 * 60 - 1);
    expect(await shownNotifications(page)).toEqual([]);
    await advance(page, 1);
    expect(await shownNotifications(page)).toEqual([INBOX_ZERO_TIME_UP]);
    // Almost to the end of the break that follows, which has a notification of its own.
    await expect(timerCard(page)).toContainText("5:00");
    await advance(page, 5 * 60 - 1);
    expect(await shownNotifications(page)).toHaveLength(1);
  });

  test("a break running out shows a notification", async ({ page }) => {
    await recordNotifications(page);
    await openApp(page);
    await calendarBlocks(page, "Inbox zero").getByRole("button", { name: "Play break" }).click();
    await advance(page, 5 * 60);
    expect(await shownNotifications(page)).toEqual([{ title: "Break time is up", body: "Inbox zero 1 of 1" }]);
  });

  test("a pomodoro and the break after it each show their own", async ({ page }) => {
    await recordNotifications(page);
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 25 * 60);
    await expect(timer).toContainText("5:00");
    await advance(page, 5 * 60);
    expect((await shownNotifications(page)).map((shown) => shown.title)).toEqual([
      "Pomodoro time is up",
      "Break time is up",
    ]);
  });

  test("time spent paused does not count", async ({ page }) => {
    await recordNotifications(page);
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 10 * 60);
    await timer.getByRole("button", { name: "Pause timer" }).click();
    await advance(page, 60 * 60);
    expect(await shownNotifications(page)).toEqual([]);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 15 * 60 - 1);
    expect(await shownNotifications(page)).toEqual([]);
    await advance(page, 1);
    expect(await shownNotifications(page)).toEqual([INBOX_ZERO_TIME_UP]);
  });

  test("completing a task before its time is up shows nothing for it", async ({ page }) => {
    await recordNotifications(page);
    await openApp(page);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 10 * 60);
    await taskRow(page, "Inbox zero").getByRole("button", { name: "Complete" }).click();
    await expect(taskRow(page, "Inbox zero").getByRole("button", { name: "Undo" })).toBeVisible();
    await advance(page, 15 * 60);
    expect(await shownNotifications(page)).toEqual([]);
  });

  test("it does not wait for the once-a-second redraw, which browsers slow down in a hidden tab", async ({ page }) => {
    await recordNotifications(page);
    await openApp(page);
    await page.evaluate(() => {
      window.setInterval = (() => 0) as unknown as typeof window.setInterval;
    });
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 25 * 60);
    expect(await shownNotifications(page)).toEqual([INBOX_ZERO_TIME_UP]);
  });

  test("waking the computer after the time ran out shows it straight away", async ({ page }) => {
    // Sleep stops the page's timers but not the clock, so on waking only the time of day has moved.
    await recordNotifications(page);
    await openApp(page);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await page.clock.setSystemTime(new Date(FROZEN_NOW.getTime() + 60 * 60_000));
    await advance(page, 1);
    // Here it follows from a redraw, which React finishes a moment after the tick.
    await expect.poll(() => shownNotifications(page)).toEqual([INBOX_ZERO_TIME_UP]);
    // Almost to the end of the break that follows, which has a notification of its own.
    await expect(timerCard(page)).toContainText("5:00");
    await advance(page, 5 * 60 - 1);
    expect(await shownNotifications(page)).toHaveLength(1);
  });

  test("a reload part-way through still notifies", async ({ page }) => {
    await recordNotifications(page, { permission: "granted" });
    await openApp(page);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 10 * 60);
    await reloadApp(page);
    await advance(page, 15 * 60);
    expect(await shownNotifications(page)).toEqual([INBOX_ZERO_TIME_UP]);
  });

  test("a reload after the time ran out does not notify again", async ({ page }) => {
    await recordNotifications(page, { permission: "granted" });
    await openApp(page);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 26 * 60);
    await reloadApp(page);
    await expect(timerCard(page)).toContainText("4:00");
    await advance(page, 60);
    expect(await shownNotifications(page)).toEqual([]);
  });

  test("time that ran out while the page was closed does not notify on opening it", async ({ page }) => {
    await recordNotifications(page, { permission: "granted" });
    await openApp(page);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await page.goto("about:blank");
    await advance(page, 60 * 60);
    await page.goto("/");
    await expect(timerCard(page)).toContainText("5:00");
    await advance(page, 60);
    expect(await shownNotifications(page)).toEqual([]);
  });
});

test.describe("permission to show notifications", () => {
  test("the app asks when the timer is started, not on opening", async ({ page }) => {
    await recordNotifications(page);
    await openApp(page);
    expect((await notificationRecord(page)).timesAsked).toBe(0);
    await timerCard(page).getByRole("button", { name: "Start timer" }).click();
    expect((await notificationRecord(page)).timesAsked).toBe(1);
  });

  test("the app asks when a block is played from the calendar", async ({ page }) => {
    await recordNotifications(page);
    await openApp(page);
    await calendarBlocks(page, "Exercise").getByRole("button", { name: "Play Exercise" }).click();
    expect((await notificationRecord(page)).timesAsked).toBe(1);
  });

  test("after a no, the app does not ask again and the timer works as before", async ({ page }) => {
    await recordNotifications(page, { answer: "denied" });
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 60);
    await timer.getByRole("button", { name: "Pause timer" }).click();
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 24 * 60);
    await expect(timer).toContainText("5:00");
    expect(await notificationRecord(page)).toEqual({ shown: [], timesAsked: 1 });
  });

  test("the timer works in a browser without notifications", async ({ page }) => {
    await page.addInitScript(() => Reflect.deleteProperty(window, "Notification"));
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 25 * 60);
    await expect(timer).toContainText("5:00");
    await expect(timer).toContainText("State: running");
  });

  test("the timer works in a browser that refuses to show them from a page", async ({ page }) => {
    // Chrome on Android has Notification and grants permission, but throws when a page constructs one.
    await page.addInitScript(() => {
      class RefusingNotification {
        static permission = "granted";
        constructor() {
          throw new TypeError("Illegal constructor");
        }
      }
      Object.assign(window, { Notification: RefusingNotification });
    });
    await openApp(page);
    const timer = timerCard(page);
    await timer.getByRole("button", { name: "Start timer" }).click();
    await advance(page, 25 * 60);
    await expect(timer).toContainText("5:00");
    await expect(timer).toContainText("State: running");
  });
});
