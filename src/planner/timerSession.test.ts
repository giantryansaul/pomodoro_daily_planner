import { describe, expect, it } from "vitest";
import type { TimerSession } from "../types";
import { elapsedSecondsAt, pauseSession, runSession, timeUpAtMs } from "./timerSession";

const START_MS = Date.parse("2026-06-15T16:00:00.000Z");

const idleSession: TimerSession = {
  id: "timer-1",
  dayPlanId: "day-1",
  activeBlockId: null,
  state: "idle",
  startedAt: null,
  pausedAt: null,
  elapsedSeconds: 0,
};

describe("elapsedSecondsAt", () => {
  it("adds the time since a running session started to what it had already run", () => {
    const session = runSession(idleSession, "block-1", START_MS, 60);
    expect(elapsedSecondsAt(session, START_MS + 5 * 60_000)).toBe(360);
  });

  it("counts whole seconds only", () => {
    const session = runSession(idleSession, "block-1", START_MS);
    expect(elapsedSecondsAt(session, START_MS + 1_999)).toBe(1);
  });

  it("does not move while the session is paused", () => {
    const paused = pauseSession(runSession(idleSession, "block-1", START_MS), START_MS + 60_000);
    expect(elapsedSecondsAt(paused, START_MS + 10 * 60_000)).toBe(60);
  });

  it("never goes back below the saved time when the clock is behind the start", () => {
    const session = runSession(idleSession, "block-1", START_MS, 60);
    expect(elapsedSecondsAt(session, START_MS - 30_000)).toBe(60);
  });

  it("falls back to the saved time when a running session has no readable start", () => {
    const running: TimerSession = { ...idleSession, state: "running", activeBlockId: "block-1", elapsedSeconds: 60 };
    expect(elapsedSecondsAt(running, START_MS)).toBe(60);
    expect(elapsedSecondsAt({ ...running, startedAt: "not a date" }, START_MS)).toBe(60);
  });
});

describe("runSession and pauseSession", () => {
  it("does not count the time spent paused", () => {
    const paused = pauseSession(runSession(idleSession, "block-1", START_MS), START_MS + 60_000);
    const resumeMs = START_MS + 10 * 60_000;
    const resumed = runSession(paused, "block-1", resumeMs, paused.elapsedSeconds);
    expect(elapsedSecondsAt(resumed, resumeMs + 30_000)).toBe(90);
  });

  it("starts a block from zero unless told how much has already run", () => {
    const first = runSession(idleSession, "block-1", START_MS, 60);
    const second = runSession(first, "block-2", START_MS + 60_000);
    expect(second.activeBlockId).toBe("block-2");
    expect(elapsedSecondsAt(second, START_MS + 60_000)).toBe(0);
  });
});

describe("timeUpAtMs", () => {
  it("is the full length after the start for a session run from zero", () => {
    expect(timeUpAtMs(runSession(idleSession, "block-1", START_MS), 1500)).toBe(START_MS + 1_500_000);
  });

  it("takes off what had already run before a pause", () => {
    expect(timeUpAtMs(runSession(idleSession, "block-1", START_MS, 600), 1500)).toBe(START_MS + 900_000);
  });

  it("is the moment the elapsed time reaches the full length", () => {
    const session = runSession(idleSession, "block-1", START_MS, 60);
    const endMs = timeUpAtMs(session, 1500)!;
    expect(elapsedSecondsAt(session, endMs - 1)).toBe(1499);
    expect(elapsedSecondsAt(session, endMs)).toBe(1500);
  });

  it("is null when the session is not running or has no readable start", () => {
    expect(timeUpAtMs(idleSession, 1500)).toBeNull();
    expect(timeUpAtMs(pauseSession(runSession(idleSession, "block-1", START_MS), START_MS), 1500)).toBeNull();
    expect(timeUpAtMs({ ...idleSession, state: "running", startedAt: "not a date" }, 1500)).toBeNull();
  });
});
