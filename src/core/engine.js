/** Every change to the working state, as pure functions.
 *
 * Each function takes the current state, the settings and the current time in
 * milliseconds, and returns `{ state, log }`: the next state (the same object
 * when nothing changed) and the history entries to append. Nothing here reads a
 * clock, touches a file or mutates its input, so the backend and the page can
 * both run it and always agree.
 */
import { durations } from './settings.js';
import { toIso, toMs } from './time.js';

export const STATE_VERSION = 1;

export function initialState() {
	return {
		version: STATE_VERSION,
		/** The open study stretch: `start` and the latest reported input, `last`. */
		stretch: null,
		/** Paused by the learner. */
		paused: false,
		/** Study time since the last break from stretches that are already closed. */
		carriedMs: 0,
		/** After Snooze: the study time since the last break at which to remind again. */
		snoozeUntilMs: null,
		/** Breaks taken or skipped since the last long break. */
		rounds: 0,
		/** When the most recent stretch ended. */
		lastStudyEnd: null,
		/** The running break: `start`, `plannedMs`, `kind`. */
		break: null,
	};
}

const unchanged = state => ({ state, log: [] });

/** Close the open stretch at `end`. A stretch of no length leaves no entry. */
function closeStretch(state, end) {
	const start = toMs(state.stretch.start);
	const stop = Math.max(end, start);
	const log = stop > start ? [{ t: 'study', start: toIso(start), end: toIso(stop) }] : [];
	return {
		state: { ...state, stretch: null, carriedMs: state.carriedMs + (stop - start), lastStudyEnd: toIso(stop) },
		log,
	};
}

/** Apply what the passing of time alone changes. Runs before every operation
 * and before every display. */
export function settle(state, settings, now) {
	const { idleMs } = durations(settings);
	if (state.stretch && now - toMs(state.stretch.last) > idleMs) {
		// Idle: the stretch ended at the last input. The idle tail is not counted.
		return closeStretch(state, toMs(state.stretch.last));
	}
	return unchanged(state);
}

/** Input was seen at `lastInput`. Opens a stretch or moves the open one forward. */
export function recordActivity(state, settings, now, lastInput) {
	const at = Math.min(lastInput, now);
	const before = settle(state, settings, at);
	let next = before.state;
	if (!next.paused && !next.break) {
		if (!next.stretch) {
			// A ping that describes input from before the last stretch ended is stale.
			const stale = next.lastStudyEnd !== null && at < toMs(next.lastStudyEnd);
			if (!stale) next = { ...next, stretch: { start: toIso(at), last: toIso(at) } };
		} else if (at > toMs(next.stretch.last)) {
			next = { ...next, stretch: { ...next.stretch, last: toIso(at) } };
		}
	}
	const after = settle(next, settings, now);
	return { state: after.state, log: [...before.log, ...after.log] };
}

/** The window lost focus or was hidden: the stretch ends now. */
export function stopStretch(state, settings, now) {
	const settled = settle(state, settings, now);
	if (!settled.state.stretch) return settled;
	const closed = closeStretch(settled.state, now);
	return { state: closed.state, log: [...settled.log, ...closed.log] };
}

export function pause(state, settings, now) {
	const stopped = stopStretch(state, settings, now);
	return stopped.state.paused ? stopped : { state: { ...stopped.state, paused: true }, log: stopped.log };
}

export function resume(state, settings, now) {
	const settled = settle(state, settings, now);
	return settled.state.paused ? { state: { ...settled.state, paused: false }, log: settled.log } : settled;
}
