import assert from 'node:assert/strict';
import test from 'node:test';
import { MINUTE, SECOND } from '../src/core/time.js';
import { createClient } from '../src/frontend/client.js';
import { createDialogs } from '../src/frontend/dialogs.js';
import { at, createFixture } from './helpers/fixture.js';

async function setup(t, { prepare } = {}) {
	const fixture = createFixture(t);
	prepare?.(fixture);
	const client = createClient({ ctx: fixture.ctx, now: fixture.now, clientId: 'this-window' });
	fixture.ctx.onNotification(event => client.handleNotification(event));
	const dialogs = createDialogs({ ctx: fixture.ctx, client, doc: fixture.document });
	await client.refresh();
	await fixture.settle();
	const part = name => fixture.dialog().container.querySelector(`[data-part="${name}"]`)?.textContent ?? null;
	/** Move the clock, with the learner active, and let the page notice. */
	const pass = ms => { fixture.clock += ms; client.noteInput(fixture.clock); client.tick(); };
	return { fixture, client, dialogs, part, pass };
}
const studiedUntilDue = fixture => fixture.study(0, 25);
const threeRoundsDone = fixture => { for (const from of [0, 30, 60]) { fixture.study(from, from + 25); fixture.backend('break-skip', {}); } fixture.study(86, 110); };

test('in ordinary states no dialog opens by itself', async t => {
	const { fixture, pass } = await setup(t, { prepare: fixture => fixture.study(0, 10) });
	pass(MINUTE);
	assert.deepEqual(fixture.openDialogs(), []);
});

test('the quick panel opens on request with the live block and three buttons', async t => {
	const { fixture, dialogs, part } = await setup(t, { prepare: fixture => fixture.study(0, 10) });
	dialogs.openPanel();
	await fixture.settle();
	assert.equal(fixture.openDialogs().length, 1);
	assert.equal(fixture.dialog().title, 'Study Timer');
	assert.equal(part('heading'), 'Study Timer');
	assert.equal(fixture.dialog().container.querySelector('h2').textContent, 'Study Timer', 'the host focuses the heading');
	assert.equal(part('clock'), '10:00');
	assert.equal(part('line'), 'Next break in 15:00');
	assert.deepEqual(fixture.buttons(fixture.dialog().container), ['Pause', 'Take a break now', 'Open history']);
});

test('closing the panel only closes it', async t => {
	const { fixture, dialogs, client } = await setup(t);
	dialogs.openPanel();
	const calls = fixture.calls.length;
	fixture.dialog().close();
	await fixture.settle();
	client.tick();
	assert.deepEqual(fixture.openDialogs(), []);
	assert.deepEqual(fixture.operations().slice(calls).filter(operation => operation !== 'history'), []);
});

test('Open history closes the panel and goes to the page', async t => {
	const { fixture, dialogs, client } = await setup(t);
	dialogs.openPanel();
	await fixture.click(fixture.dialog().container, 'Open history');
	client.tick();
	assert.deepEqual(fixture.openDialogs(), []);
	assert.deepEqual(fixture.navigations, [{ view: 'history' }]);
});

test('a break coming due opens the reminder at once', async t => {
	const { fixture, part, pass } = await setup(t, { prepare: fixture => fixture.study(0, 24) });
	pass(59 * SECOND);
	assert.deepEqual(fixture.openDialogs(), []);
	pass(SECOND);
	assert.equal(fixture.openDialogs().length, 1);
	assert.equal(fixture.dialog().title, 'Time for a break');
	assert.equal(part('heading'), 'Time for a break');
	assert.equal(part('text'), 'You have studied 25 min since your last break.');
	assert.deepEqual(fixture.buttons(fixture.dialog().container), ['Take a 5 min break', 'Snooze 5 min', 'Skip']);
});

test('taking the break turns the reminder into a countdown', async t => {
	const { fixture, client, part, pass } = await setup(t, { prepare: studiedUntilDue });
	await fixture.click(fixture.dialog().container, 'Take a 5 min break');
	assert.equal(client.view.phase, 'onBreak');
	assert.equal(fixture.openDialogs().length, 1);
	assert.equal(fixture.dialog().title, 'On a break');
	assert.equal(part('heading'), 'On a break');
	assert.equal(part('clock'), '5:00');
	assert.equal(part('text'), 'Study time is paused until you are back.');
	assert.deepEqual(fixture.buttons(fixture.dialog().container), ['End break now']);

	pass(28 * SECOND);
	assert.equal(part('clock'), '4:32');
	const clock = fixture.dialog().container.querySelector('[data-part="clock"]');
	assert.equal(clock.getAttribute('role'), 'timer');
	assert.equal(clock.getAttribute('aria-live'), 'off');
});

test('when the countdown ends the same dialog says the break is over', async t => {
	const { fixture, client, part, pass } = await setup(t, { prepare: studiedUntilDue });
	await fixture.click(fixture.dialog().container, 'Take a 5 min break');
	const dialog = fixture.dialog();
	pass(5 * MINUTE);
	assert.equal(fixture.dialog(), dialog, 'no second dialog');
	assert.equal(dialog.title, 'Break over');
	assert.equal(part('heading'), 'Break over');
	assert.equal(part('text'), 'Your 5 min break has ended.');
	assert.equal(dialog.container.querySelector('[data-part="clock"]').hasAttribute('hidden'), true);
	assert.deepEqual(fixture.buttons(dialog.container), ['Back to studying']);

	await fixture.click(dialog.container, 'Back to studying');
	assert.equal(client.view.phase, 'studying');
	assert.deepEqual(fixture.openDialogs(), []);
	assert.equal(fixture.log().at(-1).t, 'break');
});

