/**
 * Android takes the microphone from an app that leaves the screen, unless it has said before that a
 * conversation is going on. Then the system shows that, too. iOS goes by the sound itself.
 */
export function tellSystem(talking: boolean): void {
	if (import.meta.env.MODE !== 'app') return;
	void Promise.all([import('@capacitor/core'), import('./bridge')])
		.then(([{ Capacitor }, { fulmio }]) => (Capacitor.getPlatform() === 'android' ? fulmio.setTalking({ on: talking }) : undefined))
		.catch((error) => console.warn('Das System weiß nichts vom Gespräch:', error));
}
