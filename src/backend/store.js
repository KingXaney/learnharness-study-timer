/** The plugin's files in its data directory.
 *
 *   settings.json  the settings; replaced as a whole
 *   state.json     the working state; replaced as a whole
 *   log.jsonl      the history, one JSON object per line; only ever appended to
 *
 * A file that cannot be read, or that a newer version wrote, is an error and is
 * left exactly as it is. Nothing here is reset silently.
 */
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { normalizeEntries } from '../core/days.js';
import { STATE_VERSION, initialState, readState } from '../core/engine.js';
import { DEFAULT_SETTINGS, SETTINGS_VERSION, readSettings } from '../core/settings.js';
import { toIso } from '../core/time.js';

const PRIVATE = 0o600;

/** Replace a file in one step, so a crash leaves either the old or the new content. */
function atomicWrite(file, content) {
	const temporary = `${file}.${randomUUID()}.tmp`;
	let fd;
	try {
		fd = fs.openSync(temporary, 'wx', PRIVATE);
		fs.writeFileSync(fd, content);
		fs.fsyncSync(fd);
		fs.closeSync(fd);
		fd = undefined;
		fs.renameSync(temporary, file);
	} finally {
		if (fd !== undefined) fs.closeSync(fd);
		try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') throw error; }
	}
}

/** Append whole lines. A torn last line from an earlier crash must not swallow
 * the next entry, so the append starts on a line of its own. */
function appendLines(file, entries) {
	if (!entries.length) return;
	const fd = fs.openSync(file, 'a+', PRIVATE);
	try {
		const { size } = fs.fstatSync(fd);
		let text = entries.map(entry => `${JSON.stringify(entry)}\n`).join('');
		if (size > 0) {
			const last = Buffer.alloc(1);
			fs.readSync(fd, last, 0, 1, size - 1);
			if (last[0] !== 0x0a) text = `\n${text}`;
		}
		fs.writeSync(fd, text);
		fs.fsyncSync(fd);
	} finally {
		fs.closeSync(fd);
	}
}

/** Parse one saved JSON file. Returns undefined when the file does not exist. */
function load(directory, name, supported, parse) {
	const file = path.join(directory, name);
	let text;
	try { text = fs.readFileSync(file, 'utf8'); }
	catch (error) {
		if (error.code === 'ENOENT') return undefined;
		throw new Error(`Could not read ${name}: ${error.message}`);
	}
	let saved;
	try { saved = JSON.parse(text); }
	catch { throw new Error(`Could not read ${name}: it is not valid JSON.`); }
	const version = saved?.version;
	if (!Number.isInteger(version) || version < 1) throw new Error(`Could not read ${name}: it has no valid version.`);
	if (version > supported) {
		throw new Error(`${name} was written by a newer version of Study Timer. Update the plugin to use this data.`);
	}
	try { return parse(saved); }
	catch (error) { throw new Error(`Could not read ${name}: ${error.message}`); }
}

export function openStore(directory, { now = Date.now } = {}) {
	fs.mkdirSync(directory, { recursive: true });
	const files = {
		settings: path.join(directory, 'settings.json'),
		state: path.join(directory, 'state.json'),
		log: path.join(directory, 'log.jsonl'),
	};

	// Read and check everything before the first write.
	const savedSettings = load(directory, 'settings.json', SETTINGS_VERSION, readSettings);
	const savedState = load(directory, 'state.json', STATE_VERSION, readState);
	let settings = savedSettings ?? { ...DEFAULT_SETTINGS };
	let state = savedState ?? initialState();

	const store = {
		get settings() { return settings; },
		get state() { return state; },
		saveSettings(next) {
			atomicWrite(files.settings, `${JSON.stringify({ version: SETTINGS_VERSION, ...next }, null, '\t')}\n`);
			settings = next;
		},
		saveState(next) {
			atomicWrite(files.state, `${JSON.stringify(next)}\n`);
			state = next;
		},
		append(entries) { appendLines(files.log, entries); },
		/** The usable history, in time order. Unreadable lines are skipped, not removed. */
		readLog() {
			let text;
			try { text = fs.readFileSync(files.log, 'utf8'); }
			catch (error) {
				if (error.code === 'ENOENT') return [];
				throw new Error(`Could not read log.jsonl: ${error.message}`);
			}
			const entries = [];
			for (const line of text.split('\n')) {
				if (!line.trim()) continue;
				try { entries.push(JSON.parse(line)); } catch { /* a torn or foreign line */ }
			}
			return normalizeEntries(entries);
		},
	};

	if (!savedSettings) {
		// Days are judged against the goal in force at the time, so the default is recorded too.
		store.append([{ t: 'goal', at: toIso(now()), minutes: settings.dailyGoalMinutes }]);
		store.saveSettings(settings);
	}
	if (!savedState) store.saveState(state);
	return store;
}
