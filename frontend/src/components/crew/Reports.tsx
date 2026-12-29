import { useActionState, useState, type ReactNode } from 'react';
import { crewApi } from '$lib/crew/api';
import { consequence, isUrgent, MAX_NOTE, outcome, REASONS, reasonLabel, reportTitle, type CrewReport, type Reason, type Subject } from '$lib/crew/reports';
import { momentLabel } from '$lib/crew/time';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { useCrew } from './context';
import { nameOf } from './Face';
import { attempt, Problem } from './parts';

const CONTACT = 'superapp93@protonmail.com';

const TITLES = { message: 'Nachricht melden', request: 'Anfrage melden' };

/** Puts something in front of the operator. Says before what they get to see. */
export function ReportSheet({ subject, onClose }: { subject: Subject; onClose: () => void }) {
	const { session, blocked, open } = useCrew();
	const [reason, setReason] = useState<Reason | null>(null);
	const [note, setNote] = useState('');
	const [sent, setSent] = useState(false);
	const [problem, send, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run((api) => api.report(subject, reason!, note));
				setSent(true);
			}),
		null
	);
	const person = whoIs(subject);

	if (sent) {
		return (
			<>
				<SheetHeader title="Danke für deine Meldung" />
				<SheetBody>
					<p className="cw-note">
						Der Betreiber der App sieht sie sich an. Was daraus geworden ist, steht unter „Deine Meldungen“ bei den Direktnachrichten.
					</p>
					{person && !blocked.has(person.id) && (
						<button type="button" className="cw-act mt-2" onClick={() => open({ kind: 'block', user: person })}>
							<Icon name="prohibit" />
							<span className="py-2 text-left">
								<span className="block">{`${person.name} blockieren`}</span>
								<span className="cw-label block font-normal">Dann hörst du bis dahin nichts mehr</span>
							</span>
						</button>
					)}
				</SheetBody>
				<SheetFooter>
					<button type="button" className="cw-btn" data-kind="main" onClick={onClose}>
						Fertig
					</button>
				</SheetFooter>
			</>
		);
	}

	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(send)}>
			<SheetHeader title={subject.kind === 'person' ? `${subject.person.name} melden` : TITLES[subject.kind]} description={excerpt(subject)} />
			<SheetBody>
				<p className="cw-note mb-4">{seenBy(subject)}</p>
				<fieldset className="space-y-2">
					<legend className="cw-label mb-2">Was stimmt nicht?</legend>
					{REASONS.map(({ id, label }) => (
						<label key={id} className="cw-choice !items-center !py-2.5">
							<input type="radio" name="reason" className="!mt-0" checked={reason === id} onChange={() => setReason(id)} />
							<span className="font-semibold">{label}</span>
						</label>
					))}
				</fieldset>
				{isUrgent(reason) && <p className="cw-problem mt-3">Ist jemand in Gefahr, ruf die 112 oder die Polizei. Hier liest nicht rund um die Uhr jemand mit.</p>}
				<label className="cw-label mt-4 block pb-2" htmlFor="report-note">
					{reason === 'other' ? 'Worum geht es?' : 'Was sollte der Betreiber noch wissen? (freiwillig)'}
				</label>
				<textarea id="report-note" className="cw-input" rows={3} maxLength={MAX_NOTE} required={reason === 'other'} value={note} onChange={(event) => setNote(event.target.value)} />
				<div className="mt-3">
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="button" className="cw-btn" data-kind="plain" onClick={onClose}>
					Abbrechen
				</button>
				<button type="submit" className="cw-btn" data-kind="danger" disabled={busy || !reason || (reason === 'other' && note.trim() === '')}>
					Melden
				</button>
			</SheetFooter>
		</form>
	);
}

/** Who could be blocked afterwards. An agent cannot. */
function whoIs(subject: Subject): { id: string; name: string } | null {
	if (subject.kind === 'person') return subject.person;
	if (subject.kind === 'request') return { id: subject.request.from_id, name: subject.request.from_name };
	const { author_id, author_kind, author_name } = subject.message;
	return author_kind === 'user' && author_name ? { id: author_id, name: author_name } : null;
}

