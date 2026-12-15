import { useEffect, useState } from "react";

/** The current time, refreshed once per second while `isRunning`. Only drives redraws; no time is counted here. */
export function useTimerClock(isRunning: boolean): number {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!isRunning) return;
    const clockId = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(clockId);
  }, [isRunning]);

  return nowMs;
}
