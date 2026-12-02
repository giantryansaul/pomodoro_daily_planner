import { describe, expect, it } from "vitest";
import { generatePlan } from "./planner";
import type { FixedEvent, Task } from "./types";

function makeTask(id: string, title: string, priorityRank: number, estimatedPomodoros = 1): Task {
  return {
    id,
    dayPlanId: "day-1",
    title,
    notes: null,
    priorityRank,
    estimatedPomodoros,
    status: "pending",
  };
}

describe("generatePlan", () => {
  it("schedules by priority order", () => {
    const tasks = [makeTask("b", "Second", 2), makeTask("a", "First", 1)];
    const fixedEvents: FixedEvent[] = [];
    const result = generatePlan("2026-04-25", tasks, fixedEvents, "day-1");
    const firstFocus = result.blocks.find((block) => block.blockType === "focus");
    expect(firstFocus?.label).toBe("First");
  });

  it("returns unscheduled when insufficient time", () => {
    const tasks = [makeTask("a", "Big task", 1, 20)];
    const fixedEvents: FixedEvent[] = [
      {
        id: "evt-1",
        dayPlanId: "day-1",
        title: "Busy day",
        startTimeIso: "2026-04-25T07:00:00",
        endTimeIso: "2026-04-25T21:50:00",
      },
    ];
    const result = generatePlan("2026-04-25", tasks, fixedEvents, "day-1");
    expect(result.unscheduledTasks.length).toBeGreaterThan(0);
  });

  it("orders generated focus blocks before later fixed events chronologically", () => {
    const tasks = [makeTask("a", "First focus", 1)];
    const fixedEvents: FixedEvent[] = [
      {
        id: "evt-1",
        dayPlanId: "day-1",
        title: "Nine AM meeting",
        startTimeIso: "2026-04-25T09:00:00",
        endTimeIso: "2026-04-25T09:30:00",
      },
    ];

    const result = generatePlan("2026-04-25", tasks, fixedEvents, "day-1");

    expect(result.blocks[0].label).toBe("First focus");
    expect(result.blocks.map((block) => block.label)).toContain("Nine AM meeting");
  });

  it("keeps fixed events represented once on repeated generation", () => {
    const tasks = [makeTask("a", "First focus", 1)];
    const fixedEvents: FixedEvent[] = [
      {
        id: "evt-1",
        dayPlanId: "day-1",
        title: "Calendar hold",
        startTimeIso: "2026-04-25T11:00:00",
        endTimeIso: "2026-04-25T11:30:00",
      },
    ];

    const firstResult = generatePlan("2026-04-25", tasks, fixedEvents, "day-1");
    const secondResult = generatePlan("2026-04-25", tasks, fixedEvents, "day-1");

    expect(firstResult.blocks.filter((block) => block.label === "Calendar hold")).toHaveLength(1);
    expect(secondResult.blocks.filter((block) => block.label === "Calendar hold")).toHaveLength(1);
  });

  it("does not schedule focus and break sessions into fixed events", () => {
    const tasks = [makeTask("a", "Needs full block", 1)];
    const fixedEvents: FixedEvent[] = [
      {
        id: "evt-1",
        dayPlanId: "day-1",
        title: "Early meeting",
        startTimeIso: "2026-04-25T07:25:00",
        endTimeIso: "2026-04-25T08:00:00",
      },
    ];

    const result = generatePlan("2026-04-25", tasks, fixedEvents, "day-1");
    const focus = result.blocks.find((block) => block.blockType === "focus");
    const breakBlock = result.blocks.find((block) => block.blockType === "break");
    const fixedEventEnd = new Date(fixedEvents[0].endTimeIso).getTime();
    const focusStart = new Date(focus?.startTimeIso ?? "").getTime();
    const focusEnd = new Date(focus?.endTimeIso ?? "").getTime();
    const breakStart = new Date(breakBlock?.startTimeIso ?? "").getTime();
    const breakEnd = new Date(breakBlock?.endTimeIso ?? "").getTime();

    expect(focusStart).toBe(fixedEventEnd);
    expect(focusEnd - focusStart).toBe(25 * 60_000);
    expect(breakStart).toBe(focusEnd);
    expect(breakEnd - breakStart).toBe(5 * 60_000);
  });

  it("tiles recurring windows into focus+break and keeps task focus after the window", () => {
    const tasks = [makeTask("a", "Deep work", 1)];
    const fixedEvents: FixedEvent[] = [];
    const recurringEvents: FixedEvent[] = [
      {
        id: "rec-1",
        dayPlanId: "day-1",
        title: "Morning routine",
        startTimeIso: "2026-04-25T07:00:00",
        endTimeIso: "2026-04-25T07:30:00",
      },
    ];

    const result = generatePlan("2026-04-25", tasks, fixedEvents, "day-1", recurringEvents);
    const recurringFocus = result.blocks.find((block) => block.blockType === "focus" && block.sourceDailyRecurringId === "rec-1");
    const recurringBreak = result.blocks.find((block) => block.blockType === "break" && block.startTimeIso === recurringFocus?.endTimeIso);
    const taskFocus = result.blocks.find((block) => block.blockType === "focus" && block.sourceTaskId === "a");
    const recurringEnd = new Date(recurringEvents[0].endTimeIso).getTime();
    const taskFocusStart = new Date(taskFocus?.startTimeIso ?? "").getTime();

    expect(recurringFocus?.label).toBe("Morning routine");
    expect(recurringFocus?.sourceDailyRecurringId).toBe("rec-1");
    expect(recurringBreak?.label).toBe("Break");
    expect(taskFocusStart).toBeGreaterThanOrEqual(recurringEnd);
  });

  it("schedules two pomodoro cycles in a 60-minute recurring window", () => {
    const tasks: Task[] = [];
    const fixedEvents: FixedEvent[] = [];
    const recurringEvents: FixedEvent[] = [
      {
        id: "rec-long",
        dayPlanId: "day-1",
        title: "Deep routine",
        startTimeIso: "2026-04-25T12:00:00",
        endTimeIso: "2026-04-25T13:00:00",
      },
    ];

    const result = generatePlan("2026-04-25", tasks, fixedEvents, "day-1", recurringEvents);
    const recurringFocusBlocks = result.blocks.filter(
      (block) => block.blockType === "focus" && block.sourceDailyRecurringId === "rec-long",
    );
    const recurringBreakBlocks = result.blocks.filter(
      (block) => block.blockType === "break" && block.startTimeIso >= recurringEvents[0].startTimeIso,
    );

    expect(recurringFocusBlocks).toHaveLength(2);
    expect(recurringBreakBlocks.length).toBeGreaterThanOrEqual(2);
    expect(new Date(recurringFocusBlocks[1].startTimeIso).getTime() - new Date(recurringFocusBlocks[0].startTimeIso).getTime()).toBe(
      30 * 60_000,
    );
  });

  it("schedules three pomodoro cycles in a 90-minute recurring task window", () => {
    const tasks: Task[] = [];
    const fixedEvents: FixedEvent[] = [];
    const recurringEvents: FixedEvent[] = [
      {
        id: "rec-3p",
        dayPlanId: "day-1",
        title: "Triple block",
        startTimeIso: "2026-04-25T12:00:00",
        endTimeIso: "2026-04-25T13:30:00",
      },
    ];

    const result = generatePlan("2026-04-25", tasks, fixedEvents, "day-1", recurringEvents);
    const recurringFocusBlocks = result.blocks.filter(
      (block) => block.blockType === "focus" && block.sourceDailyRecurringId === "rec-3p",
    );
    expect(recurringFocusBlocks).toHaveLength(3);
  });

  it("adds recurring calendar events as a single recurring_event block (no pomodoro tiling)", () => {
    const tasks: Task[] = [];
    const fixedEvents: FixedEvent[] = [];
    const recurringCalendar: FixedEvent[] = [
      {
        id: "cal-rec-1",
        dayPlanId: "day-1",
        title: "Lunch",
        startTimeIso: "2026-04-25T12:30:00",
        endTimeIso: "2026-04-25T13:00:00",
      },
    ];
    const result = generatePlan("2026-04-25", tasks, fixedEvents, "day-1", [], recurringCalendar);
    const lunch = result.blocks.find((block) => block.blockType === "recurring_event");
    expect(lunch?.label).toBe("Lunch");
    expect(lunch?.sourceDailyRecurringId).toBe("cal-rec-1");
    expect(
      result.blocks.filter((block) => block.sourceDailyRecurringId === "cal-rec-1" && block.blockType === "focus"),
    ).toHaveLength(0);
  });

  it("respects a custom day planning window", () => {
    const tasks = [makeTask("a", "Windowed work", 1)];
    const fixedEvents: FixedEvent[] = [];
    const result = generatePlan("2026-04-25", tasks, fixedEvents, "day-1", [], [], {
      dayStartTimeHhmm: "10:00",
      dayEndTimeHhmm: "12:00",
    });
    const focus = result.blocks.find((block) => block.blockType === "focus");
    expect(focus?.startTimeIso).toBe(new Date("2026-04-25T10:00:00").toISOString());
  });

  it("honors preferred first focus start when the slot is free", () => {
    const tasks = [makeTask("task-pref", "Work", 1)];
    const fixedEvents: FixedEvent[] = [];
    const preferredIso = new Date("2026-04-25T14:00:00").toISOString();
    const result = generatePlan("2026-04-25", tasks, fixedEvents, "day-1", [], [], {}, {
      preferredFirstFocusStartIsoByTaskId: { "task-pref": preferredIso },
    });
    const focus = result.blocks.find((block) => block.blockType === "focus" && block.sourceTaskId === "task-pref");
    expect(focus?.startTimeIso).toBe(new Date("2026-04-25T14:00:00").toISOString());
  });

  it("slides past a fixed event that covers the preferred start", () => {
    const tasks = [makeTask("task-fb", "Work", 1)];
    const fixedEvents: FixedEvent[] = [
      {
        id: "evt-1",
        dayPlanId: "day-1",
        title: "All-hands",
        startTimeIso: "2026-04-25T09:00:00",
        endTimeIso: "2026-04-25T15:00:00",
      },
    ];
    const preferredIso = new Date("2026-04-25T10:00:00").toISOString();
    const result = generatePlan("2026-04-25", tasks, fixedEvents, "day-1", [], [], {}, {
      preferredFirstFocusStartIsoByTaskId: { "task-fb": preferredIso },
    });
    const focus = result.blocks.find((block) => block.blockType === "focus" && block.sourceTaskId === "task-fb");
    expect(focus?.startTimeIso).toBe(new Date(fixedEvents[0].endTimeIso).toISOString());
  });

  it("keeps a pinned task's later sessions next to its first one", () => {
    const tasks = [makeTask("long", "Long task", 1, 3)];
    const result = generatePlan("2026-04-25", tasks, [], "day-1", [], [], {}, {
      preferredFirstFocusStartIsoByTaskId: { long: new Date("2026-04-25T14:00:00").toISOString() },
    });
    const starts = result.blocks
      .filter((block) => block.blockType === "focus" && block.sourceTaskId === "long")
      .map((block) => block.startTimeIso);
    expect(starts).toEqual(
      ["14:00", "14:30", "15:00"].map((time) => new Date(`2026-04-25T${time}:00`).toISOString()),
    );
  });

  it("leaves the time before a pinned session free for other tasks", () => {
    const tasks = [makeTask("pinned", "Pinned", 1), makeTask("loose", "Loose", 2)];
    const result = generatePlan("2026-04-25", tasks, [], "day-1", [], [], {}, {
      preferredFirstFocusStartIsoByTaskId: { pinned: new Date("2026-04-25T14:00:00").toISOString() },
    });
    const loose = result.blocks.find((block) => block.sourceTaskId === "loose");
    expect(loose?.startTimeIso).toBe(new Date("2026-04-25T07:00:00").toISOString());
  });

  it("puts sessions back where the previous plan had them, without snapping", () => {
    const tasks = [makeTask("a", "Kept", 1, 2), makeTask("b", "New", 2)];
    const keptStarts = ["10:15", "16:45"].map((time) => new Date(`2026-04-25T${time}:00`).toISOString());
    const result = generatePlan("2026-04-25", tasks, [], "day-1", [], [], {}, {
      preferredFocusStartsIsoByTaskId: { a: keptStarts },
    });
    const starts = result.blocks
      .filter((block) => block.blockType === "focus" && block.sourceTaskId === "a")
      .map((block) => block.startTimeIso);
    expect(starts).toEqual(keptStarts);
    const unpinned = result.blocks.find((block) => block.sourceTaskId === "b");
    expect(unpinned?.startTimeIso).toBe(new Date("2026-04-25T07:00:00").toISOString());
  });

  it("lets pinned sessions claim their slot before higher-priority unpinned tasks", () => {
    const tasks = [makeTask("first", "First", 1), makeTask("pinned", "Pinned", 2)];
    const result = generatePlan("2026-04-25", tasks, [], "day-1", [], [], { dayStartTimeHhmm: "09:00", dayEndTimeHhmm: "12:00" }, {
      preferredFocusStartsIsoByTaskId: { pinned: [new Date("2026-04-25T09:00:00").toISOString()] },
    });
    const pinned = result.blocks.find((block) => block.sourceTaskId === "pinned");
    const first = result.blocks.find((block) => block.sourceTaskId === "first");
    expect(pinned?.startTimeIso).toBe(new Date("2026-04-25T09:00:00").toISOString());
    expect(first?.startTimeIso).toBe(new Date("2026-04-25T09:30:00").toISOString());
  });
});

