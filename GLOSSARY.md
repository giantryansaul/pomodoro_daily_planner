# Pom Day

A one-day Pomodoro planner: you list what you want to get done, mark the time that's already taken, and place each task's pomodoros on the calendar yourself. Only recurring items go on the calendar by themselves, at the time you set for them.

## Language

### Taken time

**Fixed event**:
A one-off block of taken time on a single day, such as a meeting. Placing a task flows around it, and nothing moves it automatically.
_Avoid_: Appointment, busy block, calendar block

**Imported event**:
A fixed event that came from a calendar file the user uploaded, rather than being added by hand.
_Avoid_: Google event, synced event, external event

**Recurring calendar event**:
A daily instance of a recurring template that blocks time without holding pomodoros, such as Lunch.
_Avoid_: Repeating event, daily event

### Placing tasks

**Placed task**:
A task with some or all of its pomodoros on the calendar. The user places it by dropping it on the calendar, clicking the next open slot, or adding it from a calendar slot; its pomodoros stay where they were put until the user moves them, sends the task back to the list, or deletes it.
_Avoid_: Scheduled task, planned task

**Next open slot**:
The earliest gap of at least 30 free minutes that starts at or after now (or the day start, whichever is later) and ends by the day end. Clicking it places the first task that still has pomodoros off the calendar.
_Avoid_: Free slot, next gap
