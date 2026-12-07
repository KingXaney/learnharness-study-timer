/** The plugin's settings: defaults, allowed ranges and validation. Stored as whole
 * minutes because that is what the learner types; the logic asks for milliseconds. */
import { MINUTE } from './time.js';

export const SETTINGS_VERSION = 1;

export const DEFAULT_SETTINGS = Object.freeze({
	remindersEnabled: true,
	studyMinutes: 25,
	shortBreakMinutes: 5,
	longBreakMinutes: 15,
	roundsBeforeLong: 4,
	snoozeMinutes: 5,
	idleMinutes: 5,
	soundEnabled: true,
	dailyGoalMinutes: 60,
	/** Note which session is open while time is counted. Only its id is stored. */
	timePerSession: true,
});

export const SETTING_RANGES = Object.freeze({
	studyMinutes: { min: 1, max: 180 },
	shortBreakMinutes: { min: 1, max: 60 },
	longBreakMinutes: { min: 1, max: 120 },
	roundsBeforeLong: { min: 2, max: 12 },
	snoozeMinutes: { min: 1, max: 30 },
	idleMinutes: { min: 1, max: 60 },
	dailyGoalMinutes: { min: 0, max: 1440 },
});

export const SETTING_LABELS = Object.freeze({
	remindersEnabled: 'Break reminders',
	studyMinutes: 'Study interval',
	shortBreakMinutes: 'Short break',
	longBreakMinutes: 'Long break',
	roundsBeforeLong: 'Rounds before a long break',
	snoozeMinutes: 'Snooze',
	idleMinutes: 'Idle limit',
	soundEnabled: 'Sound',
	dailyGoalMinutes: 'Daily goal',
	timePerSession: 'Time per session',
});

const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** The reason a value is not allowed for a setting, or undefined when it is. */
export function settingError(key, value) {
	const range = SETTING_RANGES[key];
	if (range) {
		return Number.isInteger(value) && value >= range.min && value <= range.max
			? undefined
			: `${SETTING_LABELS[key]} must be a whole number from ${range.min} to ${range.max}.`;
	}
	return typeof value === 'boolean' ? undefined : `${SETTING_LABELS[key]} must be on or off.`;
}

/** Return a clean copy of a partial settings object, or throw naming the problem. */
export function validatePatch(patch) {
	if (!isRecord(patch)) throw new Error('Settings must be an object.');
	const clean = {};
	for (const [key, value] of Object.entries(patch)) {
		if (!Object.hasOwn(DEFAULT_SETTINGS, key)) throw new Error(`Unknown setting: ${key}`);
		const problem = settingError(key, value);
		if (problem) throw new Error(problem);
		clean[key] = value;
	}
	return clean;
}

export function applyPatch(settings, patch) {
	return { ...settings, ...validatePatch(patch) };
}

/** Read a saved settings object. Missing keys take their defaults; keys this
 * version does not know are dropped; a bad value is an error, never a silent reset. */
export function readSettings(saved) {
	if (!isRecord(saved)) throw new Error('Saved settings are not an object.');
	const known = Object.fromEntries(Object.entries(saved).filter(([key]) => Object.hasOwn(DEFAULT_SETTINGS, key)));
	return applyPatch(DEFAULT_SETTINGS, known);
}

export function durations(settings) {
	return {
		studyMs: settings.studyMinutes * MINUTE,
		shortBreakMs: settings.shortBreakMinutes * MINUTE,
		longBreakMs: settings.longBreakMinutes * MINUTE,
		snoozeMs: settings.snoozeMinutes * MINUTE,
		idleMs: settings.idleMinutes * MINUTE,
		goalMs: settings.dailyGoalMinutes * MINUTE,
	};
}
