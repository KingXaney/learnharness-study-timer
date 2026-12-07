/** The By session section of the Study Timer page: study time per session for
 * today, the last seven days or all time.
 *
 * Titles and kinds come from the app at the moment they are shown; a session id
 * is never written into the page, and a list that is hidden is emptied (`clear`).
 * Nothing here is a live region, and a render that changes no text touches no
 * element, so the list is not read out again while time runs.
 */
import { ROW_LIMIT, sessionRows } from '../core/session-rows.js';
import { createButtonRow, element, replaceChildren, setAttribute, setShown, setText } from './dom.js';

const RANGES = [['today', 'Today'], ['last7', 'Last 7 days'], ['all', 'All time']];
const COLUMNS = ['Session', 'Kind', 'Time'];
const EMPTY_RANGE = 'No study time in this range.';
const NO_NAMES = 'Session names are not available right now.';

export function createSessionsSection({ ctx, doc, signal, locale }) {
	const withRole = (node, role) => { node.setAttribute('role', role); return node; };
	const part = (tag, className, name) => {
		const node = element(doc, tag, className);
		node.setAttribute('data-part', name);
		return node;
	};

	const root = part('section', 'st-section st-sessions', 'sessions');
	const head = element(doc, 'div', 'st-sessions-head');
	// The host's button has no pressed state, so the range switch is made of the
	// plugin's own buttons. Colours, radius and sizes still come from the theme.
	const ranges = withRole(element(doc, 'div', 'st-ranges'), 'group');
	ranges.setAttribute('aria-label', 'Range');
	head.append(element(doc, 'h2', 'st-label', 'By session'), ranges);
	const note = part('p', 'st-empty', 'sessions-note');
	// The same explicit roles as the table of days: a narrow layout stacks the rows
	// with CSS, which would drop the table's built-in meaning.
	const table = withRole(element(doc, 'table', 'st-table st-sessions-table'), 'table');
	table.setAttribute('aria-label', 'Study time by session');
	const tableHead = withRole(element(doc, 'thead'), 'rowgroup'), headRow = withRole(element(doc, 'tr'), 'row');
	const body = withRole(element(doc, 'tbody'), 'rowgroup');
	for (const title of COLUMNS) {
		const cell = withRole(element(doc, 'th', '', title), 'columnheader');
		cell.setAttribute('scope', 'col');
		headRow.append(cell);
	}
	tableHead.append(headRow);
	table.append(tableHead, body);
	const tableBox = element(doc, 'div', 'st-table-box');
	tableBox.append(table);
	const actions = element(doc, 'div', 'st-actions');
	root.append(head, note, tableBox, actions);

	const more = createButtonRow({ ctx, doc, container: actions, signal });
	let range = RANGES[0][0];
	/** All sessions of the range are shown, not only the first ones. */
	let expanded = false;
	let latest = null, drawn = null;

	const rangeButtons = RANGES.map(([key, label]) => {
		const button = element(doc, 'button', 'st-range', label);
		button.setAttribute('type', 'button');
		button.setAttribute('data-range', key);
		button.setAttribute('data-label', label); // the stylesheet reserves the width of the selected state with it
		button.addEventListener('click', () => {
			if (signal.aborted || range === key) return; // the page is closed, or nothing to change
			range = key;
			expanded = false;
			render();
		});
		ranges.append(button);
		return [key, button];
	});

	function drawRow([key, title, kind, time]) {
		const row = withRole(element(doc, 'tr'), 'row');
		row.setAttribute('data-row', key);
		const header = withRole(element(doc, 'th'), 'rowheader');
		header.setAttribute('scope', 'row');
		// The stylesheet cuts a long title; the whole text stays in the cell and in the tooltip.
		const name = element(doc, 'span', 'st-session-title', title);
		if (key === 'session') name.setAttribute('title', title);
		header.append(name);
		row.append(header, withRole(element(doc, 'td', 'st-session-kind', kind), 'cell'), withRole(element(doc, 'td', 'st-session-time', time), 'cell'));
		return row;
	}

	/**
	 * @param data `{ bySession, sessions }`: the three ranges of the summary, and title
	 *   and kind by session id, or null when the app could not give them. Left out,
	 *   the latest data is drawn again.
	 */
	function render(data = latest) {
		latest = data;
		if (!data) return;
		const unavailable = data.sessions === null;
		let rows = [], message = null, toggle = null;
		if (unavailable) message = NO_NAMES;
		else {
			const list = sessionRows(data.bySession[range], data.sessions, { locale });
			if (list.rows.length <= ROW_LIMIT) expanded = false;
			else toggle = expanded ? `Show first ${ROW_LIMIT}` : `Show all (${list.rows.length})`;
			const sessions = expanded ? list.rows : list.rows.slice(0, ROW_LIMIT);
			rows = [...sessions.map(row => ['session', row.title, row.kind, row.time]), ...list.extras.map(row => [row.key, row.title, '', row.time])];
			if (!rows.length) message = EMPTY_RANGE;
		}
		const signature = JSON.stringify([range, message, rows, toggle]);
		if (signature === drawn) return;
		drawn = signature;

		setShown(ranges, !unavailable);
		for (const [key, button] of rangeButtons) setAttribute(button, 'aria-pressed', key === range ? 'true' : 'false');
		setText(note, message ?? '');
		setShown(note, message !== null);
		setShown(tableBox, rows.length > 0);
		replaceChildren(body, ...rows.map(drawRow));
		// One button that changes its words: it keeps the keyboard focus when it is pressed.
		more(toggle ? [{ key: 'more', label: toggle, variant: 'outline', onClick: () => { expanded = !expanded; render(); } }] : []);
	}

	/** Back to the state before the first render: titles are in the page only while
	 * the list is shown. The range the learner chose stays. */
	function clear() {
		latest = null;
		drawn = null;
		expanded = false;
		setText(note, '');
		setShown(note, false);
		setShown(tableBox, false);
		replaceChildren(body);
		more([]);
	}

	for (const [key, button] of rangeButtons) button.setAttribute('aria-pressed', key === range ? 'true' : 'false');
	clear();
	return { root, render, clear };
}
