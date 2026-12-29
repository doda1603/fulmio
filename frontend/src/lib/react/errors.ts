/**
 * Message of an exception for the page, the fallback if it has none. A TypeError is a request that never got
 * through or a mistake in the code, its English text (“Failed to fetch”) helps nobody.
 */
export function errorText(error: unknown, fallback: string): string {
	return (error instanceof Error && !(error instanceof TypeError) && error.message) || fallback;
}

/**
 * Runs an action and returns what went wrong as a sentence, null if nothing did. The
 * result is what `useActionState` keeps. Components do not write try/catch themselves:
 * the React Compiler leaves a component alone if there is a condition inside one.
 */
export async function failureOf(action: () => Promise<unknown>, fallback: string): Promise<string | null> {
	try {
		await action();
		return null;
	} catch (error) {
		return errorText(error, fallback);
	}
}
