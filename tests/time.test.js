import assert from 'node:assert/strict';
import test from 'node:test';
import { HOUR, MINUTE, SECOND, formatClock, formatDuration, isInstant, toIso, toMs } from '../src/core/time.js';

test('instants round-trip as ISO 8601 UTC', () => {
	const ms = Date.UTC(2026, 10, 27, 9, 24, 13, 250);
	assert.equal(toIso(ms), '2026-11-27T09:24:13.250Z');
	assert.equal(toMs('2026-11-27T09:24:13.250Z'), ms);
	assert.equal(toMs('2026-11-27T09:24:13Z'), ms - 250);
});

test('only UTC instants are accepted', () => {
	assert.equal(isInstant('2026-11-27T09:24:13.250Z'), true);
	for (const value of ['2026-11-27T09:24:13', '2026-11-27T09:24:13+01:00', '2026-11-27', 'yesterday', '', 12, null, undefined, {}]) {
		assert.equal(isInstant(value), false, `rejects ${JSON.stringify(value)}`);
		assert.throws(() => toMs(value), TypeError);
	}
	assert.throws(() => toIso(Number.NaN), TypeError);
	assert.throws(() => toIso('2026-11-27T09:24:13Z'), TypeError);
});

test('clock text counts minutes and seconds, then hours', () => {
	assert.equal(formatClock(0), '0:00');
	assert.equal(formatClock(999), '0:00');
	assert.equal(formatClock(47 * SECOND), '0:47');
	assert.equal(formatClock(24 * MINUTE + 13 * SECOND), '24:13');
	assert.equal(formatClock(59 * MINUTE + 59 * SECOND + 999), '59:59');
	assert.equal(formatClock(HOUR + 4 * MINUTE + 13 * SECOND), '1:04:13');
	assert.equal(formatClock(-5 * SECOND), '0:00');
});

test('duration text uses whole minutes, rounded down', () => {
	assert.equal(formatDuration(0), '0 min');
	assert.equal(formatDuration(59 * SECOND), '0 min');
	assert.equal(formatDuration(48 * MINUTE + 59 * SECOND), '48 min');
	assert.equal(formatDuration(HOUR), '1 h');
	assert.equal(formatDuration(HOUR + 5 * MINUTE), '1 h 05 min');
	assert.equal(formatDuration(HOUR + 12 * MINUTE), '1 h 12 min');
	assert.equal(formatDuration(41 * HOUR + 5 * MINUTE + 30 * SECOND), '41 h 05 min');
	assert.equal(formatDuration(-MINUTE), '0 min');
});

test('countdown text rounds up, so it reaches zero exactly at the end', async () => {
	const { formatCountdown } = await import('../src/core/time.js');
	assert.equal(formatCountdown(5 * MINUTE), '5:00');
	assert.equal(formatCountdown(5 * MINUTE - 1), '5:00');
	assert.equal(formatCountdown(46 * SECOND + 1), '0:47');
	assert.equal(formatCountdown(1), '0:01');
	assert.equal(formatCountdown(0), '0:00');
	assert.equal(formatCountdown(-30), '0:00');
});
