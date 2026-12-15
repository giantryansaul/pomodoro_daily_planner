import { expect, type Locator, type Page } from "@playwright/test";

/**
 * Monday 15 June 2026, 9:00 AM Pacific. The offset is explicit so the machine running the tests
 * cannot shift it; the browser itself is pinned to America/Los_Angeles in playwright.config.ts.
 */
export const FROZEN_NOW = new Date("2026-06-15T09:00:00-07:00");

/** The calendar draws one hour as this many pixels (HOUR_HEIGHT_PX in src/planner/constants.ts). */
const HOUR_HEIGHT_PX = 96;

export type OpenAppOptions = {
  /** Instant the app wakes up at. Defaults to FROZEN_NOW. */
  at?: Date;
  /** System colour preference; decides the first-run theme. */
  colorScheme?: "light" | "dark";
};

/**
 * Loads the app with the clock at `at` and then holds it there. Nothing in the page moves time
 * forward on its own after this: use `advance` to move it.
 */
export async function openApp(page: Page, options: OpenAppOptions = {}): Promise<void> {
  const at = options.at ?? FROZEN_NOW;
  if (options.colorScheme) await page.emulateMedia({ colorScheme: options.colorScheme });
  // Start a minute early so the page has loaded before the clock is pinned at `at`.
  await page.clock.install({ time: new Date(at.getTime() - 60_000) });
  await page.goto("/");
  // Fails fast, and clearly, if some other app is answering on the test port.
  await expect(page).toHaveTitle("Pom Day");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await page.clock.pauseAt(at);
}

/**
 * Moves the held clock forward. The timer counts one-second interval ticks, so this uses
 * `runFor` (fires every tick) and never `fastForward` (fires each timer once).
 */
export async function advance(page: Page, seconds: number): Promise<void> {
  await page.clock.runFor(seconds * 1000);
}

