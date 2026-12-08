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

export function mapStoreEventToClientRow(event: FixedEvent, clientId: string = newClientId()): EventInput {
  return {
    clientId,
    serverId: event.id,
    title: event.title,
    startTime: timeInputFromIso(event.startTimeIso),
    endTime: timeInputFromIso(event.endTimeIso),
    imported: event.source === "import",
  };
}

export function mapStoreEventsToClientRows(events: FixedEvent[]): EventInput[] {
  return events.map((event) => mapStoreEventToClientRow(event));
}
