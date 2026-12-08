import type { Dispatch, SetStateAction } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import { extractImportInputs } from "../calendarImport/extractEvents";
import {
  CALENDAR_FILE_ERROR_MESSAGE,
  NO_EVENTS_IN_WINDOW_MESSAGE,
  defaultCalendarPicks,
  importWindowDates,
  needsOwnerEmail,
} from "../calendarImport/importFlow";
import { readCalendarFile } from "../calendarImport/readCalendarFile";
import type { CalendarSource, ImportInput } from "../calendarImport/types";
import { dayStore } from "../dayStore";
import { PLANNER_DATE_ISO } from "../planner/constants";
import type { EventInput } from "../planner/types";
import type { TimerSession } from "../types";

export type CalendarImportDialogState = {
  sources: CalendarSource[];
  picks: Record<string, boolean>;
  includeFree: boolean;
  needsEmail: boolean;
  ownerEmail: string;
};

/** A message under the Options menu: `error` when the import failed, `info` when it ran but found nothing. */
export type CalendarImportNotice = { text: string; tone: "error" | "info" };

export type CalendarImportDialogPatch = Partial<Pick<CalendarImportDialogState, "picks" | "includeFree" | "ownerEmail">>;

export type UseCalendarImportArgs = {
  dayStartTime: string;
  dayEndTime: string;
  /** Today's events; the status line counts the imported ones so deletes and clears stay reflected. */
  events: EventInput[];
  setTimer: Dispatch<SetStateAction<TimerSession | null>>;
  refreshEventsFromStore: () => Promise<void>;
  refreshTimelineAndRelated: (setTimer: Dispatch<SetStateAction<TimerSession | null>>) => Promise<void>;
  setUnscheduledCount: Dispatch<SetStateAction<number>>;
  /** Closes an open timeline edit, whose block a re-plan may have moved or removed. */
  clearTimelineEdit: () => void;
};

/** Reads a calendar export, lets the user pick calendars in a dialog, and imports the 7-day window. */
export function useCalendarImport({
  dayStartTime,
  dayEndTime,
  events,
  setTimer,
  refreshEventsFromStore,
  refreshTimelineAndRelated,
  setUnscheduledCount,
  clearTimelineEdit,
}: UseCalendarImportArgs) {
  const [lastImportedAt, setLastImportedAt] = useState<string | null>(null);
  const [dialog, setDialog] = useState<CalendarImportDialogState | null>(null);
  const [notice, setNotice] = useState<CalendarImportNotice | null>(null);
  /** The email stored by an earlier import; while set, the dialog never asks for one. */
  const rememberedEmailRef = useRef<string | null>(null);

  useEffect(() => {
    void dayStore.getCalendarImportRecord().then((record) => setLastImportedAt(record.lastImportedAt));
  }, []);

  const plannerWindow = { dayStartTimeHhmm: dayStartTime, dayEndTimeHhmm: dayEndTime };

  const chooseFile = useCallback(async (file: File): Promise<void> => {
    setNotice(null);
    let sources: CalendarSource[];
    try {
      sources = readCalendarFile(file.name, new Uint8Array(await file.arrayBuffer()));
    } catch {
      setNotice({ text: CALENDAR_FILE_ERROR_MESSAGE, tone: "error" });
      return;
    }
    const record = await dayStore.getCalendarImportRecord();
    rememberedEmailRef.current = record.ownerEmail;
    const picks = defaultCalendarPicks(sources, record.calendarPicks);
    setDialog({
      sources,
      picks,
      includeFree: record.includeFree,
      needsEmail: needsOwnerEmail(sources, picks, record.ownerEmail),
      ownerEmail: record.ownerEmail ?? "",
    });
  }, []);

  const updateDialog = useCallback((patch: CalendarImportDialogPatch): void => {
    setDialog((current) => {
      if (!current) return current;
      const next = { ...current, ...patch };
      return { ...next, needsEmail: needsOwnerEmail(next.sources, next.picks, rememberedEmailRef.current) };
    });
  }, []);

  const cancelImport = useCallback((): void => setDialog(null), []);

  const confirmImport = async (): Promise<void> => {
    if (!dialog) return;
    const { sources, picks, includeFree } = dialog;
    const ownerEmail = dialog.ownerEmail.trim() || null;
    setDialog(null);

    let pieces: ImportInput[];
    try {
      pieces = extractImportInputs(
        sources.filter((source) => picks[source.key]),
        { dates: importWindowDates(PLANNER_DATE_ISO), includeFree, fallbackOwnerEmail: ownerEmail },
      );
    } catch {
      setNotice({ text: CALENDAR_FILE_ERROR_MESSAGE, tone: "error" });
      return;
    }

    const record = await dayStore.getCalendarImportRecord();
    await dayStore.saveCalendarImportPrefs({
      calendarPicks: { ...record.calendarPicks, ...picks },
      includeFree,
      ownerEmail,
    });
    // Every calendar in the file is replaced, so an unticked one loses its earlier imported events.
    const { result } = await dayStore.importCalendarEvents(
      PLANNER_DATE_ISO,
      pieces,
      sources.map((source) => source.key),
      plannerWindow,
    );
    setUnscheduledCount(result.unscheduledTasks.length);
    await refreshEventsFromStore();
    await refreshTimelineAndRelated(setTimer);
    clearTimelineEdit();
    const saved = await dayStore.getCalendarImportRecord();
    setLastImportedAt(saved.lastImportedAt);
    // Still a successful import: the ticked calendars' earlier imported events are cleared.
    setNotice(pieces.length === 0 ? { text: NO_EVENTS_IN_WINDOW_MESSAGE, tone: "info" } : null);
  };

  const removeImported = async (): Promise<void> => {
    if (!window.confirm("Remove imported events from today and the coming days?")) return;
    const result = await dayStore.removeImportedEvents(PLANNER_DATE_ISO, plannerWindow);
    setUnscheduledCount(result.unscheduledTasks.length);
    await refreshEventsFromStore();
    await refreshTimelineAndRelated(setTimer);
    clearTimelineEdit();
    setLastImportedAt(null);
    setNotice(null);
  };

  const clearNotice = useCallback((): void => setNotice(null), []);

  return {
    status: { lastImportedAt, todayCount: events.filter((event) => event.imported).length },
    chooseFile,
    dialog,
    updateDialog,
    confirmImport,
    cancelImport,
    removeImported,
    notice,
    clearNotice,
  };
}