describe("generatePlan: recurring task windows vs events", () => {
  const ms = (iso: string) => new Date(iso).getTime();
  const event: FixedEvent = {
    id: "ev", dayPlanId: "day-1", title: "event",
    startTimeIso: "2026-11-28T08:00:00", endTimeIso: "2026-11-28T09:00:00",
  };
  const readingWindow: FixedEvent = {
    id: "rec-read", dayPlanId: "day-1", title: "Read technical post",
    startTimeIso: "2026-11-28T07:30:00", endTimeIso: "2026-11-28T09:30:00",
  };

  it("slides recurring sessions past a fixed event, keeping the pomodoro count", () => {
    const result = generatePlan("2026-11-28", [], [event], "day-1", [readingWindow]);
    const focusStarts = result.blocks
      .filter((b) => b.blockType === "focus" && b.sourceDailyRecurringId === "rec-read")
      .map((b) => ms(b.startTimeIso));

    expect(focusStarts).toEqual([
      ms("2026-11-28T07:30:00"),
      ms("2026-11-28T09:00:00"),
      ms("2026-11-28T09:30:00"),
      ms("2026-11-28T10:00:00"),
    ]);
  });

  it("slides recurring sessions past a recurring calendar event", () => {
    const lunch: FixedEvent = { ...event, id: "lunch", title: "Lunch" };
    const result = generatePlan("2026-11-28", [], [], "day-1", [readingWindow], [lunch]);
    const overlapping = result.blocks.filter(
      (b) => b.blockType === "focus"
        && ms(b.startTimeIso) < ms(lunch.endTimeIso)
        && ms(b.endTimeIso) > ms(lunch.startTimeIso),
    );
    expect(overlapping).toHaveLength(0);
  });

  it("schedules tasks around where recurring sessions actually landed", () => {
    const result = generatePlan(
      "2026-11-28", [makeTask("a", "Deep work", 1)], [event], "day-1", [readingWindow], [],
      { dayStartTimeHhmm: "07:30", dayEndTimeHhmm: "19:00" },
    );
    const taskFocus = result.blocks.find((b) => b.sourceTaskId === "a");
    expect(ms(taskFocus!.startTimeIso)).toBe(ms("2026-11-28T10:30:00"));
  });
});
