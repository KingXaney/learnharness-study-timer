import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { MINUTE, SECOND } from '../src/core/time.js';
import { createSessionsSection } from '../src/frontend/sessions-section.js';
import { createFixture } from './helpers/fixture.js';

const A = 'chat_mb2k1x9q_1a2b3c4d', B = 'chat_mb2k2z00_9f8e7d6c', C = 'chat_mb2k3aaa_00000000';
const names = {
	[A]: { title: 'Linear algebra: eigenvalues', kind: 'teach' },
	[B]: { title: 'Practice: integrals', kind: 'practice' },
	[C]: { title: 'Organic chemistry', kind: 'teach' },
};
/** One range of the summary, as `days.js` returns it. */
const range = (sessions = [], outsideMs = 0, unrecordedMs = 0) => ({ sessions: sessions.map(([id, ms]) => ({ id, ms })), outsideMs, unrecordedMs });
/** A week in which today is a part of the last seven days, and those a part of all time. */
const week = {
	today: range([[A, 72 * MINUTE], [B, 24 * MINUTE]], 6 * MINUTE),
	last7: range([[A, 150 * MINUTE], [B, 24 * MINUTE], [C, 30 * SECOND]], 6 * MINUTE),
	all: range([[A, 150 * MINUTE], [B, 24 * MINUTE], [C, 30 * SECOND], ['chat_gone', 40 * MINUTE]], 6 * MINUTE, 125 * MINUTE),
};

function setup(t) {
	const fixture = createFixture(t);
	const mount = new AbortController();
	const section = createSessionsSection({ ctx: fixture.ctx, doc: fixture.document, signal: mount.signal, locale: 'en' });
	fixture.document.body.append(section.root);
	const all = selector => [...section.root.querySelectorAll(selector)];
	const one = selector => section.root.querySelector(selector);
	return {
		fixture, section, mount, all, one,
		rows: () => all('tbody tr').map(row => [...row.children].map(cell => cell.textContent)),
		pressed: () => all('.st-range').map(button => [button.textContent, button.getAttribute('aria-pressed')]),
		press: label => all('.st-range').find(button => button.textContent === label).click(),
		shown: selector => Boolean(one(selector)) && !one(selector).hasAttribute('hidden'),
		note: () => (one('[data-part="sessions-note"]').hasAttribute('hidden') ? null : one('[data-part="sessions-note"]').textContent),
	};
}
/** `count` sessions with titles, the longest first: Session 01 has `count` minutes. */
function many(count) {
	const ids = Array.from({ length: count }, (_, index) => `chat_${String(index + 1).padStart(2, '0')}`);
	return {
		sessions: Object.fromEntries(ids.map((id, index) => [id, { title: `Session ${String(index + 1).padStart(2, '0')}`, kind: index % 2 ? 'practice' : 'teach' }])),
		bySession: Object.fromEntries(['today', 'last7', 'all'].map(key => [key, range(ids.map((id, index) => [id, (count - index) * MINUTE]), 3 * MINUTE)])),
	};
}

test('the section is headed By session and has a group Range of three buttons, Today pressed first', t => {
	const { section, one, all, pressed } = setup(t);
	section.render({ bySession: week, sessions: names });
	assert.equal(section.root.getAttribute('data-part'), 'sessions');
	assert.equal(one('h2').textContent, 'By session');
	const group = one('[role="group"]');
	assert.equal(group.getAttribute('aria-label'), 'Range');
	assert.deepEqual(pressed(), [['Today', 'true'], ['Last 7 days', 'false'], ['All time', 'false']]);
	assert.ok(all('.st-range').every(button => button.parentNode === group && button.getAttribute('type') === 'button'));
});

test('rows show the title, the kind and the time, longest first, then the extra rows', t => {
	const { section, rows } = setup(t);
	section.render({ bySession: week, sessions: names });
	assert.deepEqual(rows(), [
		['Linear algebra: eigenvalues', 'Teaching', '1 h 12 min'],
		['Practice: integrals', 'Practice', '24 min'],
		['Outside sessions', '', '6 min'],
	]);
});

