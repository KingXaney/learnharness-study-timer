/** The chime: two short notes, made in the page. No audio file is shipped.
 *
 * It plays only when this page sees the change happen. A page that opens while a
 * break is already due stays quiet.
 */

const E5 = 659.25, A5 = 880;
/** Falling when a break comes due, rising when the break is over. */
const NOTES = { due: [A5, E5], over: [E5, A5] };
const NOTE_GAP = 0.22, NOTE_LENGTH = 0.42, PEAK = 0.18, SILENT = 0.0001;

export function createSound({ win, client }) {
	let context = null, previous = null, disposed = false;

	function chime(kind) {
		try {
			const AudioContext = win.AudioContext ?? win.webkitAudioContext;
			if (!AudioContext) return;
			context ??= new AudioContext();
			Promise.resolve(context.resume?.()).catch(() => {});
			const first = context.currentTime + 0.03;
			NOTES[kind].forEach((frequency, index) => {
				const start = first + index * NOTE_GAP;
				const oscillator = context.createOscillator(), gain = context.createGain();
				oscillator.type = 'sine';
				oscillator.frequency.value = frequency;
				gain.gain.setValueAtTime(SILENT, start);
				gain.gain.exponentialRampToValueAtTime(PEAK, start + 0.02);
				gain.gain.exponentialRampToValueAtTime(SILENT, start + NOTE_LENGTH);
				oscillator.connect(gain);
				gain.connect(context.destination);
				oscillator.start(start);
				oscillator.stop(start + NOTE_LENGTH + 0.03);
			});
		} catch { /* The chime is a nicety. The timer must never fail over it. */ }
	}

	function update() {
		if (disposed) return;
		// An unknown state (not loaded, or an error) makes the next known one count as "page opened".
		const phase = client.status === 'ready' ? client.view?.phase ?? null : null;
		if (previous !== null && phase !== previous && client.snapshot.settings.soundEnabled) {
			if (phase === 'breakDue') chime('due');
			else if (phase === 'breakOver' && previous === 'onBreak') chime('over');
		}
		previous = phase;
	}

	const unsubscribe = client.subscribe(update);
	return {
		dispose() {
			disposed = true;
			unsubscribe();
			Promise.resolve(context?.close?.()).catch(() => {});
			context = null;
		},
	};
}
