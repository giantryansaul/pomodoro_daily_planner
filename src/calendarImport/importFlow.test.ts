import { describe, expect, it } from "vitest";
import { defaultCalendarPicks, formatImportStatus, importWindowDates, needsOwnerEmail } from "./importFlow";
import type { CalendarSource } from "./types";

function source(key: string, ownerEmail: string | null): CalendarSource {
  return { key, name: key, ownerEmail, icsText: "BEGIN:VCALENDAR\r\nEND:VCALENDAR" };
}

describe("importWindowDates", () => {
  it("covers today and the next 6 days, across a month end", () => {
    expect(importWindowDates("2026-11-29")).toEqual([
      "2026-11-29",
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
    ]);
  });
});

describe("defaultCalendarPicks", () => {
  it("keeps remembered picks and ticks calendars never seen before", () => {
    const sources = [source("work@example.com", "work@example.com"), source("holidays", null), source("new", null)];
    expect(defaultCalendarPicks(sources, { "work@example.com": true, holidays: false, gone: true })).toEqual({
      "work@example.com": true,
      holidays: false,
      new: true,
    });
  });

  it("forces the only calendar in a file to be picked even if remembered as unticked", () => {
    expect(defaultCalendarPicks([source("holidays", null)], { holidays: false })).toEqual({ holidays: true });
  });
});

describe("needsOwnerEmail", () => {
  const sources = [source("me@example.com", "me@example.com"), source("Team", null)];

  it("asks when a ticked calendar has no owner email and none is remembered", () => {
    expect(needsOwnerEmail(sources, { "me@example.com": true, Team: true }, null)).toBe(true);
  });

  it("does not ask when the calendar without an email is unticked", () => {
    expect(needsOwnerEmail(sources, { "me@example.com": true, Team: false }, null)).toBe(false);
  });

  it("does not ask when an email is remembered", () => {
    expect(needsOwnerEmail(sources, { "me@example.com": true, Team: true }, "me@example.com")).toBe(false);
  });
});

describe("formatImportStatus", () => {
  it("shows the local import time and today's count", () => {
    const importedAt = new Date(2026, 10, 29, 9, 2).toISOString();
    expect(formatImportStatus(importedAt, 6, "en-US")).toBe("Imported Nov 29, 9:02 AM · 6 events today");
  });

  it("uses the singular for one event and the plural for none", () => {
    const importedAt = new Date(2026, 10, 29, 9, 2).toISOString();
    expect(formatImportStatus(importedAt, 1, "en-US")).toBe("Imported Nov 29, 9:02 AM · 1 event today");
    expect(formatImportStatus(importedAt, 0, "en-US")).toBe("Imported Nov 29, 9:02 AM · 0 events today");
  });
});
