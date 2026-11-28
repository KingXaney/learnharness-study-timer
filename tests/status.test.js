import assert from 'node:assert/strict';
import test from 'node:test';
import { createClient } from '../src/frontend/client.js';
import { mountStatus } from '../src/frontend/status.js';
import { at, createFixture } from './helpers/fixture.js';

async function setup(t, { prepare, ready = true } = {}) {
	const fixture = createFixture(t);
	prepare?.(fixture);
	const client = createClient({ ctx: fixture.ctx, now: fixture.now, clientId: 'this-window' });
	const container = fixture.document.createElement('div');
	fixture.document.body.append(container);
	const mount = new AbortController();
	mountStatus({ ctx: fixture.ctx, client, doc: fixture.document, container, signal: mount.signal });
	if (ready) { await client.refresh(); await fixture.settle(); }
	const part = role => container.querySelector(`[data-part="${role}"]`).textContent;
	return { fixture, client, container, mount, part };
}

test('while loading the block says so and offers nothing to press', async t => {
	const { fixture, container, part } = await setup(t, { ready: false });
	assert.equal(part('line'), 'Loading…');
	assert.equal(part('clock'), '–:––');
	assert.deepEqual(fixture.buttons(container), []);
});

test('nothing recorded yet: zeros, and a plain statement of why nothing is counting', async t => {
	const { fixture, container, part } = await setup(t);
	assert.equal(part('clock'), '0:00');
	assert.equal(part('caption'), 'since your last break');
	assert.equal(part('line'), 'Not counting: no activity');
	assert.equal(part('today'), 'Today 0 min of 1 h · 0 breaks · Streak 0 days');
	assert.deepEqual(fixture.buttons(container), ['Pause', 'Take a break now']);
});

test('the clock is a timer that is not read out every second', async t => {
	const { container } = await setup(t);
	const clock = container.querySelector('[data-part="clock"]');
	assert.equal(clock.getAttribute('role'), 'timer');
	assert.equal(clock.getAttribute('aria-live'), 'off');
	assert.equal(container.querySelector('section').getAttribute('aria-label'), 'Study timer');
});

test('while studying the clock runs and the next break is counted down', async t => {
	const { fixture, client, part } = await setup(t, { prepare: fixture => fixture.study(0, 24) });
	fixture.clock = at(24, 13);
	client.noteInput(at(24, 13));
	client.tick();
	assert.equal(part('clock'), '24:13');
	assert.equal(part('line'), 'Next break in 0:47');
	assert.equal(part('today'), 'Today 24 min of 1 h · 0 breaks · Streak 0 days');
});

test('the last round announces a long break', async t => {
	const { fixture, client, part } = await setup(t, {
		prepare(fixture) { for (const from of [0, 30, 60]) { fixture.study(from, from + 25); fixture.backend('break-skip', {}); } },
	});
	fixture.study(86, 90);
	await client.refresh();
	assert.match(part('line'), /^Next long break in \d+:\d\d$/);
});

test('with reminders off the line says so', async t => {
	const { fixture, client, part } = await setup(t);
	await client.saveSettings({ remindersEnabled: false });
	fixture.study(0, 5);
	await client.refresh();
	assert.equal(part('line'), 'Break reminders are off');
});

test('Pause and Resume change the state and swap places', async t => {
	const { fixture, client, container, part } = await setup(t, { prepare: fixture => fixture.study(0, 10) });
	await fixture.click(container, 'Pause');
	assert.equal(client.view.phase, 'paused');
	assert.equal(part('line'), 'Paused');
	assert.deepEqual(fixture.buttons(container), ['Resume', 'Take a break now']);

	await fixture.click(container, 'Resume');
	assert.equal(client.view.phase, 'studying');
	assert.deepEqual(fixture.buttons(container), ['Pause', 'Take a break now']);
});

test('Take a break now starts a break; the controls wait until it is over', async t => {
	const { fixture, client, container, part } = await setup(t, { prepare: fixture => fixture.study(0, 10) });
	await fixture.click(container, 'Take a break now');
	assert.equal(client.view.phase, 'onBreak');
	assert.equal(part('line'), 'On a break, 5:00 left');
	assert.ok(fixture.button(container, 'Pause').hasAttribute('disabled'));
	assert.ok(fixture.button(container, 'Take a break now').hasAttribute('disabled'));

	fixture.clock += 6 * 60_000;
	client.tick();
	assert.equal(part('line'), 'Break over');
});

test('a due break is named in the block too', async t => {
	const { part } = await setup(t, { prepare: fixture => fixture.study(0, 26) });
	assert.equal(part('line'), 'Break due');
});

test('today counts breaks taken and uses the singular where it applies', async t => {
	const { part } = await setup(t, {
		prepare(fixture) {
			fixture.study(0, 60);
			fixture.backend('break-start', {});
			fixture.clock += 5 * 60_000;
			fixture.backend('break-end', {});
		},
	});
	assert.equal(part('today'), 'Today 1 h of 1 h · 1 break · Streak 1 day');
});

test('with the goal off, goal and streak are left out', async t => {
	const { client, part, fixture } = await setup(t, { prepare: fixture => fixture.study(0, 24) });
	await client.saveSettings({ dailyGoalMinutes: 0 });
	await fixture.settle();
	assert.equal(part('today'), 'Today 24 min · 0 breaks');
});

test('an error is shown with its text, a reassurance and a way to retry', async t => {
	const { fixture, client, container, part } = await setup(t);
	fixture.fail = () => new Error('Could not read state.json: it is not valid JSON.');
	await client.refresh().catch(() => {});
	assert.equal(part('line'), 'Could not read state.json: it is not valid JSON. Your records were not changed.');
	assert.equal(container.querySelector('[data-part="line"]').getAttribute('role'), 'alert');
	assert.deepEqual(fixture.buttons(container), ['Retry']);

	fixture.fail = null;
	await fixture.click(container, 'Retry');
	assert.equal(part('line'), 'Not counting: no activity');
	assert.equal(container.querySelector('[data-part="line"]').hasAttribute('role'), false);
	assert.deepEqual(fixture.buttons(container), ['Pause', 'Take a break now']);
});

test('once unmounted the block follows nothing and wants no history', async t => {
	const { fixture, client, mount, part } = await setup(t);
	mount.abort();
	const calls = fixture.calls.length;
	fixture.study(0, 3);
	fixture.clock = at(4);
	await client.stop(null);
	await fixture.settle();
	assert.equal(part('clock'), '0:00', 'the text is no longer updated');
	assert.deepEqual(fixture.operations().slice(calls), ['stop'], 'no history reload for an unmounted block');
});
