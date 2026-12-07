import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { MINUTE, SECOND } from '../src/core/time.js';
import { activate } from '../src/frontend/main.js';
import { createFixture } from './helpers/fixture.js';

async function setup(t, { prepare } = {}) {
	const fixture = createFixture(t);
	prepare?.(fixture);
	t.mock.timers.enable({ apis: ['setInterval'] });
	const dispose = activate(fixture.ctx, { win: fixture.win, doc: fixture.document, now: fixture.now });
	await fixture.settle();
	/** Let `seconds` pass, one tick at a time, with input in every second when `active`. */
	const pass = async (seconds, { active = true } = {}) => {
		for (let second = 0; second < seconds; second++) {
			fixture.clock += SECOND;
			if (active) fixture.input('pointermove');
			t.mock.timers.tick(SECOND);
			await fixture.settle();
		}
	};
	const label = () => fixture.actions.get('open-panel')?.name;
	return { fixture, dispose, pass, label };
}

test('activation registers the view, the button, the settings and fetches the state', async t => {
	const { fixture, label } = await setup(t);
	assert.deepEqual([...fixture.views.keys()], ['history']);
	assert.equal(fixture.views.get('history').name, 'Study Timer');
	assert.deepEqual([...fixture.placements.keys()], ['sidebar', 'session-top-bar']);
	assert.equal(fixture.settings.schema.rows.length, 10);
	assert.deepEqual(fixture.operations(), ['snapshot']);
	assert.equal(label(), 'Study 0m');
	assert.deepEqual(fixture.openDialogs(), []);
});

test('input in the window starts the count, and the label follows the minutes', async t => {
	const { fixture, pass, label } = await setup(t);
	fixture.input('keydown');
	await fixture.settle();
	assert.equal(fixture.operations().at(-1), 'activity');
	await pass(59);
	assert.equal(label(), 'Study 0m');
	await pass(1);
	assert.equal(label(), 'Study 1m');
	const pings = fixture.operations().filter(operation => operation === 'activity').length;
	assert.equal(pings, 5, 'one at once, then one every 15 seconds');
});

test('a whole round: study, reminder, break, back to studying', async t => {
	const { fixture, pass, label } = await setup(t, { prepare: fixture => fixture.backend('settings-set', { patch: { studyMinutes: 1, shortBreakMinutes: 1 } }) });
	fixture.input('keydown');
	await fixture.settle();
	await pass(59);
	assert.deepEqual(fixture.openDialogs(), []);
	await pass(1);
	assert.equal(fixture.dialog().title, 'Time for a break');
	assert.equal(label(), 'Break due');

	await fixture.click(fixture.dialog().container, 'Take a 1 min break');
	assert.equal(fixture.dialog().title, 'On a break');
	assert.equal(label(), 'Break 1m');
	await pass(60, { active: false });
	assert.equal(fixture.dialog().title, 'Break over');
	assert.equal(label(), 'Break over');

	await fixture.click(fixture.dialog().container, 'Back to studying');
	assert.deepEqual(fixture.openDialogs(), []);
	assert.equal(label(), 'Study 0m');
	assert.deepEqual(fixture.log().map(entry => entry.t), ['goal', 'study', 'break']);
});

test('walking away stops the count at the last input', async t => {
	const { fixture, pass, label } = await setup(t);
	fixture.input('keydown');
	await fixture.settle();
	await pass(120);
	assert.equal(label(), 'Study 2m');
	await pass(5 * 60 + 1, { active: false });
	assert.equal(label(), 'Study 0m', 'five idle minutes are also a break');
	fixture.input('keydown');
	await fixture.settle();
	assert.deepEqual(fixture.log().filter(entry => entry.t === 'study').map(entry => Date.parse(entry.end) - Date.parse(entry.start)), [2 * MINUTE]);
});

test('running the button opens the quick panel; the registered view mounts the page', async t => {
	const { fixture } = await setup(t);
	fixture.actions.get('open-panel').run({ placement: 'sidebar', surface: 'sidebar' });
	await fixture.settle();
	assert.equal(fixture.dialog().title, 'Study Timer');
	fixture.dialog().close();

	const container = fixture.document.createElement('div');
	fixture.document.body.append(container);
	const mount = new AbortController();
	const cleanup = await fixture.views.get('history').mount(container, mount.signal);
	await fixture.settle();
	assert.ok(container.querySelector('[data-part="cards"]'));
	assert.match(fixture.text(container), /No study time recorded yet/);
	mount.abort();
	await cleanup?.();
	assert.equal(container.childNodes.length, 0);
});

test('a change elsewhere and a reconnect both refetch', async t => {
	const { fixture, label } = await setup(t);
	fixture.backend('pause', { client: 'other-window' });
	await fixture.settle();
	assert.equal(label(), 'Paused');
	const calls = fixture.calls.length;
	fixture.resync();
	await fixture.settle();
	assert.deepEqual(fixture.operations().slice(calls), ['snapshot']);
});

test('a backend that cannot be read does not stop activation, and recovers', async t => {
	const { fixture, pass, label } = await setup(t, { prepare(fixture) { fixture.fail = () => new Error('Could not read state.json: it is not valid JSON.'); } });
	assert.equal(label(), 'Study Timer');
	assert.equal(fixture.views.size, 1);
	fixture.fail = null;
	fixture.resync();
	await fixture.settle();
	await pass(1);
	assert.equal(label(), 'Study 0m');
});

test('disabling the plugin releases everything', async t => {
	const { fixture, dispose, pass } = await setup(t, { prepare: fixture => fixture.study(0, 26) });
	assert.equal(fixture.openDialogs().length, 1, 'the reminder is open');
	await dispose();
	assert.equal(fixture.views.size, 0);
	assert.equal(fixture.actions.size, 0);
	assert.equal(fixture.placements.size, 0);
	assert.equal(fixture.settings, null);
	assert.deepEqual(fixture.openDialogs(), []);

	const calls = fixture.calls.length;
	fixture.input('keydown');
	fixture.focused = false;
	fixture.win.dispatchEvent(new Event('blur'));
	await pass(30);
	fixture.resync();
	await fixture.settle();
	assert.equal(fixture.calls.length, calls, 'no listener, timer or subscription is left');
});

test('the stylesheet is scoped and uses only the host theme', () => {
	const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
	const selectors = [...css.matchAll(/(^|})\s*([^{}@]+)\{/g)].flatMap(match => match[2].split(',')).map(selector => selector.trim()).filter(Boolean);
	assert.ok(selectors.length > 20, 'the stylesheet has rules');
	for (const selector of selectors) assert.match(selector, /^\.st-/, `"${selector}" must start with .st-`);
	assert.doesNotMatch(css, /#[0-9a-f]{3,8}\b/i, 'no colour of its own');
	assert.doesNotMatch(css, /\b(rgb|hsl)a?\(/i, 'no colour of its own');
	assert.doesNotMatch(css, /font-family/i, 'no font of its own');
});
