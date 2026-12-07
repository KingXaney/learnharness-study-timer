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

// ─── The line for the session a window shows ─────────────────────────────────

const A = 'chat_mb2k1x9q_1a2b3c4d', B = 'chat_mb2k2z00_9f8e7d6c';
const DAY = 24 * 60;
/** The panel's line for this session, or null when the panel does not show one. */
const sessionLine = fixture => {
	const line = fixture.dialog().container.querySelector('[data-part="detail"]');
	return line && !line.hasAttribute('hidden') ? line.textContent : null;
};
/** Two days ago 52 minutes in session A; today 12 minutes in A so far, still running. */
function studiedInA(fixture) {
	fixture.session(at(-2 * DAY), 52, A);
	fixture.backend('stop', {});
	fixture.study(0, 12, A);
}

test('on a session page the panel has a line for this session: today and in all', async t => {
	const { fixture, dialogs, part } = await setup(t, { prepare: studiedInA });
	fixture.pathname = `/chat/${A}`;
	dialogs.openPanel();
	await fixture.settle();
	assert.equal(sessionLine(fixture), 'This session: 12 min today · 1 h 04 min in all');
	assert.equal(part('today'), 'Today 12 min of 1 h · 0 breaks · Streak 0 days', 'under the line for today');
	const parts = [...fixture.dialog().container.querySelector('.st-status').children].map(node => node.getAttribute('data-part'));
	assert.deepEqual(parts.slice(0, 5), ['clock', 'caption', 'line', 'today', 'detail']);
});

test('the line grows while studying in the session', async t => {
	const { fixture, dialogs, pass } = await setup(t, { prepare: studiedInA });
	fixture.pathname = `/chat/${A}`;
	dialogs.openPanel();
	await fixture.settle();
	pass(MINUTE);
	assert.equal(sessionLine(fixture), 'This session: 13 min today · 1 h 05 min in all');
});

test('a session without time yet says so, and one studied on earlier days only says that', async t => {
	const { fixture, client, dialogs } = await setup(t, {
		prepare(fixture) {
			fixture.session(at(-2 * DAY), 52, A);
			fixture.backend('stop', {});
			fixture.clock = at(0);
		},
	});
	fixture.pathname = `/chat/${B}`;
	dialogs.openPanel();
	await fixture.settle();
	assert.equal(sessionLine(fixture), 'This session: no time yet');
	fixture.pathname = `/chat/${A}`;
	client.tick();
	assert.equal(sessionLine(fixture), 'This session: no time today · 52 min in all', 'the line follows the address');
});

test('on a page that is not a session the panel has no such line', async t => {
	const { fixture, client, dialogs } = await setup(t, { prepare: studiedInA });
	for (const pathname of ['/', '/chat/new', '/settings', '/plugins/study-timer/history']) {
		fixture.pathname = pathname;
		dialogs.openPanel();
		await fixture.settle();
		client.tick();
		assert.equal(sessionLine(fixture), null, pathname);
	}
});

test('with time per session switched off the panel has no such line', async t => {
	const { fixture, dialogs } = await setup(t, {
		prepare(fixture) {
			studiedInA(fixture);
			fixture.backend('settings-set', { patch: { timePerSession: false } });
		},
	});
	fixture.pathname = `/chat/${A}`;
	dialogs.openPanel();
	await fixture.settle();
	assert.equal(sessionLine(fixture), null);
});

test('the panel never asks the app for session titles', async t => {
	const { fixture, dialogs, pass } = await setup(t, { prepare: studiedInA });
	fixture.sessions = [{ id: A, title: 'Linear algebra', kind: 'teach' }];
	fixture.pathname = `/chat/${A}`;
	dialogs.openPanel();
	await fixture.settle();
	pass(MINUTE);
	await fixture.settle();
	assert.ok(fixture.operations().includes('history'), 'it reads the history for its numbers');
	assert.ok(fixture.calls.every(call => call.input.names !== true));
	assert.equal(fixture.listReads, 0);
	assert.doesNotMatch(fixture.dialog().container.outerHTML, /Linear algebra|chat_/, 'neither a title nor an id is in the panel');
});

test('the reminder and the countdown have no line for a session', async t => {
	const { fixture, client, pass } = await setup(t, { prepare: fixture => fixture.study(0, 25, A) });
	fixture.pathname = `/chat/${A}`;
	pass(SECOND);
	assert.equal(fixture.dialog().title, 'Time for a break');
	assert.equal(fixture.dialog().container.querySelector('[data-part="detail"]'), null);
	await client.startBreak();
	await fixture.settle();
	assert.equal(fixture.dialog().title, 'On a break');
	assert.equal(fixture.dialog().container.querySelector('[data-part="detail"]'), null);
});
