import { expect, test, type Locator, type Page } from "@playwright/test";
import { addEvent, blockTimeRange, calendarBlocks, eventRow, openApp } from "./support/app";

/** One hour on the calendar is 96 px tall. */
const HOUR_PX = 96;

/** Presses at the centre of `handle`, moves `dy` pixels down in small steps like a hand would, and lets go. */
async function dragVertically(page: Page, handle: Locator, dy: number): Promise<void> {
  await handle.scrollIntoViewIfNeeded();
  const box = await handle.boundingBox();
  if (!box) throw new Error("Nothing to drag");
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  const steps = 12;
  for (let step = 1; step <= steps; step += 1) await page.mouse.move(x, y + (dy * step) / steps);
  await page.mouse.up();
}

test.describe("dragging and resizing on the calendar", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
    await addEvent(page, { title: "Design review", start: "15:00", end: "16:00" });
  });

  test("dragging an event down an hour moves it an hour later", async ({ page }) => {
    const block = calendarBlocks(page, "Design review");
    await dragVertically(page, block.getByText("Design review", { exact: true }), HOUR_PX);
    await expect.poll(async () => (await blockTimeRange(block)).start).toBe("04:00 PM");
    expect((await blockTimeRange(block)).end).toBe("05:00 PM");
    await expect(eventRow(page, "Design review")).toContainText("4:00 PM–5:00 PM");
  });

  test("an event can be dropped on a five-minute mark", async ({ page }) => {
    const block = calendarBlocks(page, "Design review");
    await dragVertically(page, block.getByText("Design review", { exact: true }), (HOUR_PX * 5) / 60);
    await expect.poll(async () => (await blockTimeRange(block)).start).toBe("03:05 PM");
    expect((await blockTimeRange(block)).end).toBe("04:05 PM");
  });

  test("dragging an event's bottom edge down makes it longer", async ({ page }) => {
    const block = calendarBlocks(page, "Design review");
    await dragVertically(page, page.getByRole("separator", { name: "Resize Design review" }), HOUR_PX / 2);
    await expect.poll(async () => (await blockTimeRange(block)).end).toBe("04:30 PM");
    expect((await blockTimeRange(block)).start).toBe("03:00 PM");
    await expect(eventRow(page, "Design review")).toContainText("3:00 PM–4:30 PM");
  });
});
