import { expect, test, type Locator, type Page } from "@playwright/test";
import { addTaskToList, blockTimeRange, calendarBlocks, dayCalendar, openApp, taskRow, timerCard } from "./support/app";

const PHONE_WIDTHS = [360, 375, 390, 414, 430];

test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

/** A one-off task on the calendar. It has every button a block can have. */
async function placeTask(page: Page, title: string): Promise<Locator> {
  await addTaskToList(page, { title });
  await dayCalendar(page).getByRole("button", { name: `Next open slot · ${title}` }).tap();
  const block = calendarBlocks(page, title);
  await expect(block).toBeVisible();
  return block;
}

const moreButton = (block: Locator, title: string) => block.getByRole("button", { name: `More actions for ${title}` });

async function openMenu(page: Page, block: Locator, title: string): Promise<Locator> {
  await moreButton(block, title).tap();
  const menu = page.getByRole("group", { name: `Actions for ${title}` });
  await expect(menu).toBeVisible();
  return menu;
}

test.describe("small screens", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  for (const width of PHONE_WIDTHS) {
    test(`at ${width}px the page does not scroll sideways`, async ({ page }) => {
      await page.setViewportSize({ width, height: 812 });
      await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    });

    test(`at ${width}px every button on a block is inside it and clear of the name`, async ({ page }) => {
      await placeTask(page, "Write report");
      await page.setViewportSize({ width, height: 812 });
      for (const label of ["Write report", "Exercise", "Lunch"]) {
        const block = calendarBlocks(page, label);
        await expect(async () => {
          const box = await block.boundingBox();
          const name = await block.getByText(label, { exact: true }).boundingBox();
          const buttons = await Promise.all((await block.getByRole("button").all()).map((button) => button.boundingBox()));
          if (!box || !name) throw new Error(`"${label}" is not visible`);
          // Room for most of a name; "Exercise" and "Lunch" are shorter than this.
          expect(name.width).toBeGreaterThan(label === "Write report" ? 90 : 35);
          expect(buttons.length).toBeGreaterThan(0);
          for (const button of buttons) {
            if (!button) throw new Error(`A button on "${label}" is not visible`);
            expect(button.x).toBeGreaterThanOrEqual(name.x + name.width);
            expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width);
          }
        }).toPass({ timeout: 5000 });
      }
    });
  }

  test("the break moves into the menu, and plays from there", async ({ page }) => {
    const block = calendarBlocks(page, "Exercise");
    await expect(moreButton(block, "Exercise")).toBeVisible();
    await expect(block.getByRole("button", { name: "Play break" })).toHaveCount(0);
    const menu = await openMenu(page, block, "Exercise");
    await menu.getByRole("button", { name: "Play break" }).tap();
    await expect(timerCard(page)).toContainText("5:00");
  });

  test("with a little more room the break is its coffee button, without the time", async ({ page }) => {
    await page.setViewportSize({ width: 600, height: 812 });
    const block = calendarBlocks(page, "Inbox zero");
    await expect(block.getByText("07:25 AM", { exact: true })).toHaveCount(0);
    await expect(block.getByRole("button", { name: "Play break" })).toBeVisible();
  });

  test("the menu holds the buttons that do not fit", async ({ page }) => {
    const block = await placeTask(page, "Write report");
    const menu = await openMenu(page, block, "Write report");
    await expect(menu.getByRole("button")).toHaveText(["Play break", "Complete", "Make recurring", "Back to list", "Delete task", "Edit"]);
    for (const button of await menu.getByRole("button").all()) await expect(button).toBeInViewport({ ratio: 1 });
  });

  test("completing from the menu completes the task and closes the menu", async ({ page }) => {
    const block = await placeTask(page, "Write report");
    const menu = await openMenu(page, block, "Write report");
    await menu.getByRole("button", { name: "Complete Write report" }).tap();
    await expect(menu).toBeHidden();
    await expect(block).toContainClass("completed");
  });

  test("a block can be given a new time from the menu", async ({ page }) => {
    const block = await placeTask(page, "Write report");
    const menu = await openMenu(page, block, "Write report");
    await menu.getByRole("button", { name: "Edit Write report" }).tap();
    await page.getByLabel("Timeline start time").fill("15:00");
    await page.getByRole("button", { name: "Save timeline label" }).tap();
    await expect.poll(async () => (await blockTimeRange(block)).start).toBe("03:00 PM");
  });

  test("a task can go back to the list from the menu", async ({ page }) => {
    const block = await placeTask(page, "Write report");
    const menu = await openMenu(page, block, "Write report");
    await menu.getByRole("button", { name: "Back to list" }).tap();
    await expect(block).toHaveCount(0);
    await expect(taskRow(page, "Write report")).toContainText("Not on calendar");
  });

  test("Escape closes the menu and returns to its button", async ({ page }) => {
    const block = calendarBlocks(page, "Exercise");
    const menu = await openMenu(page, block, "Exercise");
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await expect(moreButton(block, "Exercise")).toBeFocused();
  });

  test("tapping elsewhere closes the menu", async ({ page }) => {
    const menu = await openMenu(page, calendarBlocks(page, "Exercise"), "Exercise");
    await page.getByRole("heading", { level: 1 }).tap();
    await expect(menu).toBeHidden();
  });

  test("a wide screen needs no menu and shows when the break starts", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    const block = calendarBlocks(page, "Inbox zero");
    await expect(block.getByText("07:25 AM", { exact: true })).toBeVisible();
    await expect(block.getByRole("button", { name: "Edit Inbox zero" })).toBeVisible();
    await expect(moreButton(block, "Inbox zero")).toHaveCount(0);
  });
});
