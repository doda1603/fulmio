import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { currentUser } from '$lib/authService';
import { RETURN_PATH } from '$lib/crew/serverAi';
import { mayUse } from '$lib/moduleAccess';
import { useStore } from '$lib/react/useStore';
import { AuthGuard } from '../components/AuthGuard';
import { CrewPage } from '../components/crew/CrewPage';
import { LockedOut } from '../components/crew/LockedOut';
import { ModuleGuard } from '../components/ModuleGuard';
import { PageLink } from '../components/ui/PageLink';

/** An invitation does not unlock Crew. Without this page it would end on the dashboard without a word. */
function CrewGuard({ invited, children }: { invited: boolean; children: ReactNode }) {
	const user = useStore(currentUser);
	const guarded = <ModuleGuard module="crew">{children}</ModuleGuard>;
	if (!user || mayUse(user, 'crew')) return guarded;
	if (user.module_permissions?.crew === false && !invited) return <LockedOut>{guarded}</LockedOut>;
	if (!invited) return guarded;
	return (
		<main className="grid min-h-screen place-items-center bg-gray-50 p-6 text-center dark:bg-gray-900">
			<div className="max-w-sm">
				<h1 className="text-xl font-semibold text-gray-900 dark:text-white">{t`Dein Konto hat Crew noch nicht`}</h1>
				<p className="mt-2 text-gray-600 dark:text-gray-300">
					{user.module_permissions?.crew
						? t`Du hast das Modul ausgeschaltet. Schalte es ein und öffne den Einladungslink danach noch einmal.`
						: t`Der Betreiber der App muss es für dich freischalten. Öffne den Einladungslink danach noch einmal.`}
				</p>
				<PageLink href={user.module_permissions?.crew ? '/modules' : '/'} className="mt-4 inline-block font-semibold text-blue-600 hover:underline dark:text-blue-400">
					{user.module_permissions?.crew ? t`Zur Modulauswahl` : t`Zum Dashboard`}
				</PageLink>
			</div>
		</main>
	);
}

export function Component() {
	const [search] = useSearchParams();
	const { code } = useParams();
	const { pathname } = useLocation();
	const navigate = useNavigate();
	return (
		<>
			<title>Crew | Fulmio</title>
			<AuthGuard>
				<CrewGuard invited={!!code}>
					<CrewPage
						channelId={search.get('c')}
						inviteCode={code ?? null}
						toInvitations={search.has('einladungen')}
						toReports={search.has('meldungen')}
						managing={search.get('verwaltung')}
						aiServer={search.get('ki')}
						aiTab={search.get('bereich')}
						returned={pathname === RETURN_PATH ? { code: search.get('code'), state: search.get('state') } : null}
						onShow={(query) => void navigate(`/crew${query}`, { replace: true })}
					/>
				</CrewGuard>
			</AuthGuard>
		</>
	);
}
