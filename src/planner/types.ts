import type { ReactNode } from "react";
import type { RecurringTemplateKind, ScheduleBlock as Block, TaskStatus } from "../types";

/** Client-side task row in the planner UI (distinct from API `TaskInput` in ../types). */
export type TaskInput = {
  clientId: string;
  serverId?: string;
  title: string;
  estimatedPomodoros?: number;
  status?: TaskStatus;
};

export type RecurringItemTimed = {
  id: string;
  recurringTemplateId: string;
  titleSnapshot: string;
  startTimeSnapshotHhmm: string | null;
  endTimeSnapshotHhmm: string | null;
  estimatedPomodoros: number | null;
  isCompleted: boolean;
  sortOrder: number;
  kind: RecurringTemplateKind;
};

/** Client-side fixed event row (HH:MM strings). */
export type EventInput = {
  clientId: string;
  serverId?: string;
  title: string;
  startTime: string;
  endTime: string;
  /** True when the event came from an uploaded calendar file. */
  imported: boolean;
};

export type CalendarItem = {
  id: string;
  block: Block;
  breakBlock?: Block;
  kind: "focus-session" | "break" | "fixed_event";
  laneIndex: number;
  laneCount: number;
};

export type TimelineEditDraft = {
  label: string;
  startTime: string;
  endTime: string;
};

export type TimerCardVariant = Block["blockType"] | "empty" | "recurring_focus";

export type TimerCardProps = {
  title: ReactNode;
  /** Accessible name for the card as a whole. */
  ariaLabel?: string;
  variant: TimerCardVariant;
  timeText: string;
  labelText?: string;
  stateText?: string;
  helperText?: string;
  progressPercent?: number;
  progressDanger?: boolean;
  actions: ReactNode;
};

export type CalendarBoundsRect = { startHour: number; endHour: number; totalMinutes: number };
