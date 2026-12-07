/** Every change to the working state, as pure functions.
 *
 * Each function takes the current state, the settings and the current time in
 * milliseconds, and returns `{ state, log }`: the next state (the same object
 * when nothing changed) and the history entries to append. Nothing here reads a
 * clock, touches a file or mutates its input, so the backend and the page can
 * both run it and always agree.
 */
import { sessionKey, storedSession } from './place.js';
import { durations } from './settings.js';
import { isInstant, toIso, toMs } from './time.js';

export const STATE_VERSION = 1;

export function initialState() {
	return {
		version: STATE_VERSION,
		/** The open study stretch: `start`, the latest reported input, `last`, and the
		 * `session` it is counted in (see place.js; the key is left out when not recorded). */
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

/** A new stretch that begins with input at `at`, counted in `session`. */
const openStretch = (at, session) => ({ start: toIso(at), last: toIso(at), ...sessionKey(session) });

/** Close the open stretch at `end`. A stretch of no length leaves no entry. */
function closeStretch(state, end) {
	const start = toMs(state.stretch.start);
	const stop = Math.max(end, start);
	const log = stop > start ? [{ t: 'study', start: toIso(start), end: toIso(stop), ...sessionKey(state.stretch.session) }] : [];
	return {
		state: { ...state, stretch: null, carriedMs: state.carriedMs + (stop - start), lastStudyEnd: toIso(stop) },
		log,
	};
}

/** Restart the clock since the last break. */
const restartBreakClock = state => (
	state.carriedMs === 0 && state.snoozeUntilMs === null ? state : { ...state, carriedMs: 0, snoozeUntilMs: null }
);

/** Apply what the passing of time alone changes. Runs before every operation
 * and before every display. */
export function settle(state, settings, now) {
	const { idleMs, shortBreakMs, longBreakMs } = durations(settings);
	let next = state, log = [];
	if (next.stretch && now - toMs(next.stretch.last) > idleMs) {
		// Idle: the stretch ended at the last input. The idle tail is not counted.
		({ state: next, log } = closeStretch(next, toMs(next.stretch.last)));
	}
	if (!next.stretch && !next.break && next.lastStudyEnd !== null) {
		// Time away counts as a break, but is not listed as one.
		const away = now - toMs(next.lastStudyEnd);
		if (away >= shortBreakMs) next = restartBreakClock(next);
		if (away >= longBreakMs && next.rounds !== 0) next = { ...next, rounds: 0 };
	}
	return { state: next, log };
}

/** Study time since the last break. Expects a settled state. */
export function sinceBreakMs(state, now) {
	const open = state.stretch ? Math.max(0, now - toMs(state.stretch.start)) : 0;
	return state.carriedMs + open;
}

/** Every break that comes due is one round; the last round's break is long. */
export function nextBreakKind(state, settings) {
	return state.rounds + 1 >= settings.roundsBeforeLong ? 'long' : 'short';
}

/** The study time since the last break at which the next reminder is due. */
export function dueThresholdMs(state, settings) {
	return state.snoozeUntilMs ?? durations(settings).studyMs;
}

/** Expects a settled state. */
export function isBreakDue(state, settings, now) {
	return settings.remindersEnabled && !state.break && sinceBreakMs(state, now) >= dueThresholdMs(state, settings);
}

/** Input was seen at `lastInput`, in the place `session` (see place.js). Opens a
 * stretch or moves the open one forward. Input from another place than the open
 * stretch's is a move: the stretch ends at that input and the next one starts
 * there, at the same instant, so nothing else about the state changes. */
export function recordActivity(state, settings, now, lastInput, session) {
	const at = Math.min(lastInput, now);
	const before = settle(state, settings, at);
	let next = before.state;
	const log = [...before.log];
	if (!next.paused && !next.break) {
		if (!next.stretch) {
			// A ping that describes input from before the last stretch ended is stale.
			const stale = next.lastStudyEnd !== null && at < toMs(next.lastStudyEnd);
			if (!stale) next = { ...next, stretch: openStretch(at, session) };
		} else if (at >= toMs(next.stretch.last) && next.stretch.session !== session) {
			// Input older than what the stretch already has never moves time to another place.
			const closed = closeStretch(next, at);
			log.push(...closed.log);
			next = { ...closed.state, stretch: openStretch(at, session) };
		} else if (at > toMs(next.stretch.last)) {
			next = { ...next, stretch: { ...next.stretch, last: toIso(at) } };
		}
	}
	const after = settle(next, settings, now);
	return { state: after.state, log: [...log, ...after.log] };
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

/** One round is over: count it, and restart the clock since the last break. */
function finishRound(state, kind) {
	return { ...restartBreakClock(state), rounds: kind === 'long' ? 0 : state.rounds + 1 };
}

export function startBreak(state, settings, now) {
	if (state.break) return unchanged(state);
	const stopped = stopStretch(state, settings, now);
	const kind = nextBreakKind(stopped.state, settings);
	const { shortBreakMs, longBreakMs } = durations(settings);
	const plannedMs = kind === 'long' ? longBreakMs : shortBreakMs;
	return { state: { ...stopped.state, break: { start: toIso(now), plannedMs, kind } }, log: stopped.log };
}

/** End the running break at `end` (never before it started). */
export function endBreak(state, settings, end) {
	if (!state.break) return unchanged(state);
	const { start, plannedMs, kind } = state.break;
	const stop = Math.max(end, toMs(start));
	return {
		state: finishRound({ ...state, break: null }, kind),
		log: [{ t: 'break', start, end: toIso(stop), plannedMs, kind }],
	};
}

/** Remind again after the snooze length of further study. */
export function snoozeBreak(state, settings, now) {
	const settled = settle(state, settings, now);
	const snoozeUntilMs = sinceBreakMs(settled.state, now) + durations(settings).snoozeMs;
	return { state: { ...settled.state, snoozeUntilMs }, log: settled.log };
}

/** No break this round: the stretch is closed so that the clock can restart. */
export function skipBreak(state, settings, now) {
	if (state.break) return unchanged(state);
	const stopped = stopStretch(state, settings, now);
	const kind = nextBreakKind(stopped.state, settings);
	return {
		state: finishRound(stopped.state, kind),
		log: [...stopped.log, { t: 'skip', at: toIso(now), kind }],
	};
}

/** Backend start-up: whatever was open when the app stopped is closed where it
 * is known to have ended. A break that is still running keeps running. */
export function recover(state, settings, now) {
	let next = state;
	const log = [];
	const apply = result => { next = result.state; log.push(...result.log); };
	if (next.stretch) apply(closeStretch(next, toMs(next.stretch.last)));
	if (next.break) {
		const plannedEnd = toMs(next.break.start) + next.break.plannedMs;
		if (now >= plannedEnd) apply(endBreak(next, settings, plannedEnd));
	}
	apply(settle(next, settings, now));
	return { state: next, log };
}

const isRecord = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isDuration = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;

/** Read a saved working state. A value that does not fit is an error, never a
 * silent reset; keys this version does not know are dropped. The one exception is
 * the stretch's session: its time is good even when the session cannot be read. */
export function readState(saved) {
	const fail = what => { throw new Error(`The saved timer state is not valid: ${what}.`); };
	if (!isRecord(saved)) fail('not an object');
	const { stretch, paused, carriedMs, snoozeUntilMs, rounds, lastStudyEnd } = saved;
	if (stretch !== null && !(isRecord(stretch) && isInstant(stretch.start) && isInstant(stretch.last))) fail('stretch');
	if (typeof paused !== 'boolean') fail('paused');
	if (!isDuration(carriedMs)) fail('carriedMs');
	if (snoozeUntilMs !== null && !isDuration(snoozeUntilMs)) fail('snoozeUntilMs');
	if (!Number.isInteger(rounds) || rounds < 0) fail('rounds');
	if (lastStudyEnd !== null && !isInstant(lastStudyEnd)) fail('lastStudyEnd');
	const pause = saved.break;
	if (pause !== null && !(isRecord(pause) && isInstant(pause.start) && isDuration(pause.plannedMs) && pause.plannedMs > 0
		&& (pause.kind === 'short' || pause.kind === 'long'))) fail('break');
	return {
		version: STATE_VERSION,
		stretch: stretch && { start: stretch.start, last: stretch.last, ...sessionKey(storedSession(stretch)) },
		paused, carriedMs, snoozeUntilMs, rounds, lastStudyEnd,
		break: pause && { start: pause.start, plannedMs: pause.plannedMs, kind: pause.kind },
	};
}