test('Snooze closes the reminder and brings it back after that much more study', async t => {
	const { fixture, client, pass } = await setup(t, { prepare: studiedUntilDue });
	await fixture.click(fixture.dialog().container, 'Snooze 5 min');
	assert.equal(fixture.operations().at(-1), 'break-snooze');
	assert.deepEqual(fixture.openDialogs(), []);
	pass(5 * MINUTE - SECOND);
	assert.deepEqual(fixture.openDialogs(), []);
	pass(SECOND);
	assert.equal(fixture.dialog().title, 'Time for a break');
	assert.equal(client.view.phase, 'breakDue');
});

test('Skip closes the reminder and logs the skip', async t => {
	const { fixture } = await setup(t, { prepare: studiedUntilDue });
	await fixture.click(fixture.dialog().container, 'Skip');
	assert.deepEqual(fixture.openDialogs(), []);
	assert.equal(fixture.log().at(-1).t, 'skip');
});

test('closing the reminder with the X counts as Snooze', async t => {
	const { fixture, client } = await setup(t, { prepare: studiedUntilDue });
	fixture.dialog().close();
	await fixture.settle();
	assert.equal(fixture.operations().at(-1), 'break-snooze');
	assert.equal(client.snapshot.state.snoozeUntilMs, 30 * MINUTE);
	assert.deepEqual(fixture.openDialogs(), []);
});

test('closing the countdown, or the break-over notice, ends the break', async t => {
	for (const wait of [MINUTE, 6 * MINUTE]) {
		const { fixture, client, pass } = await setup(t, { prepare: studiedUntilDue });
		await fixture.click(fixture.dialog().container, 'Take a 5 min break');
		pass(wait);
		fixture.dialog().close();
		await fixture.settle();
		assert.equal(fixture.operations().at(-1), 'break-end');
		assert.equal(client.snapshot.state.break, null);
		assert.deepEqual(fixture.openDialogs(), []);
	}
});

test('the last round offers a long break and says which round it is', async t => {
	const { fixture, part } = await setup(t, { prepare: threeRoundsDone });
	assert.equal(fixture.dialog().title, 'Time for a long break');
	assert.equal(part('text'), 'You have studied 25 min since your last break. Round 4 of 4.');
	assert.deepEqual(fixture.buttons(fixture.dialog().container), ['Take a 15 min break', 'Snooze 5 min', 'Skip']);

	await fixture.click(fixture.dialog().container, 'Take a 15 min break');
	assert.equal(fixture.dialog().title, 'On a long break');
	assert.equal(part('clock'), '15:00');
});

test('the snooze button names the snooze length from the settings', async t => {
	const { fixture, client } = await setup(t, { prepare: studiedUntilDue });
	await client.saveSettings({ snoozeMinutes: 10 });
	assert.deepEqual(fixture.buttons(fixture.dialog().container), ['Take a 5 min break', 'Snooze 10 min', 'Skip']);
});

test('a reminder replaces an open panel, and the panel does not come back', async t => {
	const { fixture, dialogs, pass } = await setup(t, { prepare: fixture => fixture.study(0, 24) });
	dialogs.openPanel();
	await fixture.settle();
	pass(MINUTE);
	assert.equal(fixture.openDialogs().length, 1);
	assert.equal(fixture.dialog().title, 'Time for a break');
	await fixture.click(fixture.dialog().container, 'Snooze 5 min');
	assert.deepEqual(fixture.openDialogs(), []);
});

test('a page that opens during a break shows the countdown', async t => {
	const { fixture, part } = await setup(t, {
		prepare(fixture) { fixture.study(0, 10); fixture.backend('break-start', {}); fixture.clock += 2 * MINUTE; },
	});
	assert.equal(fixture.dialog().title, 'On a break');
	assert.equal(part('clock'), '3:00');
});

test('a break taken in another window turns this reminder into the countdown', async t => {
	const { fixture } = await setup(t, { prepare: studiedUntilDue });
	assert.equal(fixture.dialog().title, 'Time for a break');
	fixture.backend('break-start', { client: 'other-window' });
	await fixture.settle();
	assert.equal(fixture.openDialogs().length, 1);
	assert.equal(fixture.dialog().title, 'On a break');
});

test('if an action fails the reminder stays', async t => {
	const { fixture, client } = await setup(t, { prepare: studiedUntilDue });
	fixture.fail = operation => (operation === 'break-start' ? new Error('Backend not reachable') : undefined);
	await fixture.click(fixture.dialog().container, 'Take a 5 min break');
	assert.equal(fixture.uiErrors.length, 1, 'the host is told about the failure');
	fixture.fail = null;
	await client.refresh();
	assert.equal(fixture.dialog().title, 'Time for a break');
	await fixture.click(fixture.dialog().container, 'Take a 5 min break');
	assert.equal(fixture.dialog().title, 'On a break');
});

test('with reminders off no reminder opens', async t => {
	const { fixture, client, pass } = await setup(t);
	await client.saveSettings({ remindersEnabled: false });
	fixture.study(0, 40);
	await client.refresh();
	pass(MINUTE);
	assert.deepEqual(fixture.openDialogs(), []);
});

test('dispose closes what is open and reacts to nothing more', async t => {
	const { fixture, client, dialogs } = await setup(t, { prepare: studiedUntilDue });
	assert.equal(fixture.openDialogs().length, 1);
	const calls = fixture.calls.length;
	dialogs.dispose();
	assert.deepEqual(fixture.openDialogs(), []);
	client.tick();
	dialogs.openPanel();
	assert.deepEqual(fixture.openDialogs(), []);
	await fixture.settle();
	assert.equal(fixture.calls.length, calls, 'closing by dispose is not a snooze');
});
