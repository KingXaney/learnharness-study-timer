import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SETTINGS, SETTINGS_VERSION, SETTING_LABELS, SETTING_RANGES, applyPatch, durations, readSettings, validatePatch } from '../src/core/settings.js';
import { MINUTE } from '../src/core/time.js';

test('defaults match the agreed rhythm', () => {
	assert.deepEqual({ ...DEFAULT_SETTINGS }, {
		remindersEnabled: true, studyMinutes: 25, shortBreakMinutes: 5, longBreakMinutes: 15,
		roundsBeforeLong: 4, snoozeMinutes: 5, idleMinutes: 5, soundEnabled: true, dailyGoalMinutes: 60,
		timePerSession: true,
	});
	assert.ok(Object.isFrozen(DEFAULT_SETTINGS));
});

test('ranges match the settings table', () => {
	assert.deepEqual(SETTING_RANGES, {
		studyMinutes: { min: 1, max: 180 }, shortBreakMinutes: { min: 1, max: 60 }, longBreakMinutes: { min: 1, max: 120 },
		roundsBeforeLong: { min: 2, max: 12 }, snoozeMinutes: { min: 1, max: 30 }, idleMinutes: { min: 1, max: 60 },
		dailyGoalMinutes: { min: 0, max: 1440 },
	});
});

test('a valid patch is returned clean', () => {
	assert.deepEqual(validatePatch({ studyMinutes: 50, soundEnabled: false }), { studyMinutes: 50, soundEnabled: false });
	assert.deepEqual(validatePatch({}), {});
	assert.deepEqual(validatePatch({ dailyGoalMinutes: 0 }), { dailyGoalMinutes: 0 });
	assert.deepEqual(validatePatch({ roundsBeforeLong: 12 }), { roundsBeforeLong: 12 });
});

test('an invalid patch is refused with a message that names the setting', () => {
	assert.throws(() => validatePatch(null), /settings/i);
	assert.throws(() => validatePatch([]), /settings/i);
	assert.throws(() => validatePatch({ volume: 3 }), /Unknown setting: volume/);
	assert.throws(() => validatePatch({ studyMinutes: 0 }), /Study interval must be a whole number from 1 to 180/);
	assert.throws(() => validatePatch({ studyMinutes: 181 }), /Study interval/);
	assert.throws(() => validatePatch({ studyMinutes: 2.5 }), /Study interval/);
	assert.throws(() => validatePatch({ studyMinutes: '25' }), /Study interval/);
	assert.throws(() => validatePatch({ studyMinutes: Number.NaN }), /Study interval/);
	assert.throws(() => validatePatch({ roundsBeforeLong: 1 }), /Rounds before a long break must be a whole number from 2 to 12/);
	assert.throws(() => validatePatch({ dailyGoalMinutes: -1 }), /Daily goal/);
	assert.throws(() => validatePatch({ remindersEnabled: 'yes' }), /Break reminders must be on or off/);
	assert.throws(() => validatePatch({ soundEnabled: 1 }), /Sound must be on or off/);
});

test('applying a patch never changes the original', () => {
	const next = applyPatch(DEFAULT_SETTINGS, { studyMinutes: 1 });
	assert.equal(next.studyMinutes, 1);
	assert.equal(next.shortBreakMinutes, 5);
	assert.equal(DEFAULT_SETTINGS.studyMinutes, 25);
	assert.throws(() => applyPatch(DEFAULT_SETTINGS, { idleMinutes: 61 }), /Idle limit/);
});

test('saved settings are read strictly, with defaults for missing keys', () => {
	assert.deepEqual(readSettings({ version: 1, studyMinutes: 50 }), { ...DEFAULT_SETTINGS, studyMinutes: 50 });
	assert.deepEqual(readSettings({ version: 1, ...DEFAULT_SETTINGS, somethingNewer: true }), { ...DEFAULT_SETTINGS });
	assert.throws(() => readSettings({ version: 1, studyMinutes: 999 }), /Study interval/);
	assert.throws(() => readSettings('nope'), /settings/i);
});

test('durations are in milliseconds', () => {
	assert.deepEqual(durations(DEFAULT_SETTINGS), {
		studyMs: 25 * MINUTE, shortBreakMs: 5 * MINUTE, longBreakMs: 15 * MINUTE,
		snoozeMs: 5 * MINUTE, idleMs: 5 * MINUTE, goalMs: 60 * MINUTE,
	});
});

test('time per session is a switch, on unless it was switched off', () => {
	assert.equal(DEFAULT_SETTINGS.timePerSession, true);
	assert.equal(SETTING_LABELS.timePerSession, 'Time per session');
	assert.deepEqual(validatePatch({ timePerSession: false }), { timePerSession: false });
	assert.throws(() => validatePatch({ timePerSession: 'no' }), /Time per session must be on or off/);
	assert.throws(() => validatePatch({ timePerSession: 0 }), /Time per session must be on or off/);
	assert.equal(readSettings({ version: 1, timePerSession: false }).timePerSession, false, 'a saved choice is kept');
});

test('settings saved by version 0.1.0 read as before, with time per session on', () => {
	const from010 = {
		version: 1, remindersEnabled: false, studyMinutes: 50, shortBreakMinutes: 10, longBreakMinutes: 30,
		roundsBeforeLong: 3, snoozeMinutes: 10, idleMinutes: 2, soundEnabled: false, dailyGoalMinutes: 0,
	};
	const { version, ...saved } = from010;
	assert.deepEqual(readSettings(from010), { ...saved, timePerSession: true });
	assert.equal(SETTINGS_VERSION, 1, 'the file version does not change, so 0.1.0 can still read the file');
});
