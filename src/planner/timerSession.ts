import type { TimerSession } from "../types";

/**
 * Seconds the active block has run as of `nowMs`. While running this comes from the clock, not from
 * counting ticks, so it survives reloads, re-reads from the store and slowed-down background tabs.
 */
export function elapsedSecondsAt(session: TimerSession, nowMs: number): number {
  if (session.state !== "running" || !session.startedAt) return session.elapsedSeconds;
  const currentRunMs = nowMs - Date.parse(session.startedAt);
  // Also false for NaN, when the saved start cannot be read.
  if (!(currentRunMs > 0)) return session.elapsedSeconds;
  return session.elapsedSeconds + Math.floor(currentRunMs / 1000);
}

/** Runs `blockId` from `nowMs`, on top of any seconds it had already run. */
export function runSession(
  session: TimerSession,
  blockId: string,
  nowMs: number,
  alreadyElapsedSeconds = 0,
): TimerSession {
  return {
    ...session,
    activeBlockId: blockId,
    state: "running",
    startedAt: new Date(nowMs).toISOString(),
    elapsedSeconds: alreadyElapsedSeconds,
  };
}

/** Freezes a running session at the time it has reached. */
export function pauseSession(session: TimerSession, nowMs: number): TimerSession {
  return { ...session, state: "paused", startedAt: null, elapsedSeconds: elapsedSecondsAt(session, nowMs) };
}

/** When a running session will have run for `durationSeconds`; null when it is not running. */
export function timeUpAtMs(session: TimerSession, durationSeconds: number): number | null {
  if (session.state !== "running" || !session.startedAt) return null;
  const startedAtMs = Date.parse(session.startedAt);
  if (Number.isNaN(startedAtMs)) return null;
  return startedAtMs + (durationSeconds - session.elapsedSeconds) * 1000;
}
