import { plural, t } from '@lingui/core/macro';
import { useActionState, useState } from 'react';
import { adminApi } from '$lib/crew/adminApi';
import { amountOf, titleOf } from '$lib/crew/attached';
import { attach, readEnclosures } from '$lib/crew/enclosures';
import { isRecording } from '$lib/crew/recording';
import { isUrgent, MAX_NOTE, outcome, placeOfCase, reasonLabel, reportTitle, removalsOf, settleLabel, type Removal, type ReportCase } from '$lib/crew/reports';
import { momentLabel } from '$lib/crew/time';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { AdminWords } from './AdminWords';
import { useCrew } from './context';
import { attempt, Problem } from './parts';
import { Quote } from './Reports';

/** What people have reported. `waiting` comes with the state, so a new one appears by itself. */
export function AdminReports({ waiting }: { waiting: number }) {
	const [round, setRound] = useState(0);
	const { data, error } = useLoaded(`reports-${waiting}-${round}`, () => adminApi.reports());
	return (
		<>
			<p className="cw-note">
				{t`Du siehst nur, was jemand gemeldet hat, und nur, solange die Meldung offen ist. Wer gemeldet hat, erfährt deine Entscheidung. Wessen Nachricht du löschst oder wen du ausschließt, erfährt den Grund, aber nicht, von wem die Meldung kam.`}
			</p>
			<Problem text={error} />
			{!data && !error && (
				<p className="cw-note" role="status">
					{t`Wird geladen…`}
				</p>
			)}
			{data?.open.length === 0 && (
				<p className="flex items-center gap-2 font-semibold">
					<Icon name="check-circle" duotone className="h-5 w-5" />
					{t`Nichts offen`}
				</p>
			)}
			{data?.open.map((report) => (
				<Case key={report.id} report={report} onSettled={() => setRound((n) => n + 1)} />
			))}
			{data && data.settled.length > 0 && (
				<section>
					<h3 className="cw-label pb-1">{t`Entschieden, nach 90 Tagen vergessen`}</h3>
					<ul>
						{data.settled.map((report) => (
							<li key={report.id} className="cw-line">
								<div className="min-w-0 flex-1">
									<p className="truncate font-semibold">{reportTitle(report)}</p>
									<p className="cw-label truncate font-normal">{`${reasonLabel(report.reason)} · ${outcome(report)} · ${momentLabel(report.decided_at!)}`}</p>
								</div>
							</li>
						))}
					</ul>
				</section>
			)}
			<AdminWords />
		</>
	);
}

/** Of an encrypted message the reporter has handed out what its attachments are and what opens them. */
function attachedTo({ sealed_files, images, files }: ReportCase): Pick<ReportCase, 'images' | 'files'> {
	if (!sealed_files) return { images, files };
	try {
		return attach(readEnclosures(sealed_files), images, files);
	} catch {
		return { images: [], files: [] };
	}
}

