import { useEffect, useRef } from "react";
import { showNotification } from "../notifications";

export type TimeUpNotificationArgs = {
  /** When the running session's time runs out; null while nothing is running. */
  timeUpAtMs: number | null;
  /** The timer's own clock, which can lag behind the real time in a hidden tab. */
  nowMs: number;
  title: string;
  body: string;
};

/** Notifies once when a running session's time runs out. Says nothing if it had already run out when the page opened. */
export function useTimeUpNotification({ timeUpAtMs, nowMs, title, body }: TimeUpNotificationArgs): void {
  const isWaiting = useRef(false);
  // Re-runs the effect on the first tick past the end, in case the timeout slept along with the computer.
  const clockShowsTimeUp = timeUpAtMs !== null && nowMs >= timeUpAtMs;

  useEffect(() => {
    if (timeUpAtMs === null) {
      isWaiting.current = false;
      return;
    }
    const notifyOnce = () => {
      if (!isWaiting.current) return;
      isWaiting.current = false;
      showNotification(title, body, `pomday-time-up-${timeUpAtMs}`);
    };
    const msLeft = timeUpAtMs - Date.now();
    if (msLeft <= 0) {
      notifyOnce();
      return;
    }
    isWaiting.current = true;
    // One timeout for the whole wait: browsers slow a hidden tab's repeating timers to as little as one tick a minute.
    const timeoutId = window.setTimeout(notifyOnce, msLeft);
    return () => window.clearTimeout(timeoutId);
  }, [body, clockShowsTimeUp, timeUpAtMs, title]);
}
