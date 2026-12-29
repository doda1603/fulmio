import { plural, t } from '@lingui/core/macro';
import { useActionState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { failureOf } from '$lib/react/errors';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { joinShoppingList, shoppingInvitation } from '$lib/shoppingListService';
import { toast } from '$lib/ui/toast';
import { AuthGuard } from '../components/AuthGuard';
import { AuthNavbar } from '../components/AuthNavbar';
import { Footer } from '../components/Footer';
import { Icon } from '../components/ui/Icon';
import { PageLink } from '../components/ui/PageLink';

export function Component() {
	const { code = '' } = useParams();
	return (
		<>
			<title>{t`Fulmio - Einkaufsliste beitreten`}</title>
			<AuthGuard>
				<AuthNavbar />
				<div className="min-h-screen bg-gradient-to-br from-blue-50 via-indigo-50 to-purple-100 dark:from-gray-900 dark:via-gray-900 dark:to-slate-900 transition-colors duration-200">
					<div className="container mx-auto px-4 py-10">
						<div className="max-w-md mx-auto rounded-3xl border border-white/40 dark:border-gray-800 bg-white/80 dark:bg-gray-900/80 shadow-2xl backdrop-blur p-8 text-center">
							<Join key={code} code={code} />
						</div>
					</div>
				</div>
				<Footer />
			</AuthGuard>
		</>
	);
}

const button = 'inline-flex min-h-12 items-center justify-center rounded-xl px-6 font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-500';
const mainButton = `${button} bg-blue-600 text-white shadow-lg hover:bg-blue-700 disabled:opacity-60`;
const quietButton = `${button} text-gray-600 hover:bg-gray-100 dark:text-gray-300 dark:hover:bg-gray-800`;
const heading = 'm-0 text-2xl font-semibold text-gray-900 dark:text-gray-100';
const note = 'm-0 text-gray-600 dark:text-gray-400';

/** Asks first. A link anybody can send must not be enough to join: the others then see one's name. */
function Join({ code }: { code: string }) {
	const navigate = useNavigate();
	const { data, error } = useLoaded(code, () => shoppingInvitation(code), t`Der Link ließ sich nicht prüfen`);
	const [problem, join, joining] = useActionState(
		() =>
			failureOf(async () => {
				const list = await joinShoppingList(code);
				toast.success(t`Du bist der Liste „${list.name}“ beigetreten`);
				await navigate(`/shopping-list?list=${list.id}`, { replace: true });
			}, t`Fehler beim Beitreten`),
		null
	);

	if (error) {
		return (
			<div className="flex flex-col items-center gap-4">
				<span className="rounded-full bg-red-100 p-4 text-red-600 dark:bg-red-500/20 dark:text-red-400">
					<Icon name="x" className="h-8 w-8" />
				</span>
				<h1 className={heading}>{t`Das hat nicht geklappt`}</h1>
				<p className={note}>{error}</p>
				<PageLink href="/shopping-list" className={`${mainButton} mt-2`}>
					{t`Zur Einkaufsliste`}
				</PageLink>
			</div>
		);
	}
	if (!data) {
		return (
			<div className="flex flex-col items-center gap-4" role="status">
				<div className="h-12 w-12 animate-spin rounded-full border-4 border-blue-200 border-t-blue-500" />
				<p className={note}>{t`Einladung wird geprüft…`}</p>
			</div>
		);
	}
	const others = data.member_count - 1;
	return (
		<form className="flex flex-col items-center gap-4" onSubmit={submitTo(join)}>
			<span className="rounded-full bg-blue-100 p-4 text-blue-600 dark:bg-blue-500/20 dark:text-blue-300">
				<Icon name="shopping-cart-simple" className="h-8 w-8" duotone />
			</span>
			<div>
				<p className={note}>{data.list_id ? t`Du bist schon dabei` : t`${data.owner_name || t`Jemand`} lädt dich ein`}</p>
				<h1 className={`${heading} mt-1 break-words`}>{data.name}</h1>
			</div>
			{data.list_id ? (
				<PageLink href={`/shopping-list?list=${data.list_id}`} className={`${mainButton} mt-2`}>
					{t`Liste öffnen`}
				</PageLink>
			) : (
				<>
					<p className={note}>
						{t`${plural(others, { 0: 'Bisher ist sonst niemand auf der Liste.', one: 'Außerdem ist eine weitere Person dabei.', other: 'Außerdem sind # weitere Personen dabei.' })} Wenn du beitrittst, sehen die anderen deinen Benutzernamen, und ihr könnt die Liste gemeinsam ändern.`}
					</p>
					{problem && (
						<p className="m-0 font-medium text-red-600 dark:text-red-400" role="alert">
							{problem}
						</p>
					)}
					<div className="mt-2 flex flex-col gap-2 self-stretch sm:flex-row-reverse sm:justify-center">
						<button type="submit" className={mainButton} disabled={joining}>
							{joining ? t`Einen Moment…` : t`Beitreten`}
						</button>
						<PageLink href="/shopping-list" className={quietButton}>
							{t`Nicht beitreten`}
						</PageLink>
					</div>
				</>
			)}
		</form>
	);
}
