import assert from 'node:assert/strict';
import test from 'node:test';
import { localCalendar, summarize } from '../src/core/days.js';
import { HOUR, MINUTE, toIso } from '../src/core/time.js';

const study = (start, end) => ({ t: 'study', start: toIso(start), end: toIso(end) });
const utc = (...parts) => Date.UTC(...parts);
const rows = result => Object.fromEntries(result.days.map(day => [day.key, day.studyMs]));

test('New York: the day the clocks go forward is 23 hours long and still one day', () => {
	process.env.TZ = 'America/New_York';
	const start = utc(2026, 2, 8, 5), end = utc(2026, 2, 9, 4); // local midnight to local midnight
	assert.equal(localCalendar.startOfDay(start + HOUR), start);
	assert.equal(localCalendar.addDays(start, 1), end);
	assert.equal(end - start, 23 * HOUR);

	const result = summarize([study(start - HOUR, end + HOUR)], { now: end + 2 * HOUR, goalMinutes: 60 });
	assert.deepEqual(rows(result), { '2026-03-09': HOUR, '2026-03-08': 23 * HOUR, '2026-03-07': HOUR });
});

test('New York: the day the clocks go back is 25 hours long and still one day', () => {
	process.env.TZ = 'America/New_York';
	const start = utc(2026, 10, 1, 4), end = utc(2026, 10, 2, 5);
	assert.equal(localCalendar.addDays(start, 1), end);
	assert.equal(end - start, 25 * HOUR);

	// 01:30 EDT to 01:30 EST is one real hour, although the wall clock shows the same time.
	const repeated = summarize([study(utc(2026, 10, 1, 5, 30), utc(2026, 10, 1, 6, 30))], { now: end, goalMinutes: 60 });
	assert.deepEqual(rows(repeated), { '2026-11-01': HOUR });
	assert.equal(repeated.days[0].goalMet, true);

	const whole = summarize([study(start, end)], { now: end, goalMinutes: 60 });
	assert.deepEqual(rows(whole), { '2026-11-01': 25 * HOUR });
});

test('Havana: a day whose midnight does not exist starts at the first instant that does', () => {
	process.env.TZ = 'America/Havana'; // clocks jump from 00:00 to 01:00 on 8 March 2026
	const firstInstant = utc(2026, 2, 8, 5);
	assert.equal(new Date(firstInstant).getHours(), 1, 'the zone data has the midnight change');
	assert.equal(localCalendar.startOfDay(firstInstant + 3 * HOUR), firstInstant);
	assert.equal(localCalendar.addDays(localCalendar.startOfDay(firstInstant - HOUR), 1), firstInstant);
	assert.equal(localCalendar.key(firstInstant), '2026-03-08');

	const result = summarize([study(firstInstant - 30 * MINUTE, firstInstant + 30 * MINUTE)], { now: firstInstant + 6 * HOUR, goalMinutes: 60 });
	assert.deepEqual(rows(result), { '2026-03-08': 30 * MINUTE, '2026-03-07': 30 * MINUTE });
});

test('Kolkata: a zone with a half-hour offset splits at its own midnight', () => {
	process.env.TZ = 'Asia/Kolkata'; // UTC+05:30, no daylight saving
	const midnight = utc(2026, 10, 26, 18, 30); // 27 November 00:00 in Kolkata
	assert.equal(localCalendar.startOfDay(midnight + HOUR), midnight);
	const result = summarize([study(midnight - 20 * MINUTE, midnight + 25 * MINUTE)], { now: midnight + 2 * HOUR, goalMinutes: 60 });
	assert.deepEqual(rows(result), { '2026-11-27': 25 * MINUTE, '2026-11-26': 20 * MINUTE });
	assert.equal(result.today.key, '2026-11-27');
});

test('New York: time by session adds up on the 23-hour and on the 25-hour day', () => {
	process.env.TZ = 'America/New_York';
	const session = 'chat_mb2k1x9q_1a2b3c4d';
	for (const [start, end] of [[utc(2026, 2, 8, 5), utc(2026, 2, 9, 4)], [utc(2026, 10, 1, 4), utc(2026, 10, 2, 5)]]) {
		// One stretch from an hour before the day to an hour after it, all in one session.
		const result = summarize([{ ...study(start - HOUR, end + HOUR), session }], { now: end + 2 * HOUR, goalMinutes: 60 });
		assert.deepEqual(result.bySession.today, { sessions: [{ id: session, ms: HOUR }], outsideMs: 0, unrecordedMs: 0 });
		assert.deepEqual(result.bySession.all, { sessions: [{ id: session, ms: end - start + 2 * HOUR }], outsideMs: 0, unrecordedMs: 0 });
		assert.equal(result.bySession.last7.sessions[0].ms, result.last7Ms);
	}
});
