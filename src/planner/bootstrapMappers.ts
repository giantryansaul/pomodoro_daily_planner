import type { FixedEvent, Task } from "../types";
import type { EventInput, TaskInput } from "./types";
import { newClientId } from "./ids";
import { timeInputFromIso } from "./time";

export function mapStoreTasksToClientRows(tasks: Task[]): TaskInput[] {
  return tasks.map((task) => ({
    clientId: newClientId(),
    serverId: task.id,
    title: task.title,
    estimatedPomodoros: task.estimatedPomodoros ?? undefined,
    status: task.status,
  }));
}

/**
 * Store events → editable event rows. Times are rendered in local HH:MM because stored ISO
 * strings may be local (`2026-11-28T10:00:00`, from calendar slots) or UTC (`…Z`, from
 * `dayStore.updateTimelineEvent`). Pass `previous` rows to keep their client ids stable.
 */
export function mapStoreEventsToClientRows(events: FixedEvent[], previous: EventInput[] = []): EventInput[] {
  const clientIdByServerId = new Map(
    previous.filter((row) => row.serverId).map((row) => [row.serverId as string, row.clientId]),
  );
  return events.map((event) => ({
    clientId: clientIdByServerId.get(event.id) ?? newClientId(),
    serverId: event.id,
    title: event.title,
    startTime: timeInputFromIso(event.startTimeIso),
    endTime: timeInputFromIso(event.endTimeIso),
  }));
}
