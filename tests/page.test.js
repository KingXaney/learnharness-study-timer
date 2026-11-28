import assert from 'node:assert/strict';
import test from 'node:test';
import { MINUTE } from '../src/core/time.js';
import { createClient } from '../src/frontend/client.js';
import { mountPage } from '../src/frontend/page.js';
import { at, createFixture } from './helpers/fixture.js';

const DAY = 24 * 60;

async function setup(t, { prepare, ready = true } = {}) {
	const fixture = createFixture(t);
	prepare?.(fixture);
	const client = createClient({ ctx: fixture.ctx, now: fixture.now, clientId: 'this-window' });
	const container = fixture.document.createElement('div');
	fixture.document.body.append(container);
	const mount = new AbortController();
	mountPage({ ctx: fixture.ctx, client, doc: fixture.document, container, signal: mount.signal, locale: 'en-GB' });
	if (ready) { await client.refresh(); await fixture.settle(); }
	const all = selector => [...container.querySelectorAll(selector)];
	const card = name => fixture.text(container.querySelector(`[data-card="${name}"]`));
	const rows = () => all('tbody tr').map(row => [...row.children].map(cell => cell.textContent));
	const shown = name => { const node = container.querySelector(`[data-part="${name}"]`); return Boolean(node) && !node.hasAttribute('hidden'); };
	return { fixture, client, container, mount, all, card, rows, shown };
}

/** Tuesday to Friday, the test's today: 45 min, 61 min and a break, 60 min and a skip, 30 min. */
function fourDays(fixture) {
	fixture.session(at(-3 * DAY), 45);
	fixture.backend('stop', {});
	fixture.session(at(-2 * DAY), 61);
	fixture.backend('break-start', {});
	fixture.clock += 5 * MINUTE;
	fixture.backend('break-end', {});
	fixture.backend('stop', {});
	fixture.session(at(-1 * DAY), 60);
	fixture.backend('break-skip', {});
	fixture.backend('stop', {});
	fixture.session(at(0), 30);
	fixture.backend('stop', {});
	fixture.clock = at(40);
}

test('before the first snapshot the page says it is loading', async t => {
	const { container, shown, fixture } = await setup(t, { ready: false });
	assert.match(fixture.text(container), /Loading…/);
	assert.equal(shown('cards'), false);
	assert.equal(shown('chart'), false);
	assert.equal(shown('days'), false);
	assert.equal(shown('empty'), false);
});

test('with nothing recorded the totals read zero and a sentence explains why', async t => {
	const { container, card, shown, fixture } = await setup(t);
	assert.equal(card('today'), 'Today 0 min of 1 h goal 0 breaks taken, 0 skipped');
	assert.equal(card('week'), 'Last 7 days 0 min');
	assert.equal(card('all'), 'All time 0 min');
	assert.equal(card('streak'), 'Streak 0 days Today\'s goal not met yet');
	assert.equal(shown('empty'), true);
	assert.equal(container.querySelector('[data-part="empty"]').textContent,
		'No study time recorded yet. Study Timer counts by itself while this window is in focus and you are active.');
	assert.equal(shown('chart'), false);
	assert.equal(shown('days'), false);
	assert.deepEqual(fixture.buttons(container), ['Pause', 'Take a break now']);
});

test('recorded days fill the totals', async t => {
	const { card, shown } = await setup(t, { prepare: fourDays });
	assert.equal(card('today'), 'Today 30 min of 1 h goal 0 breaks taken, 0 skipped');
	assert.equal(card('week'), 'Last 7 days 3 h 16 min');
	assert.equal(card('all'), 'All time 3 h 16 min');
	assert.equal(card('streak'), 'Streak 2 days Today\'s goal not met yet');
	assert.equal(shown('empty'), false);
	assert.equal(shown('chart'), true);
	assert.equal(shown('days'), true);
});

test('the goal bar shows how far today has come', async t => {
	const { container } = await setup(t, { prepare: fourDays });
	const meter = container.querySelector('[data-card="today"] progress');
	assert.equal(meter.getAttribute('max'), '1');
	assert.equal(meter.getAttribute('value'), '0.5');
	assert.equal(meter.getAttribute('aria-label'), 'Progress toward today\'s goal');
});

test('the table lists every day with study time, newest first', async t => {
	const { container, rows } = await setup(t, { prepare: fourDays });
	assert.deepEqual([...container.querySelectorAll('thead th')].map(cell => cell.textContent), ['Day', 'Study', 'Breaks', 'Goal']);
	assert.deepEqual(rows(), [
		['Fri 27 Nov', '30 min', '0 taken, 0 skipped', 'Not met'],
		['Thu 26 Nov', '1 h', '0 taken, 1 skipped', 'Goal met'],
		['Wed 25 Nov', '1 h 01 min', '1 taken, 0 skipped', 'Goal met'],
		['Tue 24 Nov', '45 min', '0 taken, 0 skipped', 'Not met'],
	]);
	assert.equal(container.querySelector('tbody tr th').getAttribute('scope'), 'row');
	assert.equal(container.querySelector('table caption').textContent, 'Days');
});

