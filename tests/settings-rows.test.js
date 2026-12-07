import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '../src/frontend/client.js';
import { registerSettings } from '../src/frontend/settings-rows.js';
import { createFixture } from './helpers/fixture.js';

function setup(t, { prepare } = {}) {
	const fixture = createFixture(t);
	prepare?.(fixture);
	const client = createClient({ ctx: fixture.ctx, now: fixture.now, clientId: 'this-window' });
	fixture.ctx.onNotification(event => client.handleNotification(event));
	const registration = registerSettings({ ctx: fixture.ctx, client });
	const rows = () => fixture.settings.schema.rows;
	const row = key => rows().find(candidate => candidate.key === key);
	return { fixture, client, registration, rows, row };
}

test('ten rows, in the agreed order, with their ranges', async t => {
	const { client, rows } = setup(t);
	await client.refresh();
	assert.deepEqual(rows().map(({ key, label, type, value, min, max, step }) => ({ key, label, type, value, min, max, step })), [
		{ key: 'remindersEnabled', label: 'Break reminders', type: 'toggle', value: true, min: undefined, max: undefined, step: undefined },
		{ key: 'studyMinutes', label: 'Study interval (minutes)', type: 'number', value: 25, min: 1, max: 180, step: 1 },
		{ key: 'shortBreakMinutes', label: 'Short break (minutes)', type: 'number', value: 5, min: 1, max: 60, step: 1 },
		{ key: 'longBreakMinutes', label: 'Long break (minutes)', type: 'number', value: 15, min: 1, max: 120, step: 1 },
		{ key: 'roundsBeforeLong', label: 'Rounds before a long break', type: 'number', value: 4, min: 2, max: 12, step: 1 },
		{ key: 'snoozeMinutes', label: 'Snooze (minutes)', type: 'number', value: 5, min: 1, max: 30, step: 1 },
		{ key: 'idleMinutes', label: 'Idle limit (minutes)', type: 'number', value: 5, min: 1, max: 60, step: 1 },
		{ key: 'soundEnabled', label: 'Sound', type: 'toggle', value: true, min: undefined, max: undefined, step: undefined },
		{ key: 'dailyGoalMinutes', label: 'Daily goal (minutes)', type: 'number', value: 60, min: 0, max: 1440, step: 1 },
		{ key: 'timePerSession', label: 'Time per session', type: 'toggle', value: true, min: undefined, max: undefined, step: undefined },
	]);
	for (const row of rows()) {
		assert.equal(typeof row.description, 'string');
		assert.ok(row.description.length > 20, `${row.key} explains itself`);
		assert.equal(typeof row.onChange, 'function');
		assert.equal(row.disabled, false);
	}
});

test('rows wait, disabled, until the saved settings are known', async t => {
	const { client, rows, row } = setup(t, { prepare: fixture => fixture.backend('settings-set', { patch: { studyMinutes: 50 } }) });
	assert.equal(rows().length, 10);
	assert.ok(rows().every(candidate => candidate.disabled === true));
	await client.refresh();
	assert.equal(row('studyMinutes').value, 50);
	assert.ok(rows().every(candidate => candidate.disabled === false));
});

test('a change is saved first and shown after', async t => {
	const { fixture, client, row } = setup(t);
	await client.refresh();
	await row('studyMinutes').onChange(45);
	assert.equal(fixture.calls.at(-1).operation, 'settings-set');
	assert.deepEqual(fixture.calls.at(-1).input.patch, { studyMinutes: 45 });
	assert.equal(fixture.calls.at(-1).input.client, 'this-window');
	assert.equal(row('studyMinutes').value, 45);
	assert.equal(fixture.backend('snapshot', {}).settings.studyMinutes, 45);

	await row('soundEnabled').onChange(false);
	assert.equal(row('soundEnabled').value, false);
});

test('time per session is a switch that says what is stored', async t => {
	const { fixture, client, row } = setup(t);
	await client.refresh();
	assert.equal(row('timePerSession').type, 'toggle');
	assert.equal(row('timePerSession').description, "Note which session is open while time is counted, to show time by session. Only the session's id is stored, never its title or what is said in it.");
	assert.equal(row('timePerSession').validate, undefined);

	await row('timePerSession').onChange(false);
	assert.deepEqual(fixture.calls.at(-1).input.patch, { timePerSession: false });
	assert.equal(row('timePerSession').value, false, 'shown once it is saved');
	assert.equal(fixture.backend('snapshot', {}).settings.timePerSession, false);
	await row('timePerSession').onChange(true);
	assert.equal(row('timePerSession').value, true);
});

test('a value outside its range is explained in the row and not saved', async t => {
	const { client, row } = setup(t);
	await client.refresh();
	const validate = row('studyMinutes').validate;
	assert.equal(validate(25), undefined);
	assert.equal(validate(0), 'Study interval must be a whole number from 1 to 180.');
	assert.equal(validate(181), 'Study interval must be a whole number from 1 to 180.');
	assert.equal(validate(2.5), 'Study interval must be a whole number from 1 to 180.');
	assert.equal(row('dailyGoalMinutes').validate(0), undefined);
	assert.equal(row('roundsBeforeLong').validate(1), 'Rounds before a long break must be a whole number from 2 to 12.');
	assert.equal(row('remindersEnabled').validate, undefined, 'a toggle cannot be out of range');
});

test('a save that fails is reported and the old value stays', async t => {
	const { fixture, client, row } = setup(t);
	await client.refresh();
	fixture.fail = operation => (operation === 'settings-set' ? new Error('Could not write settings.json') : undefined);
	await assert.rejects(row('studyMinutes').onChange(45), /Could not write settings\.json/);
	assert.equal(row('studyMinutes').value, 25);
	assert.equal(client.status, 'ready');
});

test('a setting changed in another window shows up here', async t => {
	const { fixture, client, row } = setup(t);
	await client.refresh();
	fixture.backend('settings-set', { patch: { dailyGoalMinutes: 90 }, client: 'other-window' });
	await fixture.settle();
	assert.equal(row('dailyGoalMinutes').value, 90);
});

test('rows are only published again when something in them changed', async t => {
	const { client, rows } = setup(t);
	await client.refresh();
	const before = rows();
	client.tick();
	client.tick();
	assert.equal(rows(), before);
});

test('dispose removes the settings page content', async t => {
	const { fixture, client, registration } = setup(t);
	await client.refresh();
	registration.dispose();
	assert.equal(fixture.settings, null);
	await client.saveSettings({ studyMinutes: 30 });
});
