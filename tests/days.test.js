process.env.TZ = 'America/New_York'; // before any Date is made: these tests are about local days

import assert from 'node:assert/strict';
import test from 'node:test';
import { localCalendar, normalizeEntries, summarize } from '../src/core/days.js';
import { HOUR, MINUTE, toIso } from '../src/core/time.js';

/** A local wall-clock time in the test zone, as epoch milliseconds. */
const local = (month, day, hour = 0, minute = 0, second = 0) => new Date(2026, month - 1, day, hour, minute, second).getTime();
const study = (start, end) => ({ t: 'study', start: toIso(start), end: toIso(end) });
const taken = (start, minutes = 5, kind = 'short') => ({ t: 'break', start: toIso(start), end: toIso(start + minutes * MINUTE), plannedMs: minutes * MINUTE, kind });
const skipped = (at, kind = 'short') => ({ t: 'skip', at: toIso(at), kind });
const goal = (at, minutes) => ({ t: 'goal', at: toIso(at), minutes });
const NOW = local(11, 27, 20, 0); // Friday 27 November 2026, 8 pm in New York
const summary = (entries, options = {}) => summarize(entries, { now: NOW, goalMinutes: 60, ...options });

test('the test zone is in force', () => {
	assert.equal(new Date(NOW).getTimezoneOffset(), 300);
	assert.equal(toIso(NOW), '2026-11-28T01:00:00.000Z', '8 pm local is already tomorrow in UTC');
});

test('the local calendar steps through days', () => {
	const friday = localCalendar.startOfDay(NOW);
	assert.equal(friday, local(11, 27));
	assert.equal(localCalendar.key(friday), '2026-11-27');
	assert.equal(localCalendar.addDays(friday, -1), local(11, 26));
	assert.equal(localCalendar.addDays(friday, 4), local(12, 1));
});

test('nothing recorded gives zeros and no rows', () => {
	const result = summary([]);
	assert.deepEqual(result.today, { dayStart: local(11, 27), key: '2026-11-27', studyMs: 0, taken: 0, skipped: 0, goalMinutes: 60, goalMet: false });
	assert.equal(result.last7Ms, 0);
	assert.equal(result.allTimeMs, 0);
	assert.equal(result.streakDays, 0);
	assert.deepEqual(result.days, []);
	assert.equal(result.chart.length, 14);
	assert.ok(result.chart.every(day => day.studyMs === 0));
});

test('a stretch across local midnight is split between the two days', () => {
	const result = summary([study(local(11, 26, 23, 40), local(11, 27, 0, 25))]);
	assert.equal(result.today.studyMs, 25 * MINUTE);
	assert.deepEqual(result.days.map(day => [day.key, day.studyMs]), [['2026-11-27', 25 * MINUTE], ['2026-11-26', 20 * MINUTE]]);
	assert.equal(result.allTimeMs, 45 * MINUTE);
});

test('an evening stretch belongs to the local day, not the UTC day', () => {
	// 9 pm to 10 pm in New York is 02:00 to 03:00 UTC on the next date.
	const result = summary([study(local(11, 26, 21), local(11, 26, 22))]);
	assert.deepEqual(result.days.map(day => day.key), ['2026-11-26']);
});

test('totals cover today, the last seven days and all time', () => {
	const result = summary([
		study(local(10, 1, 9), local(10, 1, 11)),            // 2 h, long ago
		study(local(11, 20, 9), local(11, 20, 10)),          // 1 h, eight days back counting today
		study(local(11, 21, 9), local(11, 21, 9, 30)),       // 30 min, the seventh day
		study(local(11, 27, 9), local(11, 27, 9, 45)),       // 45 min today
		study(local(11, 27, 14), local(11, 27, 14, 27)),     // 27 min today
	]);
	assert.equal(result.today.studyMs, 72 * MINUTE);
	assert.equal(result.last7Ms, 102 * MINUTE);
	assert.equal(result.allTimeMs, 2 * HOUR + HOUR + 102 * MINUTE);
});