test('the chart is one image with a summary, fourteen bars and a goal line', async t => {
	const { container, all } = await setup(t, { prepare: fourDays });
	const svg = container.querySelector('[data-part="chart"] svg');
	assert.equal(svg.getAttribute('role'), 'img');
	assert.equal(svg.getAttribute('aria-label'), 'Study time over the last 14 days: 3 h 16 min in total. Longest day: Wed 25 Nov, 1 h 01 min.');
	const bars = all('[data-part="chart"] rect[data-day]');
	assert.equal(bars.length, 14);
	assert.deepEqual(bars.slice(-4).map(bar => bar.querySelector('title').textContent),
		['Tue 24 Nov: 45 min', 'Wed 25 Nov: 1 h 01 min', 'Thu 26 Nov: 1 h', 'Fri 27 Nov: 30 min']);
	assert.equal(bars[0].getAttribute('data-day'), '2026-11-14');
	assert.equal(bars[0].getAttribute('height'), '0');
	const heights = bars.slice(-4).map(bar => Number(bar.getAttribute('height')));
	assert.ok(heights[1] > heights[2] && heights[2] > heights[0] && heights[0] > heights[3], 'taller bars for longer days');
	assert.equal(bars.at(-1).getAttribute('class'), 'st-bar st-bar-today');
	assert.equal(all('[data-part="chart"] line[data-goal]').length, 1);
});

test('day labels sit under the chart as text of a fixed size, not inside the drawing', async t => {
	const { container, all, fixture } = await setup(t, { prepare: fourDays });
	assert.equal(all('[data-part="chart"] svg text').length, 0, 'text inside the drawing would shrink with it');
	const labels = container.querySelector('[data-part="chart"] ol');
	assert.equal(labels.getAttribute('aria-hidden'), 'true', 'the summary and the table already say this');
	const days = all('[data-part="chart"] ol li');
	assert.equal(days.length, 14);
	assert.deepEqual(days.slice(-2).map(day => fixture.text(day)), ['T 26', 'F 27']);
	assert.equal(days.at(-1).getAttribute('class'), 'st-chart-day st-chart-day-today');
	assert.equal(days[0].getAttribute('class'), 'st-chart-day');
});

test('the table keeps its meaning when a narrow layout stacks its rows', async t => {
	const { container, all } = await setup(t, { prepare: fourDays });
	assert.equal(container.querySelector('table').getAttribute('role'), 'table');
	assert.deepEqual(all('thead, tbody').map(group => group.getAttribute('role')), ['rowgroup', 'rowgroup']);
	assert.ok(all('tr').every(row => row.getAttribute('role') === 'row'));
	assert.ok(all('thead th').every(cell => cell.getAttribute('role') === 'columnheader'));
	assert.ok(all('tbody th').every(cell => cell.getAttribute('role') === 'rowheader'));
	assert.ok(all('tbody td').every(cell => cell.getAttribute('role') === 'cell'));
	assert.equal(all('tbody tr').length, 4);
});

test('while studying, today grows on the page', async t => {
	const { fixture, client, card, rows } = await setup(t, { prepare: fourDays });
	fixture.clock = at(41);
	await client.activity(at(41));
	fixture.clock = at(51);
	client.noteInput(at(51));
	client.tick();
	assert.equal(card('today'), 'Today 40 min of 1 h goal 0 breaks taken, 0 skipped');
	assert.deepEqual(rows()[0], ['Fri 27 Nov', '40 min', '0 taken, 0 skipped', 'Not met']);
});

test('meeting the goal today is said in words and extends the streak', async t => {
	const { fixture, client, card, rows } = await setup(t, { prepare: fourDays });
	fixture.session(at(41), 30);
	await client.refresh();
	await fixture.settle();
	assert.equal(card('today'), 'Today 1 h of 1 h goal 0 breaks taken, 0 skipped');
	assert.equal(card('streak'), 'Streak 3 days Goal met today');
	assert.equal(rows()[0][3], 'Goal met');
});

test('with the goal off there is no goal bar, no streak and no goal line', async t => {
	const { fixture, client, container, card, rows, all, shown } = await setup(t, { prepare: fourDays });
	await client.saveSettings({ dailyGoalMinutes: 0 });
	await fixture.settle();
	assert.equal(card('today'), 'Today 30 min 0 breaks taken, 0 skipped');
	assert.equal(container.querySelector('[data-card="today"] progress').hasAttribute('hidden'), true);
	assert.equal(container.querySelector('[data-card="streak"]').hasAttribute('hidden'), true);
	assert.equal(rows()[0][3], 'No goal');
	assert.equal(rows()[1][3], 'Goal met', 'earlier days keep the goal they were judged against');
	assert.equal(all('[data-part="chart"] line[data-goal]').length, 0);
	assert.equal(shown('chart'), true);
});

test('an error hides the numbers and leaves the message and Retry', async t => {
	const { fixture, client, container, shown } = await setup(t, { prepare: fourDays });
	fixture.fail = () => new Error('Could not read log.jsonl: permission denied');
	await client.refresh().catch(() => {});
	assert.equal(shown('cards'), false);
	assert.equal(shown('chart'), false);
	assert.equal(shown('days'), false);
	assert.match(fixture.text(container), /Could not read log\.jsonl: permission denied Your records were not changed\./);
	fixture.fail = null;
	await fixture.click(container, 'Retry');
	assert.equal(shown('cards'), true);
	assert.equal(shown('days'), true);
});

test('leaving the page stops its updates', async t => {
	const { fixture, client, mount, card } = await setup(t, { prepare: fourDays });
	mount.abort();
	fixture.session(at(41), 10);
	await client.refresh();
	await fixture.settle();
	assert.equal(card('today'), 'Today 30 min of 1 h goal 0 breaks taken, 0 skipped');
});
