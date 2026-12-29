import { memo, type ReactNode } from 'react';

/**
 * For contents that play their way out (`usePresence`): they stand still from the moment
 * they close. Whoever closes them clears
 * them in the same breath, and they would change or collapse in view.
 *
 * `memo` is not here for speed, that is the compiler's job.
 */
export const StillWhenClosed = memo(
	({ children }: { open: boolean; children: ReactNode }) => children,
	(_, next) => !next.open
);
