/** The rows of the By session list, the texts that go with them, and the quick
 * panel's line for one session. Pure.
 *
 * The plugin's files hold ids only. Title and kind come from the app's session
 * list at the moment they are shown (`known`), so a session the app no longer
 * lists has no row of its own: its time is counted under Deleted sessions.
 */
import { MINUTE, formatDuration } from './time.js';

/** How many sessions the list shows before "Show all". */
export const ROW_LIMIT = 20;

/** The app's own kinds and the words shown for them. A kind this version does
 * not know shows no word instead of a wrong one. */
const KINDS = { teach: 'Teaching', practice: 'Practice' };
const UNTITLED = 'Untitled session';
/** The rows below the sessions, in the order they are shown. */
const EXTRAS = [['outside', 'Outside sessions'], ['deleted', 'Deleted sessions'], ['unrecorded', 'Not recorded']];

/** A row's time: the page's usual format, but never "0 min" for a row that has time. */
export const rowTime = ms => (ms < MINUTE ? 'under 1 min' : formatDuration(ms));

const text = value => (typeof value === 'string' ? value.trim() : '');
const byId = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * @param range one range of the summary: `{ sessions: [{ id, ms }], outsideMs, unrecordedMs }`
 * @param known `{ [id]: { title, kind } }` for the sessions the app lists
 * @returns `rows` for the sessions, longest first, `extras` for the rows below
 *   them that have time, and `totalMs`, the sum of everything returned
 */
export function sessionRows(range, known, { locale } = {}) {
	const rows = [];
	let deletedMs = 0;
	for (const { id, ms } of range.sessions) {
		if (!(ms > 0)) continue;
		// Own keys only: an id such as "constructor" is not a session because every object has one.
		if (!Object.hasOwn(known, id)) { deletedMs += ms; continue; }
		const { title, kind } = known[id] ?? {};
		rows.push({
			id, title: text(title) || UNTITLED,
			kind: typeof kind === 'string' && Object.hasOwn(KINDS, kind) ? KINDS[kind] : '',
			ms, time: rowTime(ms),
		});
	}
	// Equal titles are two sessions, so the id settles the order and keeps it stable.
	rows.sort((a, b) => b.ms - a.ms || a.title.localeCompare(b.title, locale) || byId(a.id, b.id));

	const amounts = { outside: range.outsideMs, deleted: deletedMs, unrecorded: range.unrecordedMs };
	const extras = EXTRAS.filter(([key]) => amounts[key] > 0)
		.map(([key, title]) => ({ key, title, ms: amounts[key], time: rowTime(amounts[key]) }));
	return { rows, extras, totalMs: [...rows, ...extras].reduce((sum, row) => sum + row.ms, 0) };
}

/** The quick panel's line for the session a window shows. */
export function sessionLine(bySession, id) {
	const timeIn = range => range.sessions.find(session => session.id === id)?.ms ?? 0;
	const today = timeIn(bySession.today), all = timeIn(bySession.all);
	if (!(all > 0)) return 'This session: no time yet';
	return `This session: ${today > 0 ? `${rowTime(today)} today` : 'no time today'} · ${rowTime(all)} in all`;
}