test('pressing a range shows that range and moves the pressed state', t => {
	const { section, rows, pressed, press } = setup(t);
	section.render({ bySession: week, sessions: names });
	press('All time');
	assert.deepEqual(pressed(), [['Today', 'false'], ['Last 7 days', 'false'], ['All time', 'true']]);
	assert.deepEqual(rows(), [
		['Linear algebra: eigenvalues', 'Teaching', '2 h 30 min'],
		['Practice: integrals', 'Practice', '24 min'],
		['Organic chemistry', 'Teaching', 'under 1 min'],
		['Outside sessions', '', '6 min'],
		['Deleted sessions', '', '40 min'],
		['Not recorded', '', '2 h 05 min'],
	]);
	press('Last 7 days');
	assert.deepEqual(pressed(), [['Today', 'false'], ['Last 7 days', 'true'], ['All time', 'false']]);
	assert.equal(rows().length, 4);
	press('Last 7 days');
	assert.equal(rows().length, 4, 'pressing the selected range again changes nothing');
});

test('the list is a table named Study time by session, with three columns and explicit roles', t => {
	const { section, one, all } = setup(t);
	section.render({ bySession: week, sessions: names });
	const table = one('table');
	assert.equal(table.getAttribute('role'), 'table');
	assert.equal(table.getAttribute('aria-label'), 'Study time by session');
	assert.deepEqual(all('thead th').map(cell => cell.textContent), ['Session', 'Kind', 'Time']);
	assert.deepEqual(all('thead, tbody').map(group => group.getAttribute('role')), ['rowgroup', 'rowgroup']);
	assert.ok(all('tr').every(row => row.getAttribute('role') === 'row'));
	assert.ok(all('thead th').every(cell => cell.getAttribute('role') === 'columnheader' && cell.getAttribute('scope') === 'col'));
	assert.ok(all('tbody th').every(cell => cell.getAttribute('role') === 'rowheader' && cell.getAttribute('scope') === 'row'));
	assert.ok(all('tbody td').every(cell => cell.getAttribute('role') === 'cell'));
	assert.deepEqual(all('tbody tr').map(row => row.getAttribute('data-row')), ['session', 'session', 'outside']);
});

test('the extra rows are there only when they have time', t => {
	const { section, rows } = setup(t);
	section.render({ bySession: { ...week, today: range([[A, 5 * MINUTE]]) }, sessions: names });
	assert.deepEqual(rows(), [['Linear algebra: eigenvalues', 'Teaching', '5 min']]);
	section.render({ bySession: { ...week, today: range([], 0, 9 * MINUTE) }, sessions: names });
	assert.deepEqual(rows(), [['Not recorded', '', '9 min']]);
});

test('a range without time says so in place of the table, and the switch stays', t => {
	const { section, rows, shown, note, pressed, press } = setup(t);
	section.render({ bySession: { ...week, today: range() }, sessions: names });
	assert.equal(note(), 'No study time in this range.');
	assert.equal(shown('.st-table-box'), false);
	assert.deepEqual(rows(), []);
	assert.equal(shown('[role="group"]'), true);
	assert.equal(pressed()[0][1], 'true');
	press('All time');
	assert.equal(note(), null);
	assert.equal(shown('.st-table-box'), true);
	assert.equal(rows().length, 6);
});

