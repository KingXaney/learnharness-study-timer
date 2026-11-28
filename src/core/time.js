/** Instants and the text shown for them. Every stored or transmitted instant is
 * an ISO 8601 UTC string; the pure logic works in epoch milliseconds. */

export const SECOND = 1000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;

const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

export function isInstant(value) {
	return typeof value === 'string' && INSTANT.test(value) && Number.isFinite(Date.parse(value));
}

export function toMs(value) {
	if (!isInstant(value)) throw new TypeError('Expected an ISO 8601 UTC instant ending in Z.');
	return Date.parse(value);
}

export function toIso(ms) {
	if (typeof ms !== 'number' || !Number.isFinite(ms)) throw new TypeError('Expected a time in milliseconds.');
	return new Date(ms).toISOString();
}

const pad = value => String(value).padStart(2, '0');

/** `24:13`, or `1:04:13` from one hour up. Never negative. */
export function formatClock(ms) {
	const total = Math.max(0, Math.floor(ms / SECOND));
	const hours = Math.floor(total / 3600), minutes = Math.floor((total % 3600) / 60), seconds = total % 60;
	return hours ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

/** `48 min`, `1 h`, `1 h 05 min`. Whole minutes, rounded down. */
export function formatDuration(ms) {
	const total = Math.max(0, Math.floor(ms / MINUTE));
	const hours = Math.floor(total / 60), minutes = total % 60;
	if (!hours) return `${minutes} min`;
	return minutes ? `${hours} h ${pad(minutes)} min` : `${hours} h`;
}

/** Like `formatClock`, for time that is running out: rounded up to the second. */
export function formatCountdown(ms) {
	return formatClock(Math.ceil(Math.max(0, ms) / SECOND) * SECOND);
}