test('breaks belong to the day they started on', () => {
	const result = summary([
		study(local(11, 26, 22), local(11, 26, 23, 58)),
		taken(local(11, 26, 23, 58)),                         // runs past midnight
		skipped(local(11, 27, 10)),
		taken(local(11, 27, 11), 15, 'long'),
		study(local(11, 27, 9), local(11, 27, 11)),
	]);
	assert.deepEqual([result.today.taken, result.today.skipped], [1, 1]);
	const thursday = result.days.find(day => day.key === '2026-11-26');
	assert.deepEqual([thursday.taken, thursday.skipped], [1, 0]);
});

test('each day is judged against the goal that was set at the end of that day', () => {
	const entries = [
		goal(local(11, 1, 8), 60),
		study(local(11, 24, 9), local(11, 24, 9, 45)),        // 45 min against 60: not met
		goal(local(11, 25, 12), 30),
		study(local(11, 25, 9), local(11, 25, 9, 45)),        // 45 min against 30: met
		study(local(11, 26, 9), local(11, 26, 9, 30)),        // exactly 30 against 30: met
	];
	const result = summary(entries, { goalMinutes: 30 });
	const byKey = Object.fromEntries(result.days.map(day => [day.key, day]));
	assert.deepEqual([byKey['2026-11-24'].goalMinutes, byKey['2026-11-24'].goalMet], [60, false]);
	assert.deepEqual([byKey['2026-11-25'].goalMinutes, byKey['2026-11-25'].goalMet], [30, true]);
	assert.deepEqual([byKey['2026-11-26'].goalMinutes, byKey['2026-11-26'].goalMet], [30, true]);
});

test('today is judged against the current setting', () => {
	const entries = [goal(local(11, 1, 8), 60), study(local(11, 27, 9), local(11, 27, 9, 45))];
	assert.equal(summary(entries, { goalMinutes: 30 }).today.goalMet, true);
	assert.equal(summary(entries, { goalMinutes: 60 }).today.goalMet, false);
	assert.equal(summary(entries, { goalMinutes: 60 }).today.goalMinutes, 60);
});

test('days before the first recorded goal use that first goal', () => {
	const result = summary([study(local(11, 20, 9), local(11, 20, 9, 45)), goal(local(11, 22, 8), 30)]);
	assert.deepEqual([result.days[0].goalMinutes, result.days[0].goalMet], [30, true]);
});

test('the streak ends today when today met the goal', () => {
	const hour = day => study(local(11, day, 9), local(11, day, 10));
	const result = summary([goal(local(11, 1, 8), 60), hour(24), hour(25), hour(26), hour(27)]);
	assert.equal(result.today.goalMet, true);
	assert.equal(result.streakDays, 4);
});

test('the streak ends yesterday while today has not met the goal yet', () => {
	const hour = day => study(local(11, day, 9), local(11, day, 10));
	const result = summary([goal(local(11, 1, 8), 60), hour(24), hour(25), hour(26), study(local(11, 27, 9), local(11, 27, 9, 10))]);
	assert.equal(result.today.goalMet, false);
	assert.equal(result.streakDays, 3);
});

test('a missed day breaks the streak', () => {
	const hour = day => study(local(11, day, 9), local(11, day, 10));
	assert.equal(summary([goal(local(11, 1, 8), 60), hour(23), hour(24), hour(26), hour(27)]).streakDays, 2);
	assert.equal(summary([goal(local(11, 1, 8), 60), hour(23), hour(24)]).streakDays, 0);
});

test('with the goal off there is no streak and no day meets a goal', () => {
	const hour = day => study(local(11, day, 9), local(11, day, 10));
	const result = summary([goal(local(11, 1, 8), 0), hour(26), hour(27)], { goalMinutes: 0 });
	assert.equal(result.streakDays, 0);
	assert.equal(result.today.goalMet, false);
	assert.ok(result.days.every(day => !day.goalMet));
});

test('the chart has fourteen days, oldest first, ending today', () => {
	const result = summary([study(local(11, 14, 9), local(11, 14, 10)), study(local(11, 27, 9), local(11, 27, 9, 30)), study(local(11, 13, 9), local(11, 13, 10))]);
	assert.equal(result.chart.length, 14);
	assert.equal(result.chart[0].key, '2026-11-14');
	assert.equal(result.chart[13].key, '2026-11-27');
	assert.deepEqual(result.chart.map(day => day.studyMs / MINUTE), [60, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 30]);
	assert.equal(result.chart[13].dayStart, local(11, 27));
});

