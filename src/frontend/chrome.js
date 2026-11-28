/** The Study Timer button in the sidebar and in the lesson top bar. */
import { DEFAULT_LABEL } from '../core/view.js';
import { TIMER_ICON } from './icon.js';

export const ACTION_ID = 'open-panel';

export function createChrome({ ctx, client, onOpen }) {
	let label = null, unregister = null, disposed = false;

	/** The plain name stands in until the state is known and whenever it cannot be read. */
	const wanted = () => (client.status === 'ready' && client.view ? client.view.label : DEFAULT_LABEL);

	/** The host has no call to rename a placed action. Registering the action again
	 * under the same id does it: placements find their action by id, so the buttons
	 * stay where they are and only their text changes. */
	function register(name) {
		unregister?.();
		unregister = ctx.registerAction({ id: ACTION_ID, name, icon: TIMER_ICON, run: () => onOpen() });
		label = name;
	}

	function update() {
		if (disposed) return;
		const next = wanted();
		if (next !== label) register(next);
	}

	register(wanted());
	const placements = [
		ctx.placeAction({ id: 'sidebar', actionId: ACTION_ID, location: 'sidebar' }),
		ctx.placeAction({ id: 'session-top-bar', actionId: ACTION_ID, location: 'top-bar', sessions: ['teaching', 'practice'] }),
	];
	const unsubscribe = client.subscribe(update);

	return {
		get label() { return label; },
		dispose() {
			if (disposed) return;
			disposed = true;
			unsubscribe();
			for (const remove of placements) remove();
			unregister?.();
		},
	};
}
