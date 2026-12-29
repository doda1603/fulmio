import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import type { ReactNode } from 'react';
import { crewApi } from '$lib/crew/api';
import { reasonLabel } from '$lib/crew/reports';
import { momentLabel } from '$lib/crew/time';
import { useLoaded } from '$lib/react/useLoaded';
import { PageLink } from '../ui/PageLink';

/** Whoever was locked out of Crew reads why. Everybody else without the module sees what is inside. */
export function LockedOut({ children }: { children: ReactNode }) {
	const { data, error } = useLoaded('lockout', () => crewApi.lockout());
	if (!data && !error) return null;
	if (!data?.locked) return children;
	return (
		<main className="grid min-h-screen place-items-center bg-gray-50 p-6 text-center dark:bg-gray-900">
			<div className="max-w-sm text-gray-600 dark:text-gray-300">
				<h1 className="text-xl font-semibold text-gray-900 dark:text-white">{t`Du kannst Crew nicht mehr nutzen`}</h1>
				<p className="mt-2">{t`Der Betreiber hat dich nach einer Meldung ausgeschlossen. Der Rest der App bleibt dir.`}</p>
				<p className="mt-4 font-semibold text-gray-900 dark:text-white">{[t`Grund: ${reasonLabel(data.reason ?? '')}`, data.at && momentLabel(data.at)].filter(Boolean).join(' · ')}</p>
				{data.quote && <blockquote className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap border-l-2 border-gray-300 pl-3 text-left text-sm [overflow-wrap:anywhere] dark:border-gray-600">{data.quote}</blockquote>}
				<p className="mt-4 text-sm">
					<Trans>
						Hältst du das für falsch? Schreib an <a className="underline underline-offset-2" href="mailto:superapp93@protonmail.com">
							superapp93@protonmail.com
						</a>.
					</Trans>
				</p>
				<PageLink href="/" className="mt-4 inline-block font-semibold text-blue-600 hover:underline dark:text-blue-400">
					{t`Zum Dashboard`}
				</PageLink>
			</div>
		</main>
	);
}
