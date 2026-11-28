/** Frontend entry. Wires the page-side parts together when the plugin is enabled
 * in a window, and releases every one of them when it is disabled. */
import { createChrome } from './chrome.js';
import { createClient } from './client.js';
import { HISTORY_VIEW, createDialogs } from './dialogs.js';
import { replaceChildren } from './dom.js';
import { mountPage } from './page.js';
import { registerSettings } from './settings-rows.js';
import { createSound } from './sound.js';
import { createTracker } from './tracker.js';

const TICK_MS = 1000;

export function activate(ctx, { win = window, doc = document, now = Date.now } = {}) {
	const client = createClient({ ctx, now });
	// The dialogs subscribe first: on a change, a dialog that no longer applies is
	// closed before its content would be drawn again.
	const dialogs = createDialogs({ ctx, client, doc });
	const chrome = createChrome({ ctx, client, onOpen: () => dialogs.openPanel() });
	const sound = createSound({ win, client });
	const tracker = createTracker({ win, doc, client, now });
	const settings = registerSettings({ ctx, client });

	const removeView = ctx.registerView({
		id: HISTORY_VIEW,
		name: 'Study Timer',
		mount(container, signal) {
			mountPage({ ctx, client, doc, container, signal });
			return () => replaceChildren(container);
		},
	});
	const stopNotifications = ctx.onNotification(event => client.handleNotification(event));
	// After a reconnect, missed notices are not replayed: read the state again.
	const stopResync = ctx.onResync(() => { client.refresh().catch(() => {}); });

	const timer = setInterval(() => {
		client.tick();
		tracker.tick();
	}, TICK_MS);

	// A failure is shown by the panel and the page, with a way to retry.
	client.refresh().catch(() => {});

	return () => {
		clearInterval(timer);
		stopNotifications();
		stopResync();
		removeView();
		settings.dispose();
		tracker.dispose();
		sound.dispose();
		chrome.dispose();
		dialogs.dispose();
		client.dispose();
	};
}
