/** Titles and kinds for the By session list, read from the app when they are shown.
 *
 * The plugin's own files hold session ids only. This is the one place that reads
 * the app's session list, and it takes two fields from it. It never reads a
 * session itself (`getSession`), so nothing that is said in one is seen here.
 */
import { storedSession } from '../core/place.js';

const text = value => (typeof value === 'string' ? value : '');

/** The session ids that occur in the history and in the open stretch. */
function sessionIds(entries, state) {
	const ids = new Set();
	const note = record => {
		const session = storedSession(record);
		if (typeof session === 'string') ids.add(session);
	};
	for (const entry of entries) if (entry?.t === 'study') note(entry);
	note(state?.stretch);
	return ids;
}

/**
 * @returns `{ [id]: { title, kind } }` for those of the ids that the app lists;
 *   `{}` when the history names no session, and the app is then not asked;
 *   `null` when the app's list cannot be read.
 */
export function sessionNames(learning, entries, state) {
	const ids = sessionIds(entries, state);
	if (!ids.size) return {};
	let list;
	try { list = learning.listSessions(); } catch { return null; }
	if (!Array.isArray(list)) return null;
	return Object.fromEntries(list
		.filter(item => ids.has(item?.id))
		.map(item => [item.id, { title: text(item.title), kind: text(item.kind) }]));
}