test('more than twenty sessions: the first twenty, then Show all, then Show first 20', async t => {
	const { fixture, section, rows } = setup(t);
	section.render(many(34));
	assert.equal(rows().length, 21, 'twenty sessions and the extra row');
	assert.deepEqual(rows()[0], ['Session 01', 'Teaching', '34 min']);
	assert.deepEqual(rows()[19], ['Session 20', 'Practice', '15 min']);
	assert.deepEqual(rows()[20], ['Outside sessions', '', '3 min'], 'the extra rows always show');
	assert.deepEqual(fixture.buttons(section.root).slice(3), ['Show all (34)']);

	const button = fixture.button(section.root, 'Show all (34)');
	await fixture.click(section.root, 'Show all (34)');
	assert.equal(rows().length, 35);
	assert.deepEqual(rows()[33], ['Session 34', 'Practice', '1 min']);
	assert.equal(fixture.button(section.root, 'Show first 20'), button, 'the same button, so that keyboard focus stays on it');

	await fixture.click(section.root, 'Show first 20');
	assert.equal(rows().length, 21);
	assert.deepEqual(fixture.buttons(section.root).slice(3), ['Show all (34)']);
});

test('twenty sessions or fewer need no button', t => {
	const { fixture, section, rows } = setup(t);
	section.render(many(20));
	assert.equal(rows().length, 21);
	assert.deepEqual(fixture.buttons(section.root), ['Today', 'Last 7 days', 'All time']);
});

test('changing the range folds the list again', async t => {
	const { fixture, section, rows, press } = setup(t);
	section.render(many(25));
	await fixture.click(section.root, 'Show all (25)');
	assert.equal(rows().length, 26);
	press('All time');
	assert.equal(rows().length, 21);
	assert.deepEqual(fixture.buttons(section.root).slice(3), ['Show all (25)']);
});

test('a long title is whole in the text and in the tooltip', t => {
	const { section, one } = setup(t);
	const title = `${'Thermodynamics and statistical mechanics, part two: '.repeat(4)}entropy`.slice(0, 200);
	assert.equal(title.length, 200);
	section.render({ bySession: { ...week, today: range([[A, 5 * MINUTE]], MINUTE) }, sessions: { [A]: { title, kind: 'teach' } } });
	const cell = one('tbody tr[data-row="session"] th');
	assert.equal(cell.textContent, title, 'a screen reader gets all of it');
	const name = cell.querySelector('.st-session-title');
	assert.equal(name.textContent, title);
	assert.equal(name.getAttribute('title'), title, 'and so does a pointer that rests on it');
	assert.equal(one('tbody tr[data-row="outside"] .st-session-title').hasAttribute('title'), false, 'a short fixed label needs no tooltip');
});

test('a session without a title reads Untitled session, and two with one title are two rows', t => {
	const { section, rows } = setup(t);
	const sessions = { [A]: { title: '', kind: 'teach' }, [B]: { title: 'Calculus', kind: 'teach' }, [C]: { title: 'Calculus', kind: 'practice' } };
	section.render({ bySession: { ...week, today: range([[A, 9 * MINUTE], [B, 8 * MINUTE], [C, 7 * MINUTE]]) }, sessions });
	assert.deepEqual(rows(), [['Untitled session', 'Teaching', '9 min'], ['Calculus', 'Teaching', '8 min'], ['Calculus', 'Practice', '7 min']]);
});

test('when the app cannot give the session names the section says so, with no switch and no table', t => {
	const { fixture, section, shown, note, one } = setup(t);
	section.render({ bySession: week, sessions: null });
	assert.equal(one('h2').textContent, 'By session');
	assert.equal(note(), 'Session names are not available right now.');
	assert.equal(shown('[role="group"]'), false);
	assert.equal(shown('.st-table-box'), false);
	assert.deepEqual(fixture.buttons(section.root).slice(3), []);

	section.render({ bySession: week, sessions: names }); // the names are back
	assert.equal(note(), null);
	assert.equal(shown('[role="group"]'), true);
	assert.equal(shown('.st-table-box'), true);
});

