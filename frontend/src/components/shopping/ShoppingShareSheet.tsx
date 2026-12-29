import { t } from '@lingui/core/macro';
import { locale } from '$lib/i18n/language';
import { useTransition } from 'react';
import { failureOf } from '$lib/react/errors';
import { linkOrigin } from '$lib/native/shell';
import { qrPath } from '$lib/qrPath';
import { generateShareCode, removeListMember, revokeShareCode, type ShoppingList, type ShoppingListMember } from '$lib/shoppingListService';
import { toast } from '$lib/ui/toast';
import { Icon } from '../ui/Icon';
import { DialogContent, ShoppingDialog } from './ShoppingDialog';
import { btnGlass, btnPrimary, input, kicker, label } from './ui';

interface Props {
	open: boolean;
	list: ShoppingList;
	/** Changes the list as it is by then, others may have changed it meanwhile. */
	onPatch: (id: string, patch: (list: ShoppingList) => Partial<ShoppingList>) => void;
	onClose: () => void;
}

const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

/** Runs an action and says how it went. */
async function report(action: () => Promise<void>, done: string, failed: string) {
	const failure = await failureOf(action, failed);
	if (failure) toast.error(failure);
	else toast.success(done);
}

export function ShoppingShareSheet({ open, list, onPatch, onClose }: Props) {
	const [generating, startTransition] = useTransition();
	const { id, name, share_code: code } = list;
	const members = (list.members ?? []).filter((member) => !member.is_owner);

	const generate = () =>
		startTransition(() =>
			report(
				async () => {
					const created = await generateShareCode(id);
					onPatch(id, () => ({ share_code: created.share_code }));
				},
				t`Einladungslink erstellt`,
				t`Fehler beim Erstellen`
			)
		);

	const revoke = () =>
		report(
			async () => {
				await revokeShareCode(id);
				onPatch(id, () => ({ share_code: null }));
			},
			t`Einladungslink deaktiviert`,
			t`Fehler beim Deaktivieren`
		);

	const remove = (member: ShoppingListMember) =>
		report(
			async () => {
				await removeListMember(id, member.user_id);
				// The server revokes the link as well: whoever was removed knows it
				onPatch(id, (now) => ({ share_code: null, members: now.members.filter((entry) => entry.user_id !== member.user_id) }));
			},
			code ? t`${member.username} wurde entfernt, der alte Einladungslink gilt nicht mehr` : t`${member.username} wurde entfernt`,
			t`Fehler beim Entfernen`
		);

	return (
		<ShoppingDialog open={open} size="lg" onClose={onClose}>
			<DialogContent title={t`Liste teilen`} description={t`Wer den Link hat und angemeldet ist, kann der Liste beitreten.`}>
				<div className="flex flex-col gap-4 pt-1">
					{code ? (
						<ShareLink listName={name} url={`${linkOrigin()}/shopping-list/join/${code}`} onRevoke={revoke} />
					) : (
						<div className="sl-well rounded-2xl p-4 text-center">
							<span className="sl-btn mx-auto flex h-12 w-12 items-center justify-center rounded-full text-(--sl-ink-2)">
								<Icon name="link-simple" className="h-6 w-6" />
							</span>
							<p className="m-0 mt-3 text-sm text-(--sl-ink-2)">{t`Noch gibt es keinen Einladungslink für „${name}“.`}</p>
							<button type="button" className={`${btnPrimary} mt-3`} onClick={generate} disabled={generating}>
								{generating && <span className="h-4 w-4 animate-spin rounded-full border-2 border-current/30 border-t-current" />}
								{t`Einladungslink erstellen`}
							</button>
						</div>
					)}

					{members.length > 0 && (
						<section>
							<h3 className={`${kicker} m-0 mb-2 px-1`}>
								{t`Mitglieder`}{' '}<span className="tabular-nums">{members.length}</span>
							</h3>
							<ul className="sl-rows sl-well m-0 list-none overflow-hidden rounded-2xl p-0">
								{members.map((member) => (
									<li key={member.user_id} className="sl-row flex min-h-14 items-center gap-3 py-1.5 pl-4 pr-2">
										<div className="min-w-0 flex-1">
											<p className="m-0 truncate text-[15px] font-medium text-(--sl-ink)">{member.username}</p>
											<p className="m-0 text-xs text-(--sl-ink-3)">{t`Dabei seit ${new Date(member.joined_at).toLocaleDateString(locale)}`}</p>
										</div>
										<button
											type="button"
											className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-(--sl-down) focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
											onClick={() => remove(member)}
										>
											<Icon name="user-minus" className="h-4 w-4" />
											{t`Entfernen`}
										</button>
									</li>
								))}
							</ul>
						</section>
					)}
				</div>
			</DialogContent>
		</ShoppingDialog>
	);
}

/** Always dark on white, a scanner cannot read it the other way round. */
function QrCode({ text }: { text: string }) {
	const { path, size } = qrPath(text);
	return (
		<svg viewBox={`0 0 ${size} ${size}`} role="img" aria-label={t`QR-Code für den Einladungslink`} className="mx-auto block h-44 w-44 rounded-2xl bg-white" shapeRendering="crispEdges">
			<path d={path} fill="#0c1033" />
		</svg>
	);
}

function ShareLink({ listName, url, onRevoke }: { listName: string; url: string; onRevoke: () => void }) {
	const copy = () => report(() => navigator.clipboard.writeText(url), t`Link kopiert`, t`Kopieren nicht möglich`);

	function send() {
		// Rejects when the user closes the share menu, nothing to say about that
		navigator.share({ title: t`Einkaufsliste „${listName}“`, text: t`Tritt meiner Einkaufsliste „${listName}“ bei:`, url }).catch(() => {});
	}

	return (
		<div className="sl-well rounded-2xl p-4">
			<QrCode text={url} />
			<label htmlFor="share-url-input" className={`${label} mt-4`}>
				{t`Einladungslink`}
			</label>
			<div className="flex gap-2">
				<input id="share-url-input" type="text" readOnly value={url} className={`${input} min-w-0 flex-1`} onFocus={(event) => event.currentTarget.select()} />
				<button type="button" className={`${btnGlass} shrink-0`} onClick={copy}>
					<Icon name="copy" className="h-4 w-4" />
					{t`Kopieren`}
				</button>
			</div>
			{canNativeShare && (
				<button type="button" className={`${btnPrimary} mt-3 w-full`} onClick={send}>
					<Icon name="export" className="h-4 w-4" />
					{t`Link senden`}
				</button>
			)}
			<button
				type="button"
				className="mx-auto mt-2 flex h-10 items-center rounded-full px-3 text-sm font-medium text-(--sl-down) focus-visible:outline-2 focus-visible:outline-(--sl-focus)"
				onClick={onRevoke}
			>
				{t`Link deaktivieren`}
			</button>
		</div>
	);
}
