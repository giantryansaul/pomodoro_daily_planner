import { useEffect, useRef } from "react";

export type TimeUpArgs = {
  /** When the running session's time runs out; null while nothing is running. */
  timeUpAtMs: number | null;
  /** The timer's own clock, which can lag behind the real time in a hidden tab. */
  nowMs: number;
  /** `ranOutWhileOpen` is false when the time had already run out as the page opened. Must be stable between ticks. */
  onTimeUp: (ranOutWhileOpen: boolean) => void;
};

/** Calls `onTimeUp` when a running session's time runs out, or straight away if it already has. */
export function useTimeUp({ timeUpAtMs, nowMs, onTimeUp }: TimeUpArgs): void {
  const isWaiting = useRef(false);
  // Re-runs the effect on the first tick past the end, in case the timeout slept along with the computer.
  const clockShowsTimeUp = timeUpAtMs !== null && nowMs >= timeUpAtMs;

  useEffect(() => {
    if (timeUpAtMs === null) {
      isWaiting.current = false;
      return;
    }
    const reportTimeUp = () => {
      const ranOutWhileOpen = isWaiting.current;
      isWaiting.current = false;
      onTimeUp(ranOutWhileOpen);
    };
    const msLeft = timeUpAtMs - Date.now();
    if (msLeft <= 0) {
      reportTimeUp();
      return;
    }
    isWaiting.current = true;
    // One timeout for the whole wait: browsers slow a hidden tab's repeating timers to as little as one tick a minute.
    const timeoutId = window.setTimeout(reportTimeUp, msLeft);
    return () => window.clearTimeout(timeoutId);
  }, [clockShowsTimeUp, onTimeUp, timeUpAtMs]);
}
