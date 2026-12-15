import { expect, test, type Page } from "@playwright/test";
import { calendarBlocks, eventRow, openApp, openOptions, reloadApp } from "./support/app";

type IcsEvent = { uid: string; summary: string; startUtc: string; endUtc: string };

/** A single-calendar .ics like the one Google Calendar exports. Times are UTC ("20260615T210000Z"). */
function icsFile(events: IcsEvent[]): { name: string; mimeType: string; buffer: Buffer } {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Work",
    "X-WR-TIMEZONE:America/Los_Angeles",
    ...events.flatMap((event) => [
      "BEGIN:VEVENT",
      `UID:${event.uid}`,
      `SUMMARY:${event.summary}`,
      "STATUS:CONFIRMED",
      "TRANSP:OPAQUE",
      `DTSTART:${event.startUtc}`,
      `DTEND:${event.endUtc}`,
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ];
  return { name: "work.ics", mimeType: "text/calendar", buffer: Buffer.from(lines.join("\r\n")) };
}

// The frozen day is 15 June 2026, Pacific Daylight Time (UTC-7).
const TODAY_EVENTS: IcsEvent[] = [
  { uid: "review@example.test", summary: "Design review", startUtc: "20260615T210000Z", endUtc: "20260615T220000Z" }, // 2-3 PM
  { uid: "sync@example.test", summary: "Team sync", startUtc: "20260615T233000Z", endUtc: "20260616T000000Z" }, // 4:30-5 PM
];

async function importFile(page: Page, file: ReturnType<typeof icsFile>): Promise<void> {
  const panel = await openOptions(page);
  await panel.locator('input[type="file"]').setInputFiles(file);
  const dialog = page.getByRole("dialog", { name: "Import calendar" });
  await dialog.getByRole("button", { name: "Import", exact: true }).click();
  await expect(dialog).toBeHidden();
}

test.describe("calendar import", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("importing an .ics file adds today's meetings as events", async ({ page }) => {
    await importFile(page, icsFile(TODAY_EVENTS));
    await expect(eventRow(page, "Design review")).toContainText("2:00 PM–3:00 PM");
    await expect(eventRow(page, "Team sync")).toContainText("4:30 PM–5:00 PM");
    await expect(calendarBlocks(page, "Design review")).toHaveCount(1);
    await expect(calendarBlocks(page, "Team sync")).toHaveCount(1);
  });

  test("the options menu reports when the import happened and how many events are today", async ({ page }) => {
    await importFile(page, icsFile(TODAY_EVENTS));
    const panel = await openOptions(page);
    await expect(panel).toContainText("Imported Jun 15, 9:00 AM · 2 events today");
  });

  test("imported events have locked times and cannot be made recurring", async ({ page }) => {
    await importFile(page, icsFile(TODAY_EVENTS));
    const block = calendarBlocks(page, "Design review");
    await expect(block).toContainClass("calendar-block-imported");
    await expect(block.getByRole("button", { name: "Edit Design review" })).toHaveCount(0);
    await expect(page.getByRole("separator", { name: "Resize Design review" })).toHaveCount(0);
    await expect(eventRow(page, "Design review").getByRole("button", { name: "Make recurring" })).toHaveCount(0);
  });

  test("cancelling the import dialog adds nothing", async ({ page }) => {
    const panel = await openOptions(page);
    await panel.locator('input[type="file"]').setInputFiles(icsFile(TODAY_EVENTS));
    const dialog = page.getByRole("dialog", { name: "Import calendar" });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
    await expect(eventRow(page, "Design review")).toHaveCount(0);
  });

  test("importing the same file twice does not duplicate events", async ({ page }) => {
    await importFile(page, icsFile(TODAY_EVENTS));
    await importFile(page, icsFile(TODAY_EVENTS));
    await expect(eventRow(page, "Design review")).toHaveCount(1);
    await expect(calendarBlocks(page, "Design review")).toHaveCount(1);
  });

  test("remove imported events takes them all away again", async ({ page }) => {
    await importFile(page, icsFile(TODAY_EVENTS));
    await expect(eventRow(page, "Design review")).toBeVisible();
    const panel = await openOptions(page);
    page.once("dialog", (dialog) => void dialog.accept());
    await panel.getByRole("button", { name: "Remove imported events" }).click();
    await expect(eventRow(page, "Design review")).toHaveCount(0);
    await expect(eventRow(page, "Team sync")).toHaveCount(0);
    await expect(eventRow(page, "Lunch")).toBeVisible();
  });

  test("clear day keeps imported events", async ({ page }) => {
    await importFile(page, icsFile(TODAY_EVENTS));
    const panel = await openOptions(page);
    page.once("dialog", (dialog) => void dialog.accept());
    await panel.getByRole("button", { name: "Clear day" }).click();
    await expect(eventRow(page, "Design review")).toBeVisible();
  });

  test("imported events survive a reload", async ({ page }) => {
    await importFile(page, icsFile(TODAY_EVENTS));
    await reloadApp(page);
    await expect(eventRow(page, "Design review")).toContainText("2:00 PM–3:00 PM");
    await expect(calendarBlocks(page, "Design review")).toContainClass("calendar-block-imported");
  });

  test("a file with nothing in the next seven days says so", async ({ page }) => {
    await importFile(
      page,
      icsFile([{ uid: "old@example.test", summary: "Long ago", startUtc: "20250115T210000Z", endUtc: "20250115T220000Z" }]),
    );
    await expect(page.getByRole("status")).toContainText("No timed events found for the next 7 days.");
    await expect(eventRow(page, "Long ago")).toHaveCount(0);
  });

  test("a file that is not a calendar is refused with an explanation", async ({ page }) => {
    const panel = await openOptions(page);
    await panel.locator('input[type="file"]').setInputFiles({
      name: "notes.ics",
      mimeType: "text/calendar",
      buffer: Buffer.from("this is not a calendar"),
    });
    await expect(page.getByRole("alert")).toContainText("That file isn't a calendar export.");
  });
});
