/** The Study Timer page: the live block, then totals, the 14-day chart, the time by
 * session and the days. */
import { MINUTE, formatDuration } from '../core/time.js';
import { createChart } from './chart.js';
import { element, plural, replaceChildren, setAttribute, setShown, setText } from './dom.js';
import { createSessionsSection } from './sessions-section.js';
import { mountStatus } from './status.js';

const EMPTY = 'No study time recorded yet. Study Timer counts by itself while this window is in focus and you are active.';

/** Dates are shown in the reader's own language and time zone. */
function dayFormats(locale) {
	const day = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short' });
	const weekday = new Intl.DateTimeFormat(locale, { weekday: 'narrow' });
	const dayNumber = new Intl.DateTimeFormat(locale, { day: 'numeric' });
	return { day: ms => day.format(new Date(ms)), weekday: ms => weekday.format(new Date(ms)), dayNumber: ms => dayNumber.format(new Date(ms)) };
}

const goalText = day => (day.goalMinutes === 0 ? 'No goal' : day.goalMet ? 'Goal met' : 'Not met');
const breaksText = day => `${day.taken} taken, ${day.skipped} skipped`;

export function mountPage({ ctx, client, doc, container, signal, locale }) {
	const formats = dayFormats(locale);
	const part = (tag, className, name) => {
		const node = element(doc, tag, className);
		node.setAttribute('data-part', name);
		return node;
	};

	const root = element(doc, 'div', 'st-page');
	const statusSlot = element(doc, 'div', 'st-page-status');
	const cards = part('dl', 'st-cards', 'cards');
	const empty = part('p', 'st-empty', 'empty');
	empty.textContent = EMPTY;
	const chartSection = part('section', 'st-section', 'chart');
	const chartBox = element(doc, 'div', 'st-chart');
	chartSection.append(element(doc, 'h2', 'st-label', 'Last 14 days'), chartBox);
	const daysSection = part('section', 'st-section', 'days');
	// A narrow layout stacks each row with CSS, which would drop the table's built-in
	// meaning for assistive technology. The explicit roles keep it.
	const withRole = (node, role) => { node.setAttribute('role', role); return node; };
	const table = withRole(element(doc, 'table', 'st-table'), 'table');
	const head = withRole(element(doc, 'thead'), 'rowgroup'), headRow = withRole(element(doc, 'tr'), 'row');
	const body = withRole(element(doc, 'tbody'), 'rowgroup');
	for (const title of ['Day', 'Study', 'Breaks', 'Goal']) {
		const cell = withRole(element(doc, 'th', '', title), 'columnheader');
		cell.setAttribute('scope', 'col');
		headRow.append(cell);
	}
	head.append(headRow);
	table.append(element(doc, 'caption', 'st-label', 'Days'), head, body);
	const tableBox = element(doc, 'div', 'st-table-box');
	tableBox.append(table);
	daysSection.append(tableBox);
	const sessions = createSessionsSection({ ctx, doc, signal, locale });
	root.append(statusSlot, cards, empty, chartSection, sessions.root, daysSection);
	container.append(root);

	function card(name, label) {
		const box = element(doc, 'div', 'st-card');
		box.setAttribute('data-card', name);
		const value = element(doc, 'dd', 'st-value');
		box.append(element(doc, 'dt', 'st-label', label), value);
		cards.append(box);
		const extra = className => { const node = element(doc, 'dd', className); box.append(node); return node; };
		return { box, value, extra };
	}
	const today = card('today', 'Today');
	const todayGoal = today.extra('st-sub');
	const meter = element(doc, 'progress', 'st-meter');
	meter.setAttribute('max', '1');
	meter.setAttribute('aria-label', 'Progress toward today\'s goal');
	today.extra('st-meter-box').append(meter);
	const todayBreaks = today.extra('st-sub');
	const week = card('week', 'Last 7 days');
	const all = card('all', 'All time');
	const streak = card('streak', 'Streak');
	const streakNote = streak.extra('st-sub');

	mountStatus({ ctx, client, doc, container: statusSlot, signal });
	const chart = createChart({ doc, container: chartBox, formats });
	let rowsDrawn = null;

	/** Session titles are read from the app only for a list that shows them: while
	 * this page is open and the learner has time per session switched on. */
	let releaseNames = null;
	function wantNames(wanted) {
		if (wanted && !releaseNames) releaseNames = client.wantHistory({ names: true });
		else if (!wanted && releaseNames) { releaseNames(); releaseNames = null; }
	}

	function renderRows(days) {
		const rows = days.map(day => [day.key, formats.day(day.dayStart), formatDuration(day.studyMs), breaksText(day), goalText(day)]);
		const signature = JSON.stringify(rows);
		if (signature === rowsDrawn) return;
		rowsDrawn = signature;
		replaceChildren(body, ...rows.map(([key, name, ...cells]) => {
			const row = withRole(element(doc, 'tr'), 'row');
			row.setAttribute('data-day', key);
			const header = withRole(element(doc, 'th', '', name), 'rowheader');
			header.setAttribute('scope', 'row');
			row.append(header, ...cells.map(text => withRole(element(doc, 'td', '', text), 'cell')));
			return row;
		}));
	}

	function render() {
		const summary = client.status === 'error' ? null : client.summary();
		const hasDays = Boolean(summary) && summary.days.length > 0;
		const perSession = client.snapshot?.settings.timePerSession === true;
		wantNames(perSession);
		// By session waits for the titles, so that it never shows a list without them.
		const hasSessions = hasDays && perSession && client.sessions !== undefined;
		setShown(cards, Boolean(summary));
		setShown(empty, Boolean(summary) && !hasDays);
		setShown(chartSection, hasDays);
		setShown(sessions.root, hasSessions);
		if (!hasSessions) sessions.clear(); // a hidden list keeps no titles
		setShown(daysSection, hasDays);
		if (!summary) return;

		const { studyMs, goalMinutes, goalMet, taken, skipped } = summary.today;
		setText(today.value, formatDuration(studyMs));
		setShown(todayGoal, goalMinutes > 0);
		setText(todayGoal, goalMinutes > 0 ? `of ${formatDuration(goalMinutes * MINUTE)} goal` : '');
		setShown(meter, goalMinutes > 0);
		setAttribute(meter, 'value', goalMinutes > 0 ? Math.round(Math.min(1, studyMs / (goalMinutes * MINUTE)) * 100) / 100 : 0);
		setText(todayBreaks, `${plural(taken, 'break')} taken, ${skipped} skipped`);
		setText(week.value, formatDuration(summary.last7Ms));
		setText(all.value, formatDuration(summary.allTimeMs));
		setShown(streak.box, goalMinutes > 0);
		setText(streak.value, plural(summary.streakDays, 'day'));
		setText(streakNote, goalMet ? 'Goal met today' : 'Today\'s goal not met yet');

		if (hasDays) {
			chart(summary.chart, goalMinutes);
			renderRows(summary.days);
		}
		if (hasSessions) sessions.render({ bySession: summary.bySession, sessions: client.sessions });
	}

	const unsubscribe = client.subscribe(render);
	render();
	signal.addEventListener('abort', () => { unsubscribe(); wantNames(false); }, { once: true });
}
