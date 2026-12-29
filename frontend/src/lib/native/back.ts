/**
 * The back button and the back gesture of Android. In the browser a CloseWatcher hears them, the web
 * view of an app does not pass them on: there the app asks here what lies on top.
 */
const open: (() => void)[] = [];

/** Going back calls `close` as long as it is on top. Returns how to take it away again. */
export function closeOnBack(close: () => void): () => void {
	open.push(close);
	return () => {
		const at = open.lastIndexOf(close);
		if (at >= 0) open.splice(at, 1);
	};
}

export interface BackDeps {
	/** Whether a dialog is open that has not registered here. Those close with Escape. */
	dialogOpen: () => boolean;
	escape: () => void;
	/** Goes a page back. False if there is none. */
	pageBack: () => boolean;
	/** Puts the app away, as the button does at the start of every app on Android */
	leave: () => void;
}

export function goBack({ dialogOpen, escape, pageBack, leave }: BackDeps): void {
	const top = open.at(-1);
	if (top) top();
	else if (dialogOpen()) escape();
	else if (!pageBack()) leave();
}
