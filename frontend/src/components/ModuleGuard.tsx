import { t } from '@lingui/core/macro';
import { useEffect, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { currentUser, type ModulePermissions } from '$lib/authService';
import { mayUse } from '$lib/moduleAccess';
import { useStore } from '$lib/react/useStore';
import { PageLink } from './ui/PageLink';

interface Props {
	module: keyof ModulePermissions;
	children: ReactNode;
}

/** Sends whoever may not use the module back to the start page. Without a user AuthGuard is in charge. */
export function ModuleGuard({ module, children }: Props) {
	const user = useStore(currentUser);
	const navigate = useNavigate();
	const allowed = !user || mayUse(user, module);

	useEffect(() => {
		if (!allowed) navigate('/');
	}, [allowed, navigate]);

	if (allowed) return children;
	return (
		<div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900">
			<div className="text-center p-8">
				<div className="text-6xl mb-4">🚫</div>
				<h1 className="text-xl font-semibold text-gray-900 dark:text-white mb-2">{t`Zugriff verweigert`}</h1>
				<p className="text-gray-600 dark:text-gray-400 mb-4">{t`Du hast keine Berechtigung für dieses Modul.`}</p>
				<PageLink href="/" className="text-blue-600 dark:text-blue-400 hover:underline">
					{t`Zurück zum Dashboard`}
				</PageLink>
			</div>
		</div>
	);
}
