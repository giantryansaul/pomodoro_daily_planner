import { describe, expect, it } from 'vitest';
import type { FixedEvent } from '../types';
import { mergeImportedEvents } from './mergeImported';
import type { ImportInput } from './types';

const DAY = 'day-1';

function existing(over: Partial<FixedEvent> & { id: string }): FixedEvent {
  return {
    dayPlanId: DAY,
    title: 'Old',
    startTimeIso: '2026-12-07T17:00:00.000Z',
    endTimeIso: '2026-12-07T18:00:00.000Z',
    source: 'import',
    calendarKey: 'A',
    externalId: 'uid|x',
    ...over,
  };
}

function incoming(over: Partial<ImportInput> = {}): ImportInput {
  return {
    calendarKey: 'A',
    externalId: 'uid|x',
    dateIso: '2026-12-07',
    title: 'New',
    startTimeIso: '2026-12-07T19:00:00.000Z',
    endTimeIso: '2026-12-07T20:00:00.000Z',
    ...over,
  };
}

function run(args: {
  existing?: FixedEvent[];
  incoming?: ImportInput[];
  replaced?: string[];
  dismissed?: string[];
}) {
  let n = 0;
  return mergeImportedEvents({
    existing: args.existing ?? [],
    incoming: args.incoming ?? [],
    replacedCalendarKeys: new Set(args.replaced ?? ['A']),
    dismissedExternalIds: new Set(args.dismissed ?? []),
    dayPlanId: DAY,
    newId: () => `new-${++n}`,
  });
}

describe('mergeImportedEvents', () => {
  it('keeps manual events untouched', () => {
    const manual: FixedEvent = {
      id: 'm1',
      dayPlanId: DAY,
      title: 'Dentist',
      startTimeIso: '2026-12-07T21:00:00.000Z',
      endTimeIso: '2026-12-07T22:00:00.000Z',
    };
    const { events, removedIds } = run({ existing: [manual], incoming: [incoming()] });
    expect(events).toContainEqual(manual);
    expect(removedIds).toEqual([]);
  });

  it('inserts unmatched incoming events as imports with a new id', () => {
    const { events } = run({ incoming: [incoming()] });
    expect(events).toEqual([
      {
        id: 'new-1',
        dayPlanId: DAY,
        title: 'New',
        startTimeIso: '2026-12-07T19:00:00.000Z',
        endTimeIso: '2026-12-07T20:00:00.000Z',
        source: 'import',
        calendarKey: 'A',
        externalId: 'uid|x',
      },
    ]);
  });

  it('updates a matched event in place and keeps its id', () => {
    const { events, removedIds } = run({
      existing: [existing({ id: 'e1' })],
      incoming: [incoming()],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      id: 'e1',
      title: 'New',
      startTimeIso: '2026-12-07T19:00:00.000Z',
      endTimeIso: '2026-12-07T20:00:00.000Z',
    });
    expect(removedIds).toEqual([]);
  });

  it('removes events of a replaced calendar that are no longer present', () => {
    const { events, removedIds } = run({ existing: [existing({ id: 'e1' })] });
    expect(events).toEqual([]);
    expect(removedIds).toEqual(['e1']);
  });

  it('keeps events of a calendar that was not in the file', () => {
    const { events, removedIds } = run({
      existing: [existing({ id: 'e1', calendarKey: 'B' })],
      replaced: ['A'],
    });
    expect(events.map((e) => e.id)).toEqual(['e1']);
    expect(removedIds).toEqual([]);
  });

  it('removes all events of a calendar that is in the file but unticked', () => {
    const { events, removedIds } = run({
      existing: [existing({ id: 'e1', calendarKey: 'B' })],
      replaced: ['A', 'B'],
      incoming: [],
    });
    expect(events).toEqual([]);
    expect(removedIds).toEqual(['e1']);
  });

  it('does not re-add a dismissed event', () => {
    const { events } = run({ incoming: [incoming()], dismissed: ['uid|x'] });
    expect(events).toEqual([]);
  });

  it('moves an event to another calendar without duplicating it', () => {
    const { events, removedIds } = run({
      existing: [existing({ id: 'e1', calendarKey: 'A' })],
      incoming: [incoming({ calendarKey: 'B' })],
      replaced: ['B'],
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ id: 'e1', calendarKey: 'B' });
    expect(removedIds).toEqual([]);
  });

  it('dedupes incoming events by externalId', () => {
    const { events } = run({ incoming: [incoming(), incoming({ title: 'Dup' })] });
    expect(events).toHaveLength(1);
  });

  it('drops zero-length incoming pieces', () => {
    const { events } = run({
      incoming: [incoming({ endTimeIso: '2026-12-07T19:00:00.000Z' })],
    });
    expect(events).toEqual([]);
  });
});
