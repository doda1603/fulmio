import { useState } from 'react';
import { activeInvites, expiryLabel } from '$lib/adminInsights';
import { adminService, type AdminInvite, type AdminInviteStatus } from '$lib/adminService';
import { SELECTABLE_MODULES } from '$lib/moduleCatalog';
import { failureOf } from '$lib/react/errors';
import { ConfirmSheet } from './ConfirmSheet';
import { InviteSheet } from './InviteSheet';
import { NewButton, PageHeader, Segmented, Skeleton, StatTile, StatusPill } from './parts';
import { showError, showToast } from './toast';
import { btnDanger, card, muted, type Tone } from './ui';
import { useList } from './useList';

type Filter = 'active' | 'all';

const FILTERS: { value: Filter; label: string }[] = [
	{ value: 'active', label: 'Aktiv' },
	{ value: 'all', label: 'Alle' }
];

const STATUS: Partial<Record<AdminInviteStatus, { label: string; tone: Tone }>> = {
	active: { label: 'Aktiv', tone: 'good' },
	expired: { label: 'Abgelaufen', tone: 'neutral' },
	used_up: { label: 'Aufgebraucht', tone: 'info' },
	revoked: { label: 'Widerrufen', tone: 'critical' }
};

export function AdminInvites() {
	const { data: invites, loading, reload } = useList<AdminInvite[]>(adminService.listInvites, [], 'Einladungen konnten nicht geladen werden');
	const [filter, setFilter] = useState<Filter>('active');
	const [creating, setCreating] = useState(false);
	const [toRevoke, setToRevoke] = useState<AdminInvite | null>(null);

	const active = activeInvites(invites);
	const visible = filter === 'active' ? active : invites;
	const registrations = invites.reduce((sum, i) => sum + i.use_count, 0);
	const freeSlots = active.reduce((sum, i) => sum + Math.max(0, i.max_uses - i.use_count), 0);

	async function confirmRevoke(): Promise<void> {
		if (!toRevoke) return;
		const problem = await failureOf(() => adminService.revokeInvite(toRevoke.id), 'Widerrufen fehlgeschlagen');
		if (problem) {
			showError(problem);
			return;
		}
		showToast('Einladung widerrufen');
		setToRevoke(null);
		await reload();
	}

	return (
		<>
			<div className="space-y-4 sm:space-y-5">
				<PageHeader title="Einladungen" subtitle="Links für neue Benutzer mit festen Modulen">
					<NewButton onClick={() => setCreating(true)} />
				</PageHeader>

				<div className="grid grid-cols-3 gap-3 lg:gap-4">
					<StatTile label="Aktiv" value={active.length} loading={loading} />
					<StatTile label="Freie Plätze" value={freeSlots} loading={loading} />
					<StatTile label="Registriert" value={registrations} loading={loading} />
				</div>

				<Segmented label="Filter" options={FILTERS} value={filter} onChange={setFilter} />

				{loading ? (
					<Skeleton count={2} className="grid gap-3 lg:grid-cols-2" bar="h-32 rounded-2xl" />
				) : visible.length === 0 ? (
					<p className={`${card} ${muted} m-0 p-6 text-center`}>{invites.length === 0 ? 'Noch keine Einladungen erstellt.' : 'Keine aktiven Einladungen.'}</p>
				) : (
					<ul className="m-0 grid list-none gap-3 p-0 lg:grid-cols-2 lg:gap-4">
						{visible.map((invite) => (
							<InviteCard key={invite.id} invite={invite} onRevoke={() => setToRevoke(invite)} />
						))}
					</ul>
				)}
			</div>

			<InviteSheet open={creating} onClose={() => setCreating(false)} onCreated={reload} />

			<ConfirmSheet
				open={toRevoke !== null}
				title="Einladung widerrufen?"
				message={`${toRevoke?.label ? `„${toRevoke.label}“` : 'Diese Einladung'} wird ungültig. Wer schon registriert ist, bleibt registriert.`}
				confirmLabel="Widerrufen"
				onConfirm={confirmRevoke}
				onClose={() => setToRevoke(null)}
			/>
		</>
	);
}

function InviteCard({ invite, onRevoke }: { invite: AdminInvite; onRevoke: () => void }) {
	const status = STATUS[invite.status];
	const modules = SELECTABLE_MODULES.filter((m) => invite.module_permissions?.[m.key]);
	const used = Math.min(1, invite.use_count / Math.max(1, invite.max_uses));
	return (
		<li className={`${card} flex flex-col gap-2.5 p-4`}>
			<div className="flex items-start justify-between gap-3">
				<h2 className="m-0 min-w-0 truncate text-sm font-semibold text-gray-900 dark:text-gray-100">{invite.label || 'Ohne Bezeichnung'}</h2>
				<StatusPill tone={status?.tone ?? 'neutral'} label={status?.label ?? invite.status} />
			</div>

			<p className="m-0 flex flex-wrap gap-1 text-base leading-none" aria-label={`Module: ${modules.map((m) => m.name).join(', ')}`}>
				{modules.map((module) => (
					<span key={module.key} title={module.name} aria-hidden="true">
						{module.icon}
					</span>
				))}
			</p>

			<div>
				<div className={`${muted} flex justify-between gap-3`}>
					<span className="tabular-nums">
						{invite.use_count} von {invite.max_uses} genutzt
					</span>
					<span className="truncate">{expiryLabel(invite.expires_at)}</span>
				</div>
				<div className="mt-1 h-1.5 overflow-hidden rounded-full bg-indigo-100 dark:bg-indigo-500/15" aria-hidden="true">
					<div className="h-full rounded-full bg-indigo-500" style={{ width: `${used * 100}%` }} />
				</div>
			</div>

			{invite.used_by.length > 0 && (
				<p className={`${muted} m-0`}>
					Registriert: <span className="font-medium text-gray-900 dark:text-gray-100">{invite.used_by.map((u) => u.username || '(gelöscht)').join(', ')}</span>
				</p>
			)}

			{invite.status === 'active' && (
				<div className="-mb-1.5 -mr-2 mt-auto flex justify-end">
					<button type="button" className={`${btnDanger} !py-1.5`} onClick={onRevoke}>
						Widerrufen
					</button>
				</div>
			)}
		</li>
	);
}
