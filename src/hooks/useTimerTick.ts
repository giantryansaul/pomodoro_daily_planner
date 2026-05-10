import type { Dispatch, SetStateAction } from "react";
import { useEffect } from "react";
import type { TimerSession } from "../types";

/** Advances `elapsedSeconds` once per second while the timer session is running. */
export function useTimerTick(setTimer: Dispatch<SetStateAction<TimerSession | null>>): void {
  useEffect(() => {
    const timerId = window.setInterval(() => {
      setTimer((current) => {
        if (!current || current.state !== "running" || !current.activeBlockId) return current;
        return { ...current, elapsedSeconds: current.elapsedSeconds + 1 };
      });
    }, 1000);
    return () => window.clearInterval(timerId);
  }, [setTimer]);
}