test('the table lists only days with study time, newest first', () => {
	const result = summary([skipped(local(11, 25, 10)), study(local(11, 24, 9), local(11, 24, 10)), study(local(11, 26, 9), local(11, 26, 10))]);
	assert.deepEqual(result.days.map(day => day.key), ['2026-11-26', '2026-11-24']);
});

test('just after midnight a new day has begun', () => {
	const result = summarize([study(local(11, 27, 23), local(11, 27, 23, 50))], { now: local(11, 28, 0, 0, 30), goalMinutes: 60 });
	assert.equal(result.today.key, '2026-11-28');
	assert.equal(result.today.studyMs, 0);
	assert.equal(result.chart[12].studyMs, 50 * MINUTE);
});

test('entries are cleaned before they are counted', () => {
	const good = study(local(11, 27, 9), local(11, 27, 9, 30));
	const longer = study(local(11, 27, 9), local(11, 27, 9, 45));
	const cleaned = normalizeEntries([
		longer, good,                                               // same start: the longer one wins
		study(local(11, 27, 12), local(11, 27, 11)),                // ends before it starts
		study(local(11, 27, 13), local(11, 27, 13)),                // no length
		{ t: 'study', start: 'yesterday', end: toIso(NOW) },        // not an instant
		{ t: 'study', start: toIso(NOW) },                          // no end
		{ t: 'mystery', at: toIso(NOW) },                           // from a newer version
		{ t: 'break', start: toIso(NOW), end: toIso(NOW - 1), plannedMs: 1, kind: 'short' },
		{ t: 'break', start: toIso(NOW), end: toIso(NOW + 1), plannedMs: 1, kind: 'nap' },
		{ t: 'skip', at: toIso(NOW) },                              // no kind
		{ t: 'goal', at: toIso(NOW), minutes: -5 },
		{ t: 'goal', at: toIso(NOW), minutes: 2.5 },
		null, 'text', 7,
		taken(local(11, 27, 10)),
		skipped(local(11, 27, 8)),
		goal(local(11, 27, 7), 45),
	]);
	assert.deepEqual(cleaned, [goal(local(11, 27, 7), 45), skipped(local(11, 27, 8)), longer, taken(local(11, 27, 10))]);
	assert.equal(summary([longer, good]).today.studyMs, 45 * MINUTE, 'a duplicate start is counted once');
});

const A = 'chat_mb2k1x9q_1a2b3c4d', B = 'chat_mb2k2z00_9f8e7d6c';
/** A stretch counted in a session, or outside sessions when `session` is null. */
const counted = (start, end, session) => ({ ...study(start, end), session });
const rangeTotal = range => range.sessions.reduce((total, session) => total + session.ms, 0) + range.outsideMs + range.unrecordedMs;
const NOTHING = { sessions: [], outsideMs: 0, unrecordedMs: 0 };

test('time by session covers today, the last seven days and all time', () => {
	const result = summary([
		study(local(10, 1, 9), local(10, 1, 11)),                  // 2 h long ago, written by 0.1.0
		counted(local(11, 20, 9), local(11, 20, 10), A),           // 1 h in A, eight days back counting today
		counted(local(11, 21, 9), local(11, 21, 9, 30), A),        // 30 min in A, the seventh day
		counted(local(11, 25, 9), local(11, 25, 9, 20), B),        // 20 min in B
		counted(local(11, 26, 9), local(11, 26, 9, 5), null),      // 5 min outside sessions
		counted(local(11, 27, 9), local(11, 27, 9, 45), A),        // 45 min in A today
		counted(local(11, 27, 14), local(11, 27, 14, 27), B),      // 27 min in B today
		counted(local(11, 27, 15), local(11, 27, 15, 3), null),    // 3 min outside sessions today
		study(local(11, 27, 16), local(11, 27, 16, 10)),           // 10 min not recorded today
	]);
	assert.deepEqual(result.bySession.today, { sessions: [{ id: A, ms: 45 * MINUTE }, { id: B, ms: 27 * MINUTE }], outsideMs: 3 * MINUTE, unrecordedMs: 10 * MINUTE });
	assert.deepEqual(result.bySession.last7, { sessions: [{ id: A, ms: 75 * MINUTE }, { id: B, ms: 47 * MINUTE }], outsideMs: 8 * MINUTE, unrecordedMs: 10 * MINUTE });
	assert.deepEqual(result.bySession.all, { sessions: [{ id: A, ms: 135 * MINUTE }, { id: B, ms: 47 * MINUTE }], outsideMs: 8 * MINUTE, unrecordedMs: 130 * MINUTE });
});

