import { t } from '@lingui/core/macro';
import { useActionState } from 'react';
import type { CrewView } from '$lib/crew/session';
import { momentLabel } from '$lib/crew/time';
import type { CrewRequest, SentRequest } from '$lib/crew/types';
import { SheetBody, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { useCrew } from './context';
import { Face } from './Face';
import { attempt, press, Problem } from './parts';

/** Strangers who want to write. What they say comes from outside, so it stays plain text. */
export function RequestCard({ request }: { request: CrewRequest }) {
	const { id, from_id, from_name, body, created_at } = request;
	const { session, show, open } = useCrew();
	const [problem, answer, busy] = useActionState(
		(_: string | null, accept: boolean) =>
			attempt(async () => {
				const { id: channel } = await session.run((api) => api.answerRequest(id, accept));
				if (channel) show(channel);
			}),
		null
	);
	return (
		<section className="cw-invitation" aria-label={t`Anfrage von ${from_name}`}>
			<div className="flex items-center gap-2.5">
				<Face id={from_id} name={from_name} size={32} />
				<p className="min-w-0 flex-1">
					<span className="block truncate font-semibold">{from_name}</span>
					<span className="cw-label block font-normal">{t`möchte dir schreiben · ${momentLabel(created_at)}`}</span>
				</p>
			</div>
			<p className="mt-2.5 max-h-40 overflow-y-auto whitespace-pre-wrap text-[0.9375rem] [overflow-wrap:anywhere]">{body}</p>
			<div className="mt-3 flex gap-2">
				<button type="button" className="cw-btn flex-1 !px-2" data-kind="main" disabled={busy} onClick={() => press(() => answer(true))}>
					{t`Annehmen`}
				</button>
				<button type="button" className="cw-btn flex-1 !px-2" data-kind="plain" disabled={busy} onClick={() => press(() => answer(false))}>
					{t`Ablehnen`}
				</button>
			</div>
			<div className="mt-1 flex justify-center gap-6">
				<button type="button" className="cw-label min-h-11 underline underline-offset-2" onClick={() => open({ kind: 'block', user: { id: from_id, name: from_name } })}>
					{t`Blockieren`}
				</button>
				<button type="button" className="cw-label min-h-11 underline underline-offset-2" onClick={() => open({ kind: 'report', subject: { kind: 'request', request } })}>
					{t({ message: 'Melden', context: 'to the operator' })}
				</button>
			</div>
			<Problem text={problem} />
		</section>
	);
}

/** Looks the same whether the other one has declined or does not exist. */
export function Sent({ requests }: { requests: readonly SentRequest[] }) {
	const { session } = useCrew();
	const [problem, withdraw, busy] = useActionState((_: string | null, id: string) => attempt(() => session.run((api) => api.withdrawRequest(id))), null);
	if (requests.length === 0) return null;
	return (
		<section className="pb-3">
			<h2 className="cw-label px-2.5 pb-1 pt-2">{t`Deine Anfragen`}</h2>
			<ul>
				{requests.map((request) => (
					<li key={request.id} className="flex min-h-11 items-center gap-2 pl-2.5">
						<Icon name="hourglass" className="h-4 w-4" />
						<span className="min-w-0 flex-1">
							<span className="block truncate text-[0.9375rem]">{request.to_name}</span>
							<span className="cw-label block font-normal">{t`wartet auf Antwort`}</span>
						</span>
						<button type="button" className="cw-icon" aria-label={t`Anfrage an ${request.to_name} zurücknehmen`} data-tip={t`Zurücknehmen`} disabled={busy} onClick={() => press(() => withdraw(request.id))}>
							<Icon name="x" className="h-4 w-4" />
						</button>
					</li>
				))}
			</ul>
			<Problem text={problem} />
		</section>
	);
}

export function BlockedPeople({ view }: { view: CrewView }) {
	const { session } = useCrew();
	const [problem, unblock, busy] = useActionState((_: string | null, user: string) => attempt(() => session.run((api) => api.unblock(user))), null);
	return (
		<>
			<SheetHeader title={t`Blockierte Personen`} description={t`Sie können dir nicht schreiben und dich nicht anrufen oder einladen. In gemeinsamen Kanälen sind ihre Nachrichten zugeklappt.`} />
			<SheetBody>
				<Problem text={problem} />
				{view.blocked.length === 0 && <p className="cw-note">{t`Du hast niemanden blockiert.`}</p>}
				<ul>
					{view.blocked.map((person) => (
						<li key={person.user_id} className="flex min-h-12 items-center gap-2.5">
							<Face id={person.user_id} name={person.username} size={32} />
							<span className="min-w-0 flex-1 truncate">{person.username}</span>
							<button type="button" className="cw-btn" data-kind="plain" disabled={busy} onClick={() => press(() => unblock(person.user_id))}>
								{t`Aufheben`}
							</button>
						</li>
					))}
				</ul>
			</SheetBody>
		</>
	);
}