test('a render that changes no text touches no element', t => {
	const { section, all } = setup(t);
	section.render({ bySession: week, sessions: names });
	const before = [...all('tbody tr'), ...all('tbody th, tbody td'), ...all('.st-range')];
	// Two seconds later: the running stretch is longer, and every text is the same.
	const later = { ...week, today: range([[A, 72 * MINUTE + 2 * SECOND], [B, 24 * MINUTE]], 6 * MINUTE) };
	section.render({ bySession: later, sessions: { ...names } });
	const after = [...all('tbody tr'), ...all('tbody th, tbody td'), ...all('.st-range')];
	assert.equal(after.length, before.length);
	assert.ok(after.every((node, index) => node === before[index]), 'the very same elements');

	section.render({ bySession: { ...week, today: range([[A, 73 * MINUTE], [B, 24 * MINUTE]], 6 * MINUTE) }, sessions: names });
	assert.equal(all('tbody tr')[0].children[2].textContent, '1 h 13 min', 'a new minute is shown');
});

test('nothing in the section is announced by itself, and no session id is written into the page', t => {
	const { section, all, press } = setup(t);
	section.render({ bySession: week, sessions: names });
	press('All time');
	assert.deepEqual(all('[aria-live], [role="status"], [role="alert"], [role="timer"], [role="log"]'), []);
	assert.doesNotMatch(section.root.outerHTML, /chat_/);
});

test('after the page is closed the buttons do nothing', t => {
	const { section, mount, rows, pressed, press } = setup(t);
	section.render({ bySession: week, sessions: names });
	mount.abort();
	press('All time');
	assert.equal(pressed()[0][1], 'true');
	assert.equal(rows().length, 3);
});

test('a cleared list holds no title and no button, and is drawn again when it is rendered again', async t => {
	const { fixture, section, rows, pressed, press } = setup(t);
	const data = many(25);
	section.render(data);
	press('Last 7 days');
	await fixture.click(section.root, 'Show all (25)');
	assert.equal(rows().length, 26);

	section.clear();
	assert.deepEqual(rows(), []);
	assert.doesNotMatch(section.root.outerHTML, /Session \d\d/, 'no title stays behind in a list nobody sees');
	assert.deepEqual(fixture.buttons(section.root), ['Today', 'Last 7 days', 'All time']);
	section.clear(); // clearing an empty list is nothing

	section.render(data);
	assert.equal(rows().length, 21, 'the same data is drawn again, folded');
	assert.equal(pressed()[1][1], 'true', 'the range the learner chose is kept');
});

// ---- the stylesheet: what a test without a layout engine can still pin down ----

const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of the first rule whose selector list is exactly `selector`. */
function rule(text, selector) {
	const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
	const match = new RegExp(`(?:^|[}{])\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(text);
	assert.ok(match, `no rule for ${selector}`);
	return match[1];
}
const narrow = css.slice(css.indexOf('@container st-page (max-width: 520px)'));

test('the stylesheet cuts a long title with an ellipsis', () => {
	const title = rule(css, '.st-session-title');
	assert.match(title, /overflow:\s*hidden/);
	assert.match(title, /text-overflow:\s*ellipsis/);
	assert.match(title, /white-space:\s*nowrap/);
});

test('the selected range is marked by more than colour, and every range button shows the focus ring', () => {
	assert.match(rule(css, '.st-range[aria-pressed="true"]'), /font-weight:\s*700/);
	assert.match(rule(css, '.st-range[aria-pressed="true"]'), /border-color:\s*var\(--foreground/);
	assert.match(rule(css, '.st-range:focus-visible'), /outline:\s*2px solid var\(--ring/);
});

test('in a narrow pane the range buttons are 44 px high and the kind goes under the title', () => {
	assert.ok(narrow.length > 0 && narrow.length < css.length, 'the narrow layout is the last block');
	assert.match(rule(narrow, '.st-range'), /min-height:\s*44px/);
	assert.match(rule(narrow, '.st-sessions-table tbody td.st-session-time'), /grid-area:\s*1 \/ 2/);
	assert.match(rule(narrow, '.st-sessions-table tbody td.st-session-kind'), /grid-area:\s*2 \/ 1/);
});