function excerpt(subject: Subject): string | undefined {
	if (subject.kind === 'person') return undefined;
	const text = (subject.kind === 'request' ? subject.request.body : subject.message.body).replace(/\s+/g, ' ').trim();
	const name = subject.kind === 'request' ? subject.request.from_name : nameOf(subject.message.author_name);
	if (!text) return `${name}: Bild oder Datei`;
	return `${name}: ${text.length > 120 ? `${text.slice(0, 120)}…` : text}`;
}

/** With only two people the other one can guess who it was, however little the operator says. */
function seenBy(subject: Subject): string {
	const secret = 'Er verrät nicht, von wem die Meldung kommt';
	const guess = `${secret}. Löscht er etwas, kann sich die Person das aber denken.`;
	if (subject.kind === 'message') {
		const sees = 'Der Betreiber der App sieht dann diese eine Nachricht samt Bildern und Dateien, sonst nichts aus';
		return subject.direct ? `${sees} eurer Unterhaltung. ${guess}` : `${sees} dem Kanal. ${secret}. Die Moderatoren des Servers erfahren nichts davon.`;
	}
	if (subject.kind === 'request') return `Der Betreiber der App sieht den Text der Anfrage. ${secret}.`;
	return `Der Betreiber der App sieht, wen du meldest und was du dazu schreibst. Geht es um eine Nachricht, melde besser diese. ${secret}.`;
}

/** What came of the own reports, and what was done because of others */
export function MyReports({ news }: { news: number }) {
	const { data, error } = useLoaded('reports', async () => {
		const reports = await crewApi.reports();
		if (news > 0) void crewApi.seeReports().catch(() => {});
		return reports;
	});
	return (
		<>
			<SheetHeader title="Deine Meldungen" description="Was du gemeldet hast und was daraus wurde. Entschiedenes verschwindet nach 90 Tagen." />
			<SheetBody>
				<Problem text={error} />
				{data && data.about.length > 0 && (
					<Group title="Über dich">
						{data.about.map((report) => (
							<ReportLine key={report.id} report={report} title={consequence(report)}>
								<p className="cw-note">{`Grund: ${reasonLabel(report.reason)}`}</p>
							</ReportLine>
						))}
						<p className="cw-note pt-2">
							Hältst du das für falsch? Schreib an{' '}
							<a className="underline underline-offset-2" href={`mailto:${CONTACT}`}>
								{CONTACT}
							</a>
							.
						</p>
					</Group>
				)}
				{data && data.mine.length > 0 && (
					<Group title={data.about.length > 0 ? 'Von dir' : undefined}>
						{data.mine.map((report) => (
							<ReportLine key={report.id} report={report} title={reportTitle(report)}>
								<p className="cw-note">{`${reasonLabel(report.reason)} · ${momentLabel(report.created_at)}`}</p>
								<p className="mt-1 text-sm font-semibold">{outcome(report)}</p>
								{report.answer && <p className="cw-note mt-1 whitespace-pre-wrap [overflow-wrap:anywhere]">{report.answer}</p>}
							</ReportLine>
						))}
					</Group>
				)}
				{data && data.mine.length + data.about.length === 0 && <p className="cw-note">Hier ist gerade nichts.</p>}
			</SheetBody>
		</>
	);
}

function Group({ title, children }: { title?: string; children: ReactNode }) {
	return (
		<section className="pb-4">
			{title && <h3 className="cw-label pb-1">{title}</h3>}
			<ul>{children}</ul>
		</section>
	);
}

function ReportLine({ report, title, children }: { report: CrewReport; title: string; children: ReactNode }) {
	return (
		<li className="border-b py-3" style={{ borderColor: 'var(--cw-line)' }}>
			<p className="flex items-center gap-2 font-semibold">
				<span className="min-w-0 flex-1 truncate">{title}</span>
				{!report.seen && report.decision && (
					<span className="cw-count" data-hot="">
						neu
					</span>
				)}
			</p>
			{report.quote && <Quote text={report.quote} />}
			{children}
		</li>
	);
}

export function Quote({ text }: { text: string }) {
	return (
		<blockquote className="my-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap border-l-2 pl-3 text-[0.9375rem] [overflow-wrap:anywhere]" style={{ borderColor: 'var(--cw-line)' }}>
			{text}
		</blockquote>
	);
}
