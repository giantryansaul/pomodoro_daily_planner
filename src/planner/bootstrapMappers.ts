import type { FixedEvent, Task } from "../types";
import type { EventInput, TaskInput } from "./types";
import { newClientId } from "./ids";

export function mapStoreTasksToClientRows(tasks: Task[]): TaskInput[] {
  return tasks.map((task) => ({
    clientId: newClientId(),
    serverId: task.id,
    title: task.title,
    estimatedPomodoros: task.estimatedPomodoros ?? undefined,
    status: task.status,
  }));
}

export function mapStoreEventsToClientRows(events: FixedEvent[]): EventInput[] {
  return events.map((event) => ({
    clientId: newClientId(),
    serverId: event.id,
    title: event.title,
    startTime: event.startTimeIso.slice(11, 16),
    endTime: event.endTimeIso.slice(11, 16),
  }));
}
