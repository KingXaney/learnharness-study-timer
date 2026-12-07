/** A stand-in for the LearnHarness plugin host, for tests of the page code.
 *
 * It implements only documented members of the frontend context, the way the
 * documentation describes them, and puts the plugin's real backend behind the
 * call bridge with a clock the test controls. No host code is imported.
 */
process.env.TZ = 'America/New_York'; // page tests show local days; keep them the same everywhere

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseHTML } from 'linkedom';
import { activate as activateBackend } from '../../src/backend/index.js';
import { MINUTE, SECOND, toIso } from '../../src/core/time.js';

export const T0 = Date.UTC(2026, 10, 27, 14, 0, 0); // 9 am in New York
export const at = (minutes, seconds = 0) => T0 + minutes * MINUTE + seconds * SECOND;

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

export function createFixture(t, { start = T0 } = {}) {
	const { document, window } = parseHTML('<!doctype html><html><head></head><body></body></html>');
	const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'study-timer-page-'));
	t.after(() => fs.rmSync(parent, { recursive: true, force: true }));

	const fixture = {
		document, window,
		clock: start,
		now: () => fixture.clock,
		dataDirectory: path.join(parent, 'data'),
		/** Every bridge call the page made, in order. */
		calls: [],
		/** Set to a function returning an Error to make matching bridge calls fail. */
		fail: null,
		/** Set to a promise to hold bridge calls until it resolves, or to a function
		 * `(operation, input)` that returns such a promise for the calls to hold. */
		gate: null,
		/** The address of this window, as `ctx.app.pathname()` gives it. A function is
		 * called on every read, so it can fail. */
		pathname: '/',
		/** The app's session list, as the backend reads it. A function is called on
		 * every read, so it can fail. */
		sessions: [],
		/** How often the backend read the session list, and how often a session itself. */
		listReads: 0, transcriptReads: 0,
		actions: new Map(), placements: new Map(), views: new Map(),
		/** `register` / `unregister` events for actions, in order. */
		actionLog: [],
		dialogs: [], navigations: [], uiErrors: [],
		settings: null,
	};

	// ---- window focus, as the tracker reads it ---------------------------------------------
	fixture.focused = true;
	fixture.visibility = 'visible';
	document.hasFocus = () => fixture.focused;
	Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => fixture.visibility });
	/** The page's window: input and focus events are dispatched on it. */
	fixture.win = new EventTarget();
	fixture.input = (type = 'keydown') => fixture.win.dispatchEvent(new Event(type));

	// ---- the real backend behind the bridge -------------------------------------------
	const handlers = new Map(), backendCleanups = [], notificationListeners = new Set(), backendAppListeners = new Set();
	// The plugin stores session ids and reads titles, and never opens a session: every page test checks that.
	t.after(() => assert.equal(fixture.transcriptReads, 0, 'the plugin never reads a session'));
	activateBackend({
		manifest: { id: 'study-timer' }, directory: path.join(parent, 'dist'), dataDirectory: fixture.dataDirectory,
		signal: new AbortController().signal,
		cleanup(dispose) { backendCleanups.push(dispose); },
		handle(name, handler) { handlers.set(name, handler); return () => handlers.delete(name); },
		events: {
			on(listener) { backendAppListeners.add(listener); return () => backendAppListeners.delete(listener); },
			emit(topic, data) {
				const event = { pluginId: 'study-timer', topic, data: clone(data) };
				queueMicrotask(() => { for (const listener of [...notificationListeners]) listener(event); });
			},
		},
		learning: {
			listSessions() {
				fixture.listReads++;
				return clone(typeof fixture.sessions === 'function' ? fixture.sessions() : fixture.sessions);
			},
			getSession() {
				fixture.transcriptReads++;
				throw new Error('The plugin must not read a session.');
			},
		},
	}, { now: fixture.now });
	/** Call a backend operation directly, as another window would. */
	fixture.backend = (operation, input) => clone(handlers.get(operation)(clone(input)));
	/** What another window adds to a call to say where it is: a session id, or null
	 * for a page that is not a session. Left out, the call is one of the 0.1.0 page. */
	const from = session => (session === undefined ? {} : { session });
	/** Input once a minute from `from` to `to`, reported by another window. */
	fixture.study = (first, last, session) => {
		for (let minute = first; minute <= last; minute++) {
			fixture.clock = at(minute);
			fixture.backend('activity', { last: toIso(at(minute)), client: 'other-window', ...from(session) });
		}
	};
	/** One uninterrupted stretch of `minutes` starting at `start`, recorded by another window and left open. */
	fixture.session = (start, minutes, session) => {
		for (let minute = 0; minute <= minutes; minute++) {
			fixture.clock = start + minute * MINUTE;
			fixture.backend('activity', { last: toIso(fixture.clock), client: 'other-window', ...from(session) });
		}
	};
	/** An event of the app, as the host hands it to the plugin's backend. */
	fixture.appEvent = event => { for (const listener of [...backendAppListeners]) listener(clone(event)); };
	fixture.log = () => fs.readFileSync(path.join(fixture.dataDirectory, 'log.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));

	// ---- the frontend context ---------------------------------------------------------------
	const controller = new AbortController(), cleanups = [];
	const resyncListeners = new Set(), appEventListeners = new Set();
	const subscribe = set => listener => { set.add(listener); return () => set.delete(listener); };

	function widget(props, signal, { render, release }) {
		let current = { ...props }, disposed = false;
		const handle = {
			update(partial) { if (!disposed) { current = { ...current, ...partial }; render(current); } },
			dispose() { if (disposed) return; disposed = true; release(); },
		};
		signal.addEventListener('abort', () => handle.dispose(), { once: true });
		if (signal.aborted) handle.dispose(); else render(current);
		return { handle, props: () => current, isDisposed: () => disposed };
	}
	const requireSignal = options => {
		if (!(options?.signal instanceof AbortSignal)) throw new TypeError('ctx.ui methods need { signal }');
		return AbortSignal.any([controller.signal, options.signal]);
	};

	fixture.ctx = {
		manifest: { apiVersion: 1, id: 'study-timer', name: 'Study Timer', version: '0.1.0', minAppVersion: '0.7.0' },
		signal: controller.signal,
		cleanup(dispose) { cleanups.push(dispose); },
		registerView(view) {
			if (!ID.test(view?.id ?? '') || typeof view.name !== 'string' || !view.name.trim() || typeof view.mount !== 'function') throw new Error('Invalid view');
			if (fixture.views.has(view.id)) throw new Error(`Duplicate plugin registration: ${view.id}`);
			fixture.views.set(view.id, view);
			return () => { if (fixture.views.get(view.id) === view) fixture.views.delete(view.id); };
		},
		registerAction(action) {
			if (!ID.test(action?.id ?? '') || typeof action.name !== 'string' || !action.name.trim() || typeof action.run !== 'function') throw new Error('Invalid action');
			if (action.icon !== undefined && typeof action.icon !== 'string') throw new Error('Plugin action icon must be SVG markup');
			if (fixture.actions.has(action.id)) throw new Error(`Duplicate plugin registration: ${action.id}`);
			fixture.actions.set(action.id, action);
			fixture.actionLog.push({ type: 'register', id: action.id, name: action.name });
			return () => {
				if (fixture.actions.get(action.id) !== action) return;
				fixture.actions.delete(action.id);
				fixture.actionLog.push({ type: 'unregister', id: action.id, name: action.name });
			};
		},
		placeAction(placement) {
			if (!ID.test(placement?.id ?? '')) throw new Error('Plugin placement id must be a route-safe string');
			if (!fixture.actions.has(placement.actionId)) throw new Error('Plugin placement must reference a registered action');
			if (!['top-bar', 'sidebar', 'graph'].includes(placement.location)) throw new Error('Unknown plugin action placement');
			if (placement.location === 'top-bar' && !placement.sessions?.length && !placement.views?.length) throw new Error('Plugin top-bar placement requires explicit session or view targets');
			if (fixture.placements.has(placement.id)) throw new Error(`Duplicate plugin placement: ${placement.id}`);
			const owned = clone(placement);
			fixture.placements.set(owned.id, owned);
			return () => { if (fixture.placements.get(owned.id) === owned) fixture.placements.delete(owned.id); };
		},
		refreshActions() {},
		registerSettings(schema) {
			if (fixture.settings) throw new Error('Only one settings registration is allowed');
			if (!Array.isArray(schema?.rows)) throw new Error('This fixture supports settings rows only');
			const record = { schema, disposed: false };
			fixture.settings = record;
			return {
				update(partial) { if (!record.disposed) record.schema = { ...record.schema, ...partial }; },
				dispose() { record.disposed = true; if (fixture.settings === record) fixture.settings = null; },
			};
		},
		ui: {
			mountButton(container, props, options) {
				const signal = requireSignal(options);
				const button = document.createElement('button');
				button.setAttribute('type', 'button');
				let current = props;
				button.addEventListener('click', () => {
					if (button.hasAttribute('disabled')) return;
					Promise.resolve().then(() => current.onClick()).catch(error => fixture.uiErrors.push(error));
				});
				return widget(props, signal, {
					render(next) {
						if (typeof next.label !== 'string' || !next.label.trim()) throw new Error('Button label must be nonblank');
						current = next;
						button.textContent = next.label;
						button.setAttribute('data-variant', next.variant ?? 'default');
						if (next.disabled) button.setAttribute('disabled', ''); else button.removeAttribute('disabled');
						if (!button.parentNode) container.append(button);
					},
					release() { button.remove(); },
				}).handle;
			},
			openDialog(props, options) {
				const signal = requireSignal(options);
				if (typeof props?.title !== 'string' || !props.title.trim()) throw new Error('Dialog title is required');
				const container = document.createElement('section');
				container.setAttribute('role', 'dialog');
				const scope = new AbortController();
				let cleanup;
				const mounted = widget(props, signal, {
					render(next) { container.setAttribute('aria-label', next.title); },
					release() {
						scope.abort();
						if (typeof cleanup === 'function') cleanup();
						container.remove();
					},
				});
				const record = {
					container,
					get title() { return mounted.props().title; },
					get open() { return !mounted.isDisposed(); },
					/** The learner closes the dialog with the X or Escape. */
					close() {
						if (mounted.isDisposed()) return;
						const { onClose } = mounted.props();
						mounted.handle.dispose();
						Promise.resolve().then(() => onClose?.()).catch(error => fixture.uiErrors.push(error));
					},
				};
				fixture.dialogs.push(record);
				if (!mounted.isDisposed()) {
					document.body.append(container);
					if (typeof props.content === 'function') cleanup = props.content(container, scope.signal);
					else container.append(props.content);
				}
				return mounted.handle;
			},
		},
		async call(operation, input) {
			fixture.calls.push({ operation, input: clone(input) });
			const hold = typeof fixture.gate === 'function' ? fixture.gate(operation, input) : fixture.gate;
			if (hold) await hold;
			const failure = fixture.fail?.(operation, input);
			if (failure) throw failure;
			const handler = handlers.get(operation);
			if (!handler) throw new Error(`Unknown operation: ${operation}`);
			return clone(handler(clone(input)));
		},
		onNotification: subscribe(notificationListeners),
		onResync: subscribe(resyncListeners),
		onAppEvent: subscribe(appEventListeners),
		app: {
			pathname: () => (typeof fixture.pathname === 'function' ? fixture.pathname() : fixture.pathname),
			openSession(id) { fixture.navigations.push({ session: id }); },
			openHome() { fixture.navigations.push({ home: true }); },
			openView(id) { fixture.navigations.push({ view: id }); },
			openSettings() { fixture.navigations.push({ settings: true }); },
		},
	};

	// ---- helpers for tests ------------------------------------------------------------------
	/** Let pending promises and microtasks finish. */
	fixture.settle = async () => { for (let round = 0; round < 5; round++) await new Promise(resolve => setImmediate(resolve)); };
	fixture.resync = () => { for (const listener of [...resyncListeners]) listener(); };
	fixture.operations = () => fixture.calls.map(call => call.operation);
	fixture.openDialogs = () => fixture.dialogs.filter(dialog => dialog.open);
	fixture.dialog = () => fixture.openDialogs().at(-1) ?? null;
	/** The buttons a reader can press: those inside a hidden part are left out, as in `text`. */
	const pressable = root => [...root.querySelectorAll('button')].filter(button => {
		for (let node = button; node && node !== root.parentNode; node = node.parentNode) if (node.hasAttribute?.('hidden')) return false;
		return true;
	});
	fixture.buttons = root => pressable(root).map(button => button.textContent);
	fixture.button = (root, label) => {
		const button = pressable(root).find(candidate => candidate.textContent === label);
		if (!button) throw new Error(`No button "${label}" among: ${fixture.buttons(root).join(' | ') || '(none)'}`);
		return button;
	};
	fixture.click = async (root, label) => { fixture.button(root, label).click(); await fixture.settle(); };
	/** The text a reader would see: pieces joined by spaces, hidden parts left out. */
	fixture.text = root => {
		const pieces = [];
		const walk = node => {
			if (node.nodeType === 3) { const text = node.nodeValue.replace(/\s+/g, ' ').trim(); if (text) pieces.push(text); return; }
			if (node.nodeType !== 1 || node.hasAttribute('hidden')) return;
			for (const child of node.childNodes) walk(child);
		};
		walk(root);
		return pieces.join(' ');
	};
	/** The plugin is disabled in this window. */
	fixture.disable = async () => {
		controller.abort();
		for (const dispose of cleanups.splice(0).reverse()) await dispose();
	};
	fixture.stopBackend = async () => { for (const dispose of backendCleanups.splice(0)) await dispose(); };
	return fixture;
}