test('every range adds up to the total of that range, to the millisecond', () => {
	const result = summary([
		study(local(9, 3, 9) + 1, local(9, 3, 10) + 778),
		counted(local(11, 21, 23, 50) + 137, local(11, 22, 0, 9) + 911, A), // across midnight, on the edge of the seven days
		counted(local(11, 24, 8) + 5, local(11, 24, 8, 17) + 3, B),
		counted(local(11, 26, 23, 59) + 999, local(11, 27, 0, 0) + 1, null), // two milliseconds across midnight
		counted(local(11, 27, 9) + 13, local(11, 27, 9, 45) + 7, A),
		counted(local(11, 27, 9, 45) + 7, local(11, 27, 9, 46) + 600, B),
		study(local(11, 27, 12) + 501, local(11, 27, 12, 4) + 2),
	]);
	assert.equal(rangeTotal(result.bySession.today), result.today.studyMs);
	assert.equal(rangeTotal(result.bySession.last7), result.last7Ms);
	assert.equal(rangeTotal(result.bySession.all), result.allTimeMs);
	assert.ok(result.today.studyMs % MINUTE !== 0, 'the numbers are not round');
});

test('a stretch across local midnight stays with its session on both days', () => {
	const result = summary([counted(local(11, 26, 23, 40), local(11, 27, 0, 25), A)]);
	assert.deepEqual(result.bySession.today, { ...NOTHING, sessions: [{ id: A, ms: 25 * MINUTE }] });
	assert.deepEqual(result.bySession.all, { ...NOTHING, sessions: [{ id: A, ms: 45 * MINUTE }] });
});

test('with nothing recorded every range is empty', () => {
	assert.deepEqual(summary([]).bySession, { today: NOTHING, last7: NOTHING, all: NOTHING });
});

test('entries written by 0.1.0 all count as not recorded', () => {
	const result = summary([study(local(11, 26, 9), local(11, 26, 10)), study(local(11, 27, 9), local(11, 27, 9, 30))]);
	assert.deepEqual(result.bySession.today, { ...NOTHING, unrecordedMs: 30 * MINUTE });
	assert.deepEqual(result.bySession.all, { ...NOTHING, unrecordedMs: 90 * MINUTE });
});

test('a session that cannot be read counts as not recorded, and its time still counts', () => {
	const damaged = [12, '', 'a.b', {}, [A], true].map((session, index) => counted(local(11, 27, 9 + index), local(11, 27, 9 + index, 10), session));
	const result = summary(damaged);
	assert.equal(result.today.studyMs, 60 * MINUTE);
	assert.deepEqual(result.bySession.today, { ...NOTHING, unrecordedMs: 60 * MINUTE });
});

test('sessions come longest first, and equal times in the order of their ids', () => {
	const result = summary([
		counted(local(11, 27, 9), local(11, 27, 9, 10), 'chat_c'),
		counted(local(11, 27, 10), local(11, 27, 10, 10), 'chat_a'),
		counted(local(11, 27, 11), local(11, 27, 11, 30), 'chat_b'),
	]);
	assert.deepEqual(result.bySession.today.sessions.map(session => session.id), ['chat_b', 'chat_a', 'chat_c']);
});

test('an id that looks like a built-in name is an id like any other', () => {
	const result = summary([
		counted(local(11, 27, 9), local(11, 27, 9, 10), '__proto__'),
		counted(local(11, 27, 10), local(11, 27, 10, 20), 'constructor'),
	]);
	assert.deepEqual(result.bySession.today, { ...NOTHING, sessions: [{ id: 'constructor', ms: 20 * MINUTE }, { id: '__proto__', ms: 10 * MINUTE }] });
});

test('of two entries with one start only the longer one is counted for its session', () => {
	// What a crash in the middle of a move leaves behind.
	const result = summary([counted(local(11, 27, 9), local(11, 27, 9, 30), A), counted(local(11, 27, 9), local(11, 27, 9, 25), A)]);
	assert.deepEqual(result.bySession.today, { ...NOTHING, sessions: [{ id: A, ms: 30 * MINUTE }] });
});
