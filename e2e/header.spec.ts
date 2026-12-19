import { expect, test } from "@playwright/test";
import { openApp } from "./support/app";

test.describe("header", () => {
  test("the GitHub icon opens the public repo in a new tab and leaves the planner open", async ({ page, context }) => {
    // Stands in for GitHub, so the test never needs the network.
    await context.route("https://github.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "<title>Repo</title>" }),
    );
    await openApp(page);

    const newTab = context.waitForEvent("page");
    await page.getByRole("link", { name: "View source on GitHub" }).click();

    await expect(await newTab).toHaveURL("https://github.com/giantryansaul/pomodoro_daily_planner");
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("June 15, 2026");
  });
});
