/** The plugin's Settings page: ten rows, rendered by the host. The host neither
 * loads nor saves them, so each change is saved through the backend first and only
 * the saved value is shown. */
import { DEFAULT_SETTINGS, SETTING_LABELS, SETTING_RANGES, settingError } from '../core/settings.js';

const ROWS = [
	['remindersEnabled', 'Open a dialog when a break is due. Study time is counted either way.'],
	['studyMinutes', 'How long you study before a break is due.'],
	['shortBreakMinutes', 'Length of an ordinary break. Being away from the app this long also counts as a break.'],
	['longBreakMinutes', 'Length of the long break that ends each set of rounds.'],
	['roundsBeforeLong', 'Every break that comes due is one round, taken or skipped. The break of the last round is the long one.'],
	['snoozeMinutes', 'How much more study passes before a snoozed reminder comes back.'],
	['idleMinutes', 'Counting stops after this long without keyboard, mouse or touch input.'],
	['soundEnabled', 'Play a short chime when a break is due and when a break ends.'],
	['dailyGoalMinutes', 'Study time to reach each day. 0 turns the goal and the streak off.'],
	['timePerSession', "Note which session is open while time is counted, to show time by session. Only the session's id is stored, never its title or what is said in it."],
];
const IN_MINUTES = key => key.endsWith('Minutes');

export function settingsRows(settings, save, { disabled = false } = {}) {
	return ROWS.map(([key, description]) => {
		const range = SETTING_RANGES[key];
		const row = {
			key, description, disabled,
			label: IN_MINUTES(key) ? `${SETTING_LABELS[key]} (minutes)` : SETTING_LABELS[key],
			value: settings[key],
			onChange: value => save(key, value),
		};
		if (!range) return { ...row, type: 'toggle' };
		return { ...row, type: 'number', min: range.min, max: range.max, step: 1, validate: value => settingError(key, value) };
	});
}

export function registerSettings({ ctx, client }) {
	const save = (key, value) => client.saveSettings({ [key]: value });
	/** Until the saved settings are known, the rows show the defaults and cannot be changed. */
	const describe = () => ({ settings: client.snapshot?.settings ?? DEFAULT_SETTINGS, disabled: client.status !== 'ready' });
	const rowsFor = ({ settings, disabled }) => settingsRows(settings, save, { disabled });

	let shown = describe();
	const handle = ctx.registerSettings({ rows: rowsFor(shown) });
	const unsubscribe = client.subscribe(() => {
		const next = describe();
		if (next.disabled === shown.disabled && JSON.stringify(next.settings) === JSON.stringify(shown.settings)) return;
		shown = next;
		handle.update({ rows: rowsFor(shown) });
	});

	return {
		dispose() {
			unsubscribe();
			handle.dispose();
		},
	};
}
