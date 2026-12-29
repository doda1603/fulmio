import { startTransition, type SubmitEvent } from 'react';

/**
 * Sends a form into an action of `useActionState`, for `onSubmit`. React's own way,
 * `<form action={…}>`, empties the form afterwards as a browser would. That also hits
 * fields React controls: a <select> then shows its first entry while the state still
 * holds the chosen one.
 */
export function submitTo(action: () => void): (event: SubmitEvent) => void {
	return (event) => {
		event.preventDefault();
		startTransition(action);
	};
}