/** Reloads the page; the clock carries on from where it was, still held. */
export async function reloadApp(page: Page): Promise<void> {
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

export function dayCalendar(page: Page): Locator {
  return page.getByRole("group", { name: "Day calendar" });
}

/** First hour drawn on the calendar axis, e.g. 7 for "7 AM". */
async function firstCalendarHour(page: Page): Promise<number> {
  const label = (await page.getByTestId("calendar-axis").locator("> *").first().innerText()).trim();
  const match = /^(\d{1,2})\s*(AM|PM)$/i.exec(label);
  if (!match) throw new Error(`Cannot read the first calendar hour from "${label}"`);
  const hour = Number(match[1]) % 12;
  return match[2].toUpperCase() === "PM" ? hour + 12 : hour;
}

function minutesOf(hhmm: string): number {
  const [hours, minutes] = hhmm.split(":").map(Number);
  return hours * 60 + minutes;
}

/** Distance in pixels from the top of the day calendar to `hhmm` (24-hour "HH:MM"). */
async function calendarOffset(page: Page, hhmm: string): Promise<number> {
  return ((minutesOf(hhmm) - (await firstCalendarHour(page)) * 60) / 60) * HOUR_HEIGHT_PX;
}

/**
 * Hovers the middle of the half-hour slot starting at `hhmm` (24-hour "HH:MM"), then lets the
 * 70 ms hover delay elapse so the "Add event / Add task" popover opens.
 */
export async function hoverEmptySlot(page: Page, hhmm: string): Promise<void> {
  const grid = dayCalendar(page);
  const y = (await calendarOffset(page, hhmm)) + HOUR_HEIGHT_PX / 4;
  const box = await grid.boundingBox();
  if (!box) throw new Error("The day calendar is not visible");
  await grid.hover({ position: { x: box.width - 24, y } });
  await page.clock.runFor(100);
}

export type NewTask = { title: string; at: string; pomodoros?: 1 | 2 | 3 | 4 | 5 };

/** Adds a one-off task the way a person does: hover a free slot, "Add task", fill the dialog. */
export async function addTask(page: Page, task: NewTask): Promise<void> {
  await hoverEmptySlot(page, task.at);
  await dayCalendar(page).getByRole("button", { name: "Add task" }).click();
  const dialog = page.getByRole("dialog", { name: "Add task" });
  await dialog.getByLabel("Title").fill(task.title);
  if (task.pomodoros) await dialog.getByLabel("Estimated pomodoros").selectOption(String(task.pomodoros));
  await dialog.getByRole("button", { name: "Add task" }).click();
  await expect(dialog).toBeHidden();
  await expect(taskRow(page, task.title)).toBeVisible();
}

/** Adds a task from the form above Today's Tasks, which leaves it off the calendar. */
export async function addTaskToList(page: Page, task: { title: string; pomodoros?: number }): Promise<void> {
  await page.getByLabel("New task title").fill(task.title);
  for (let count = 1; count < (task.pomodoros ?? 1); count += 1) {
    await page.getByRole("button", { name: "More pomodoros" }).click();
  }
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(taskRow(page, task.title)).toBeVisible();
}

/**
 * Picks a task up by its drag handle and holds it over the calendar at `hhmm`, without letting go.
 * Finish with `page.mouse.up()`. The time must be on screen when the page is scrolled to the top.
 */
export async function dragTaskOver(page: Page, title: string, hhmm: string): Promise<void> {
  await page.evaluate(() => window.scrollTo(0, 0));
  const handle = await taskRow(page, title).getByRole("button", { name: "Drag to calendar" }).boundingBox();
  const grid = await dayCalendar(page).boundingBox();
  if (!handle || !grid) throw new Error("The drag handle or the day calendar is not visible");
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  // A pixel past the line, so rounding cannot land on the mark before it.
  await page.mouse.move(grid.x + grid.width / 2, grid.y + (await calendarOffset(page, hhmm)) + 1, { steps: 12 });
}

export type NewEvent = { title: string; start: string; end: string };

/** Adds a fixed event: hover the slot at `start`, "Add event", fill the dialog. Times are 24-hour "HH:MM". */
export async function addEvent(page: Page, event: NewEvent): Promise<void> {
  await hoverEmptySlot(page, event.start);
  await dayCalendar(page).getByRole("button", { name: "Add event" }).click();
  const dialog = page.getByRole("dialog", { name: "Add calendar event" });
  await dialog.getByLabel("Title").fill(event.title);
  await dialog.getByLabel("Event start").selectOption(event.start);
  await dialog.getByLabel("Event end").selectOption(event.end);
  await dialog.getByRole("button", { name: "Save event" }).click();
  await expect(dialog).toBeHidden();
  await expect(eventRow(page, event.title)).toBeVisible();
}

function rowIn(list: Locator, page: Page, title: string): Locator {
  return list.getByRole("listitem").filter({ has: page.getByText(title, { exact: true }) });
}

/** Row in "Today's Tasks" (one-off or recurring) with exactly this title. */
export function taskRow(page: Page, title: string): Locator {
  return rowIn(page.getByRole("list", { name: "Today's tasks" }), page, title);
}

/** Row under "Calendar events" (one-off, recurring or imported) with exactly this title. */
export function eventRow(page: Page, title: string): Locator {
  return rowIn(page.getByRole("list", { name: "Calendar events" }), page, title);
}

/** Calendar blocks with exactly this label. A task with N pomodoros has N of them. */
export function calendarBlocks(page: Page, label: string): Locator {
  return dayCalendar(page).getByRole("group").filter({ has: page.getByText(label, { exact: true }) });
}

export function timerCard(page: Page): Locator {
  return page.getByRole("group", { name: "Pomodoro timer" });
}

/** Opens the Options panel if it is closed and returns it. */
export async function openOptions(page: Page): Promise<Locator> {
  const panel = page.getByRole("group", { name: "Options" });
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Options" }).click();
  await expect(panel).toBeVisible();
  return panel;
}

export type TimeRange = { start: string; end: string; startMin: number; endMin: number };

function clockToMinutes(text: string): number {
  const match = /^(\d{1,2}):(\d{2})\s*(AM|PM)$/i.exec(text.trim());
  if (!match) throw new Error(`Cannot read a time from "${text}"`);
  const hour = (Number(match[1]) % 12) + (match[3].toUpperCase() === "PM" ? 12 : 0);
  return hour * 60 + Number(match[2]);
}

/** The "09:00 AM - 09:25 AM" range printed on one calendar block. */
export async function blockTimeRange(block: Locator): Promise<TimeRange> {
  const text = await block.innerText();
  const match = /(\d{1,2}:\d{2}\s*[AP]M)\s*-\s*(\d{1,2}:\d{2}\s*[AP]M)/i.exec(text);
  if (!match) throw new Error(`No time range on calendar block: "${text}"`);
  return { start: match[1], end: match[2], startMin: clockToMinutes(match[1]), endMin: clockToMinutes(match[2]) };
}
