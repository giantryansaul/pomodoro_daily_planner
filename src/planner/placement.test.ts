process.env.TZ = 'America/Los_Angeles';

import { describe, expect, it } from 'vitest';
import type { ScheduleBlock } from '../types';
import {
  busyRangesFromTimeline,
  ceilToFiveMinutes,
  focusAndBreakBlocks,
  nextOpenSlot,
  placePomodoros,
  roundToFiveMinutes,
} from './placement';

const MIN = 60_000;
const at = (hhmm: string, seconds = 0) =>
  new Date(`2026-12-13T${hhmm}:${String(seconds).padStart(2, '0')}`).getTime();

describe('placePomodoros', () => {
  it("the user's example: 3 pomodoros around a one-hour event", () => {
    const { placed, unplacedCount } = placePomodoros({
      startMs: at('10:00'),
      count: 3,
      busy: [{ startMs: at('10:30'), endMs: at('11:30') }],
      dayEndMs: at('22:00'),
    });
    expect(placed.map((p) => p.focusStartMs)).toEqual([at('10:00'), at('11:30'), at('12:00')]);
    expect(unplacedCount).toBe(0);
  });

  it('dropping inside an event starts after it', () => {
    const { placed } = placePomodoros({
      startMs: at('10:15'),
      count: 1,
      busy: [{ startMs: at('10:00'), endMs: at('11:00') }],
      dayEndMs: at('22:00'),
    });
    expect(placed[0].focusStartMs).toBe(at('11:00'));
  });

  it('skips a gap shorter than 30 minutes', () => {
    const { placed } = placePomodoros({
      startMs: at('10:00'),
      count: 1,
      busy: [{ startMs: at('10:20'), endMs: at('10:40') }],
      dayEndMs: at('22:00'),
    });
    expect(placed[0].focusStartMs).toBe(at('10:40'));
  });

  it('places back to back with no gaps', () => {
    const { placed } = placePomodoros({
      startMs: at('09:00'),
      count: 2,
      busy: [],
      dayEndMs: at('22:00'),
    });
    expect(placed.map((p) => p.focusStartMs)).toEqual([at('09:00'), at('09:30')]);
    expect(placed.map((p) => p.breakEndMs)).toEqual([at('09:30'), at('10:00')]);
    for (const p of placed) expect(p.focusEndMs - p.focusStartMs).toBe(25 * MIN);
  });

  it('stops at the day end', () => {
    const { placed, unplacedCount } = placePomodoros({
      startMs: at('21:00'),
      count: 3,
      busy: [],
      dayEndMs: at('22:00'),
    });
    expect(placed).toHaveLength(2);
    expect(unplacedCount).toBe(1);
  });

  it('places nothing at or after the day end', () => {
    const { placed, unplacedCount } = placePomodoros({
      startMs: at('22:00'),
      count: 2,
      busy: [],
      dayEndMs: at('22:00'),
    });
    expect(placed).toHaveLength(0);
    expect(unplacedCount).toBe(2);
  });

  it('rounds the start to 5 minutes', () => {
    const run = (hhmm: string) =>
      placePomodoros({ startMs: at(hhmm), count: 1, busy: [], dayEndMs: at('22:00') }).placed[0]
        .focusStartMs;
    expect(run('10:02')).toBe(at('10:00'));
    expect(run('10:03')).toBe(at('10:05'));
  });

  it('spills past an event that ends off a 5-minute mark onto the next mark', () => {
    const { placed } = placePomodoros({
      startMs: at('09:30'),
      count: 2,
      busy: [{ startMs: at('09:40'), endMs: at('10:08') }],
      dayEndMs: at('22:00'),
    });
    expect(placed.map((p) => p.focusStartMs)).toEqual([at('10:10'), at('10:40')]);
  });
});

describe('five-minute rounding', () => {
  it('roundToFiveMinutes picks the nearest mark', () => {
    expect(roundToFiveMinutes(at('10:02'))).toBe(at('10:00'));
    expect(roundToFiveMinutes(at('10:03'))).toBe(at('10:05'));
  });

  it('ceilToFiveMinutes keeps 10:05, and turns 10:05:01 into 10:10', () => {
    expect(ceilToFiveMinutes(at('10:05'))).toBe(at('10:05'));
    expect(ceilToFiveMinutes(at('10:05', 1))).toBe(at('10:10'));
  });
});

describe('nextOpenSlot', () => {
  it('finds the first 30-minute gap from now', () => {
    expect(
      nextOpenSlot({
        nowMs: at('10:02'),
        dayStartMs: at('07:00'),
        dayEndMs: at('22:00'),
        busy: [
          { startMs: at('10:00'), endMs: at('10:20') },
          { startMs: at('10:40'), endMs: at('12:00') },
        ],
      }),
    ).toEqual({ startMs: at('12:00'), endMs: at('22:00') });
  });

  it('starts at the day start when now is earlier', () => {
    const slot = nextOpenSlot({
      nowMs: at('06:00'),
      dayStartMs: at('07:00'),
      dayEndMs: at('22:00'),
      busy: [],
    });
    expect(slot?.startMs).toBe(at('07:00'));
  });

  it('returns null when the day is over', () => {
    expect(
      nextOpenSlot({ nowMs: at('22:10'), dayStartMs: at('07:00'), dayEndMs: at('22:00'), busy: [] }),
    ).toBeNull();
  });
});

const block = (id: string, blockType: ScheduleBlock['blockType'], start: string, end: string) =>
  ({
    id,
    dayPlanId: 'day',
    sourceTaskId: null,
    sourceDailyRecurringId: null,
    sourceEventId: null,
    blockType,
    label: id,
    startTimeIso: new Date(at(start)).toISOString(),
    endTimeIso: new Date(at(end)).toISOString(),
    sequenceIndex: 0,
    status: 'planned',
  }) as ScheduleBlock;

describe('busyRangesFromTimeline', () => {
  it('excludes the given ids', () => {
    const blocks = [
      block('a', 'focus', '10:00', '10:25'),
      block('b', 'break', '10:25', '10:30'),
      block('c', 'fixed_event', '11:00', '12:00'),
    ];
    expect(busyRangesFromTimeline(blocks, new Set(['b']))).toEqual([
      { startMs: at('10:00'), endMs: at('10:25') },
      { startMs: at('11:00'), endMs: at('12:00') },
    ]);
    expect(busyRangesFromTimeline(blocks)).toHaveLength(3);
  });
});

describe('focusAndBreakBlocks', () => {
  it("gives the break the pomodoro's source ids", () => {
    const blocks = focusAndBreakBlocks(
      [{ focusStartMs: at('10:00'), focusEndMs: at('10:25'), breakEndMs: at('10:30') }],
      { dayPlanId: 'day', label: 'Write', sourceTaskId: 't1', sourceDailyRecurringId: 'r1' },
    );
    expect(blocks.map((b) => b.blockType)).toEqual(['focus', 'break']);
    expect(blocks.map((b) => b.label)).toEqual(['Write', 'Break']);
    for (const b of blocks) {
      expect(b.sourceTaskId).toBe('t1');
      expect(b.sourceDailyRecurringId).toBe('r1');
      expect(b.status).toBe('planned');
      expect(b.sequenceIndex).toBe(0);
    }
    expect(blocks[1].startTimeIso).toBe(new Date(at('10:25')).toISOString());
    expect(blocks[1].endTimeIso).toBe(new Date(at('10:30')).toISOString());
  });
});
