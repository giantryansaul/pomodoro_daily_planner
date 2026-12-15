import { expect, test, type Page } from "@playwright/test";
import { addTask, calendarBlocks, openApp, openOptions, reloadApp, blockTimeRange, taskRow } from "./support/app";

function axis(page: Page) {
  return page.getByTestId("calendar-axis");
}

test.describe("day start and end times", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("first run plans a 7 AM to 7 PM day", async ({ page }) => {
    const panel = await openOptions(page);
    await expect(panel.getByLabel("Day start")).toHaveValue("07:00");
    await expect(panel.getByLabel("Day end")).toHaveValue("19:00");
    await expect(axis(page)).toContainText("7 AM");
    await expect(axis(page)).toContainText("7 PM");
  });

  test("an earlier day start extends the calendar upward", async ({ page }) => {
    const panel = await openOptions(page);
    await panel.getByLabel("Day start").selectOption("05:00");
    await expect(axis(page).getByText("5 AM", { exact: true })).toBeVisible();
  });

  test("a later day end extends the calendar downward", async ({ page }) => {
    const panel = await openOptions(page);
    await panel.getByLabel("Day end").selectOption("21:00");
    await expect(axis(page).getByText("9 PM", { exact: true })).toBeVisible();
  });

  test("an earlier day end trims the calendar when nothing is scheduled after it", async ({ page }) => {
    const panel = await openOptions(page);
    await panel.getByLabel("Day end").selectOption("17:00");
    await expect(axis(page).getByText("5 PM", { exact: true })).toBeVisible();
    await expect(axis(page).getByText("6 PM", { exact: true })).toHaveCount(0);
  });

  test("the calendar keeps showing blocks scheduled before a later day start", async ({ page }) => {
    const panel = await openOptions(page);
    await panel.getByLabel("Day start").selectOption("09:00");
    await expect(calendarBlocks(page, "Inbox zero")).toHaveCount(1);
    await expect(axis(page).getByText("7 AM", { exact: true })).toBeVisible();
  });

  test("day end only offers times after day start", async ({ page }) => {
    const panel = await openOptions(page);
    await panel.getByLabel("Day start").selectOption("12:00");
    const endValues = await panel.getByLabel("Day end").locator("option").evaluateAll((options) =>
      options.map((option) => (option as HTMLOptionElement).value),
    );
    expect(endValues[0]).toBe("12:30");
    expect(endValues).not.toContain("12:00");
    expect(endValues).not.toContain("07:00");
  });

  test("moving day start past day end pushes day end later", async ({ page }) => {
    const panel = await openOptions(page);
    await panel.getByLabel("Day start").selectOption("20:00");
    await expect(panel.getByLabel("Day end")).toHaveValue("20:30");
  });

  test("reset day puts one-off tasks back on the list instead of planning them", async ({ page }) => {
    await addTask(page, { title: "Write report", at: "08:00" });
    expect((await blockTimeRange(calendarBlocks(page, "Write report"))).start).toBe("08:00 AM");

    const panel = await openOptions(page);
    await panel.getByLabel("Day start").selectOption("09:00");
    page.once("dialog", (dialog) => void dialog.accept());
    await panel.getByRole("button", { name: "Reset day" }).click();

    await expect(calendarBlocks(page, "Write report")).toHaveCount(0);
    await expect(taskRow(page, "Write report")).toContainText("Not on calendar");
  });

  test("day times survive a reload", async ({ page }) => {
    let panel = await openOptions(page);
    await panel.getByLabel("Day start").selectOption("06:00");
    await panel.getByLabel("Day end").selectOption("20:00");
    await reloadApp(page);
    panel = await openOptions(page);
    await expect(panel.getByLabel("Day start")).toHaveValue("06:00");
    await expect(panel.getByLabel("Day end")).toHaveValue("20:00");
  });
});
