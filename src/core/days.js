/** Per-day summaries from the history. Stored instants are UTC; a day is the local
 * calendar day of whoever is looking, so the split happens here, at display time. */
import { storedSession } from './place.js';
import { MINUTE, isInstant, toMs } from './time.js';

const pad = value => String(value).padStart(2, '0');

/** The device's own calendar. `new Date(year, month, day)` gives the first instant
 * of a local day, including on days when the clocks change. */
export const localCalendar = Object.freeze({
	startOfDay(ms) {
		const date = new Date(ms);
		return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
	},
	addDays(dayStart, count) {
		const date = new Date(dayStart);
		return new Date(date.getFullYear(), date.getMonth(), date.getDate() + count).getTime();
	},
	key(dayStart) {
		const date = new Date(dayStart);
		return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	},
});

const KINDS = new Set(['short', 'long']);
const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

/** The instant an entry is filed under, or null when the entry is not usable. */
function entryTime(entry) {
	if (!isRecord(entry)) return null;
	switch (entry.t) {
		case 'study':
			return isInstant(entry.start) && isInstant(entry.end) && toMs(entry.end) > toMs(entry.start) ? toMs(entry.start) : null;
		case 'break':
			return isInstant(entry.start) && isInstant(entry.end) && toMs(entry.end) >= toMs(entry.start)
				&& KINDS.has(entry.kind) && Number.isFinite(entry.plannedMs) ? toMs(entry.start) : null;
		case 'skip':
			return isInstant(entry.at) && KINDS.has(entry.kind) ? toMs(entry.at) : null;
		case 'goal':
			return isInstant(entry.at) && Number.isInteger(entry.minutes) && entry.minutes >= 0 ? toMs(entry.at) : null;
		default:
			return null; // an entry type this version does not know
	}
}

/** Drop unusable entries, keep one `study` entry per start (the longest), and put
 * everything in time order. A crash between two writes can leave such a duplicate. */
export function normalizeEntries(entries) {
	const kept = [];
	const studyByStart = new Map();
	for (const entry of entries) {
		const time = entryTime(entry);
		if (time === null) continue;
		if (entry.t === 'study') {
			const earlier = studyByStart.get(entry.start);
			if (earlier) {
				if (toMs(entry.end) > toMs(earlier.entry.end)) earlier.entry = entry;
				continue;
			}
			const slot = { time, entry };
			studyByStart.set(entry.start, slot);
			kept.push(slot);
		} else kept.push({ time, entry });
	}
	return kept.sort((a, b) => a.time - b.time).map(slot => slot.entry);
}

/** Totals, streak, the 14-day series, the table rows and the time by session, for
 * the moment `now`. */
export function summarize(entries, { now, goalMinutes, calendar = localCalendar }) {
	const clean = normalizeEntries(entries);
	const studyMs = new Map(), breaks = new Map(), goals = [];
	/** Study time per place and day. A place is a session id, null for outside
	 * sessions, or undefined where nothing was recorded. */
	const places = new Map();
	const add = (map, dayStart, amount) => map.set(dayStart, (map.get(dayStart) ?? 0) + amount);
	const count = (dayStart, field) => {
		const day = breaks.get(dayStart) ?? { taken: 0, skipped: 0 };
		day[field]++;
		breaks.set(dayStart, day);
	};

	for (const entry of clean) {
		if (entry.t === 'study') {
			const start = toMs(entry.start), end = toMs(entry.end);
			const place = storedSession(entry);
			if (!places.has(place)) places.set(place, new Map());
			let dayStart = calendar.startOfDay(start);
			for (;;) {
				const nextDay = calendar.addDays(dayStart, 1);
				if (nextDay <= dayStart) break; // a calendar that does not advance must not loop
				const amount = Math.min(end, nextDay) - Math.max(start, dayStart);
				add(studyMs, dayStart, amount);
				add(places.get(place), dayStart, amount); // the same amounts: a range by place adds up to its total
				if (end <= nextDay) break;
				dayStart = nextDay;
			}
		} else if (entry.t === 'break') count(calendar.startOfDay(toMs(entry.start)), 'taken');
		else if (entry.t === 'skip') count(calendar.startOfDay(toMs(entry.at)), 'skipped');
		else goals.push({ at: toMs(entry.at), minutes: entry.minutes });
	}

	const today = calendar.startOfDay(now);
	/** The goal in force at the end of a day; today uses the current setting. */
	const goalFor = dayStart => {
		if (dayStart >= today || !goals.length) return goalMinutes;
		const dayEnd = calendar.addDays(dayStart, 1);
		let minutes = goals[0].minutes; // days before the first recorded goal use that goal
		for (const goal of goals) { if (goal.at < dayEnd) minutes = goal.minutes; else break; }
		return minutes;
	};
	const describe = dayStart => {
		const studied = studyMs.get(dayStart) ?? 0, goal = goalFor(dayStart), counts = breaks.get(dayStart);
		return {
			dayStart, key: calendar.key(dayStart), studyMs: studied,
			taken: counts?.taken ?? 0, skipped: counts?.skipped ?? 0,
			goalMinutes: goal, goalMet: goal > 0 && studied >= goal * MINUTE,
		};
	};

	const todayRow = describe(today);
	let streakDays = 0;
	for (let day = todayRow.goalMet ? today : calendar.addDays(today, -1); describe(day).goalMet; day = calendar.addDays(day, -1)) streakDays++;

	const lastDays = count => Array.from({ length: count }, (_, index) => calendar.addDays(today, index - (count - 1)));
	/** Time by place on the given days, or on every day when `days` is null. */
	const byPlace = days => {
		const range = { sessions: [], outsideMs: 0, unrecordedMs: 0 };
		for (const [place, perDay] of places) {
			const ms = (days ?? [...perDay.keys()]).reduce((sum, day) => sum + (perDay.get(day) ?? 0), 0);
			if (place === undefined) range.unrecordedMs = ms;
			else if (place === null) range.outsideMs = ms;
			else if (ms > 0) range.sessions.push({ id: place, ms });
		}
		range.sessions.sort((a, b) => b.ms - a.ms || (a.id < b.id ? -1 : 1)); // longest first, then by id
		return range;
	};
	return {
		today: todayRow,
		last7Ms: lastDays(7).reduce((sum, day) => sum + (studyMs.get(day) ?? 0), 0),
		allTimeMs: [...studyMs.values()].reduce((sum, value) => sum + value, 0),
		streakDays,
		chart: lastDays(14).map(describe),
		days: [...studyMs.keys()].filter(day => studyMs.get(day) > 0).sort((a, b) => b - a).map(describe),
		bySession: { today: byPlace([today]), last7: byPlace(lastDays(7)), all: byPlace(null) },
	};
}