function Case({ report, onSettled }: { report: ReportCase; onSettled: () => void }) {
	const { open, me } = useCrew();
	const [remove, setRemove] = useState<Removal>('');
	const [lock, setLock] = useState(false);
	const [answer, setAnswer] = useState('');
	const send = async () => {
		await adminApi.settleReport(report.id, { remove, lock, answer });
		onSettled();
	};
	const [problem, settle, busy] = useActionState(() => attempt(send), null);
	const removals = removalsOf(report);
	const { images, files } = attachedTo(report);
	const channel = `${report.channel_kind === 'voice' ? '' : '#'}${report.channel_name}`;
	const choices = {
		'': { title: t`Nichts löschen`, note: '' },
		message: { title: t`Die Nachricht löschen`, note: t`Sie verschwindet bei allen. Im Kanal steht, dass du eine gelöscht hast.` },
		channel: { title: t`Den ganzen Kanal ${channel} löschen`, note: t`Mit allen Nachrichten und Dateien, für alle Mitglieder.` },
		server: { title: t`Den ganzen Server ${report.server_name} löschen`, note: t`Mit allen Kanälen, für alle Mitglieder.` }
	};
	/** A whole place takes a second look first */
	function decide() {
		if (remove === 'channel' || remove === 'server') open({ kind: 'delete-place', whole: remove, place: remove === 'server' ? report.server_name : channel, settle: send });
		else settle();
	}
	const mayLock = report.target_kind === 'user' && report.target_id !== me.id && !report.locked;
	const history = [
		report.locked && 'schon ausgeschlossen',
		report.earlier > 0 && plural(report.earlier, { one: 'einmal eingeschritten', other: '#-mal eingeschritten' }),
		report.open_too > 0 && plural(report.open_too, { one: 'noch eine Meldung offen', other: 'noch # Meldungen offen' })
	].filter(Boolean);
	return (
		<article className="cw-invitation !mx-0 !mb-0" aria-label={reportTitle(report)}>
			<header>
				<p className="flex items-center gap-2 font-semibold" style={isUrgent(report.reason) ? { color: 'var(--cw-hot)' } : undefined}>
					<Icon name={isUrgent(report.reason) ? 'warning' : 'flag'} duotone className="h-5 w-5" />
					<span className="min-w-0 flex-1">{reasonLabel(report.reason)}</span>
					<span className="cw-label font-normal">{momentLabel(report.created_at)}</span>
				</p>
				<h3 className="mt-2 font-semibold [overflow-wrap:anywhere]">{reportTitle(report)}</h3>
				<p className="cw-note">{[placeOfCase(report), report.reporter_name ? t`gemeldet von ${report.reporter_name}` : t`gemeldet von einem gelöschten Konto`].filter(Boolean).join(', ')}</p>
				{history.length > 0 && <p className="cw-note">{`${report.target_name}: ${history.join(', ')}`}</p>}
			</header>
			{report.quote && <Quote text={report.quote} />}
			{images.map((image, i) => (
				// Not shown by itself: it may be something nobody wants to see
				<button key={image.id} type="button" className="cw-act" disabled={!!image.gone} onClick={() => open({ kind: 'image', channelId: report.channel_id, image, sent: report.created_at, reported: true })}>
					<Icon name="image" />
					{image.gone ? t`Bild, nicht mehr da` : images.length > 1 ? t`Bild ${i + 1} ansehen` : t`Bild ansehen`}
				</button>
			))}
			{files.map((file) => (
				<button key={file.id} type="button" className="cw-act" disabled={!!file.gone} onClick={() => open({ kind: 'file', channelId: report.channel_id, file, sent: report.created_at, reported: true })}>
					<Icon name={isRecording(file) ? 'microphone' : 'file'} />
					<span className="min-w-0 truncate">{`${titleOf(file)} · ${amountOf(file)}`}</span>
				</button>
			))}
			{report.gone && <p className="cw-note">{t`Die Nachricht ist inzwischen gelöscht. Hier steht, was sie bei der Meldung sagte.`}</p>}
			{report.note && (
				<div className="mt-3">
					<p className="cw-label">{report.reporter_name ? t`${report.reporter_name} schreibt` : t`Dazu schreibt`}</p>
					<p className="whitespace-pre-wrap text-[0.9375rem] [overflow-wrap:anywhere]">{report.note}</p>
				</div>
			)}
			<form className="mt-3 space-y-2 border-t pt-3" style={{ borderColor: 'var(--cw-line)' }} onSubmit={submitTo(decide)}>
				{removals.length > 0 && (
					<fieldset className="space-y-2">
						<legend className="cw-label pb-1.5">{t`Was soll weg?`}</legend>
						{(['', ...removals] as const).map((what) => (
							<label key={what} className="cw-choice">
								<input type="radio" name={`remove-${report.id}`} checked={remove === what} onChange={() => setRemove(what)} />
								<span className="min-w-0">
									<span className="block font-semibold [overflow-wrap:anywhere]">{choices[what].title}</span>
									{choices[what].note && <span className="cw-note block">{choices[what].note}</span>}
								</span>
							</label>
						))}
					</fieldset>
				)}
				{mayLock && (
					<label className="cw-choice">
						<input type="checkbox" checked={lock} onChange={(event) => setLock(event.target.checked)} />
						<span>
							<span className="block font-semibold">{t`${report.target_name} aus Crew ausschließen`}</span>
							<span className="cw-note block">{t`Sofort und auf allen Geräten, der Rest der App bleibt. Zurückgeben kannst du Crew im Adminbereich unter „Benutzer“.`}</span>
						</span>
					</label>
				)}
				{report.reporter_name && (
					<label className="block">
						<span className="cw-label block pb-1.5 pt-1">{t`Antwort an ${report.reporter_name} (freiwillig)`}</span>
						<textarea className="cw-input" rows={2} maxLength={MAX_NOTE} value={answer} onChange={(event) => setAnswer(event.target.value)} />
					</label>
				)}
				<Problem text={problem} />
				<button type="submit" className="cw-btn w-full" data-kind={remove || lock ? 'danger' : 'plain'} disabled={busy}>
					{busy ? t`Wird erledigt…` : settleLabel(remove, lock)}
				</button>
			</form>
		</article>
	);
}
