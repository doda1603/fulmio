import { useState, useTransition } from 'react';
import { adminApi, type StorageCheck } from '$lib/crew/adminApi';
import { problemOf } from '$lib/crew/api';
import { sizeLabel } from '$lib/crew/files';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { Problem } from './parts';

const CHECKS: { key: keyof StorageCheck; good: string; bad: string }[] = [
	{ key: 'works', good: 'Speichern und Laden klappt', bad: 'Speichern und Laden klappt nicht' },
	{ key: 'private', good: 'Ohne Schlüssel kommt niemand an die Dateien', bad: 'Wer die Adresse kennt, kann Dateien ohne Schlüssel laden. Der Bucket muss privat sein.' },
	{ key: 'encrypted', good: 'Dateien liegen verschlüsselt auf den Platten', bad: 'Dateien liegen unverschlüsselt auf den Platten' },
	{ key: 'deletes', good: 'Gelöschtes ist samt alter Versionen weg', bad: 'Alte Versionen bleiben nach dem Löschen liegen. Der Schlüssel braucht Lese- und Schreibrechte.' }
];

/** Where the pictures and files of Crew lie, and whether the storage does what the page promises. */
export function AdminStorage() {
	const [round, setRound] = useState(0);
	const { data, error } = useLoaded(`storage-${round}`, () => adminApi.storage());
	const [result, setResult] = useState<{ check?: StorageCheck; problem?: string } | null>(null);
	const [checking, start] = useTransition();
	const check = () =>
		start(async () => {
			const next = await adminApi.checkStorage().then(
				(found) => ({ check: found }),
				(thrown: unknown) => ({ problem: problemOf(thrown) })
			);
			start(() => {
				setResult(next);
				setRound((n) => n + 1);
			});
		});
	return (
		<>
			<Problem text={error} />
			{!data && !error && (
				<p className="cw-note" role="status">
					Wird geladen…
				</p>
			)}
			{data && !data.ready && <p className="cw-problem">Auf dem Server ist kein Speicher eingerichtet, Bilder und Dateien gehen deshalb nicht.</p>}
			{data?.ready && (
				<>
					<p>
						<span className="block text-4xl font-extrabold" style={{ fontStretch: '92%' }}>
							{sizeLabel(data.size)}
						</span>
						<span className="cw-note">{data.count === 1 ? '1 Bild oder Datei von allen zusammen' : `${data.count.toLocaleString('de-DE')} Bilder und Dateien von allen zusammen`}</span>
					</p>
					{data.own ? (
						<p className="cw-note">{data.moving > 0 ? `Crew hat einen eigenen Speicher. ${data.moving.toLocaleString('de-DE')} ${data.moving === 1 ? 'Datei zieht' : 'Dateien ziehen'} noch dorthin um, das läuft von selbst.` : 'Crew hat einen eigenen Speicher, alle Dateien liegen dort.'}</p>
					) : (
						<div className="cw-problem space-y-2">
							<p>Crew hat noch keinen eigenen Speicher. Bilder und Dateien liegen im älteren, öffentlich lesbaren Speicher: Dort kann sie jeder laden, der die genaue Adresse kennt. Die Adresse verlässt den Server nie.</p>
							<ol className="list-decimal space-y-1 pl-5">
								<li>Bei Backblaze einen neuen Bucket anlegen, Einstellung „Private“.</li>
								<li>Dazu einen Schlüssel anlegen, nur für diesen Bucket, mit „Read and Write“.</li>
								<li>Beides auf dem Server eintragen: CREW_S3_BUCKET, CREW_S3_ACCESS_KEY_ID und CREW_S3_SECRET_ACCESS_KEY.</li>
							</ol>
							<p>Vorhandene Dateien ziehen danach von selbst um.</p>
						</div>
					)}
					{data.stuck > 0 && (
						<p className="cw-problem">{`${data.stuck === 1 ? 'Eine gelöschte Datei ließ' : `${data.stuck.toLocaleString('de-DE')} gelöschte Dateien ließen`} sich im Speicher noch nicht entfernen. Der Server versucht es weiter.`}</p>
					)}
					<div className="space-y-3">
						<button type="button" className="cw-btn w-full" data-kind="plain" disabled={checking} onClick={check}>
							<Icon name="shield-check" className="h-4 w-4" />
							{checking ? 'Wird geprüft…' : 'Speicher prüfen'}
						</button>
						<p className="cw-note">Legt eine winzige Datei ab, lädt sie mit und ohne Schlüssel und löscht sie wieder.</p>
						<Problem text={result?.problem ?? null} />
						{result?.check && (
							<ul className="space-y-1.5" role="status">
								{CHECKS.map(({ key, good, bad }) => {
									const ok = result.check![key];
									return (
										<li key={key} className="flex gap-2.5">
											<span className="mt-0.5 shrink-0" style={{ color: ok ? 'var(--cw-ok)' : 'var(--cw-hot)' }}>
												<Icon name={ok ? 'check-circle' : 'warning'} className="h-5 w-5" label={ok ? 'In Ordnung' : 'Problem'} />
											</span>
											<span>{ok ? good : bad}</span>
										</li>
									);
								})}
							</ul>
						)}
					</div>
				</>
			)}
		</>
	);
}
