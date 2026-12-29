import { t } from '@lingui/core/macro';
import { NavIcon } from '../navbar/NavIcon';
import { PageLink } from '../ui/PageLink';
import { AdminFinancePlans } from './AdminFinancePlans';
import { AdminInvites } from './AdminInvites';
import { AdminOverview } from './AdminOverview';
import { AdminStatus } from './AdminStatus';
import { AdminUsers } from './AdminUsers';
import { LineIcon } from './parts';
import { useToast } from './toast';

export type AdminPage = 'overview' | 'users' | 'invites' | 'finanzplan' | 'status';

interface Props {
	page: AdminPage;
	userId: string;
	isAdmin: boolean;
}

const NAV: { page: AdminPage; href: string; label: string; icon: string }[] = [
	{ page: 'overview', href: '/admin', label: t`Übersicht`, icon: 'dashboard' },
	{ page: 'users', href: '/admin/users', label: t({ message: 'Benutzer', context: 'several' }), icon: 'users' },
	{ page: 'invites', href: '/admin/invites', label: t`Einladungen`, icon: 'mail' },
	{ page: 'finanzplan', href: '/admin/finanzplan', label: t`Finanzplan`, icon: 'finance_plan' },
	{ page: 'status', href: '/admin/status', label: 'System', icon: 'activity' }
];

export function AdminApp({ page, userId, isAdmin }: Props) {
	if (!isAdmin) return <NoAccess />;
	return (
		<>
			<Tabs page={page} />
			<div className="mx-auto flex w-full max-w-[1680px] lg:gap-8 lg:px-8">
				<Sidebar page={page} />
				<main className="min-h-screen min-w-0 flex-1 px-3 py-4 pb-8 sm:px-5 sm:py-5 lg:px-0 lg:py-6">
					{page === 'overview' && <AdminOverview />}
					{page === 'users' && <AdminUsers ownId={userId} />}
					{page === 'invites' && <AdminInvites />}
					{page === 'finanzplan' && <AdminFinancePlans />}
					{page === 'status' && <AdminStatus />}
				</main>
			</div>
			<Toast />
		</>
	);
}

function NoAccess() {
	return (
		<main className="min-h-screen px-3 py-6">
			<div className="mx-auto max-w-md rounded-2xl border border-red-200 bg-red-50 p-5 text-center dark:border-red-900 dark:bg-red-950/40">
				<p className="m-0 font-semibold text-red-800 dark:text-red-200">{t`Kein Zugriff`}</p>
				<p className="m-0 mt-1 text-sm text-red-700 dark:text-red-300">{t`Dieser Bereich ist Admins vorbehalten.`}</p>
				<PageLink href="/" className="mt-3 inline-block text-sm font-semibold text-red-800 dark:text-red-200">
					{t`Zurück zur App`}
				</PageLink>
			</div>
		</main>
	);
}

/** On small screens the active tab may start outside the scrollable row. */
function reveal(node: HTMLElement | null): void {
	if (!node) return;
	const center = () => node.scrollIntoView({ block: 'nearest', inline: 'center' });
	center();
	// The own font is wider than the one that stands in for it
	void document.fonts.ready.then(center);
}

/** Phones and tablets: tabs under the top bar */
function Tabs({ page }: { page: AdminPage }) {
	return (
		<nav className="sticky top-[calc(3rem+var(--safe-top)+var(--call-bar,0px))] z-30 border-b border-gray-200/70 bg-white/85 backdrop-blur-xl md:top-[calc(3.5rem+var(--safe-top)+var(--call-bar,0px))] lg:hidden dark:border-gray-800 dark:bg-gray-950/85" aria-label={t`Admin-Bereiche`}>
			<ul className="m-0 flex list-none gap-1 overflow-x-auto px-3 py-2 [scrollbar-width:none] sm:px-5 [&::-webkit-scrollbar]:hidden">
				{NAV.map((item) => (
					<li key={item.page} className="shrink-0" ref={item.page === page ? reveal : undefined}>
						<PageLink
							href={item.href}
							aria-current={item.page === page ? 'page' : undefined}
							className={`flex h-9 items-center gap-1.5 rounded-full px-3 text-sm font-medium no-underline transition ${
								item.page === page ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-700 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800'
							}`}
						>
							<NavIcon name={item.icon} className="h-4 w-4" />
							{item.label}
						</PageLink>
					</li>
				))}
			</ul>
		</nav>
	);
}

/** Desktop: sidebar next to the content */
function Sidebar({ page }: { page: AdminPage }) {
	return (
		<aside className="sticky top-[calc(3.5rem+var(--safe-top)+var(--call-bar,0px))] hidden h-[calc(100vh-3.5rem-var(--safe-top)-var(--call-bar,0px))] w-52 shrink-0 flex-col py-6 lg:flex">
			<p className="m-0 mb-2 px-3 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">{t`Admin`}</p>
			<nav className="flex-1" aria-label={t`Admin-Bereiche`}>
				<ul className="m-0 list-none space-y-0.5 p-0">
					{NAV.map((item) => (
						<li key={item.page}>
							<PageLink
								href={item.href}
								aria-current={item.page === page ? 'page' : undefined}
								className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm font-medium no-underline transition ${
									item.page === page ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-700 hover:bg-white hover:shadow-sm dark:text-gray-300 dark:hover:bg-white/5'
								}`}
							>
								<NavIcon name={item.icon} className="h-[1.125rem] w-[1.125rem]" />
								{item.label}
							</PageLink>
						</li>
					))}
				</ul>
			</nav>
			<PageLink
				href="/"
				className="flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium text-gray-600 no-underline transition hover:text-gray-900 dark:text-gray-400 dark:hover:text-gray-200"
			>
				<LineIcon path="M11 17l-5-5m0 0l5-5m-5 5h12" />
				{t`Zurück zur App`}
			</PageLink>
		</aside>
	);
}

function Toast() {
	const toast = useToast();
	return (
		<div className="pointer-events-none fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[70] flex justify-center px-3 md:bottom-6" role="status" aria-live="polite">
			{toast && (
				<p
					key={toast.id}
					className={`m-0 flex max-w-md items-center gap-2 rounded-2xl px-4 py-2.5 text-sm font-medium text-white shadow-xl ${
						toast.failed ? 'bg-red-600' : 'bg-gray-900 dark:bg-gray-100 dark:text-gray-900'
					}`}
				>
					<LineIcon className="h-4 w-4 shrink-0" width={2.5} path={toast.failed ? 'M12 9v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z' : 'M5 13l4 4L19 7'} />
					{toast.text}
				</p>
			)}
		</div>
	);
}
