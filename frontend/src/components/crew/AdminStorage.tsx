import { plural, t } from '@lingui/core/macro';
import { useState, useTransition } from 'react';
import { adminApi, type StorageCheck } from '$lib/crew/adminApi';
import { problemOf } from '$lib/crew/api';
import { sizeLabel } from '$lib/crew/files';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { Problem } from './parts';

const CHECKS: { key: keyof StorageCheck; good: string; bad: string }[] = [
	{ key: 'works', good: t`Speichern und Laden klappt`, bad: t`Speichern und Laden klappt nicht` },
	{ key: 'private', good: t`Ohne Schlüssel kommt niemand an die Dateien`, bad: t`Wer die Adresse kennt, kann Dateien ohne Schlüssel laden. Der Bucket muss privat sein.` },
	{ key: 'encrypted', good: t`Dateien liegen verschlüsselt auf den Platten`, bad: t`Dateien liegen unverschlüsselt auf den Platten` },
	{ key: 'deletes', good: t`Gelöschtes ist samt alter Versionen weg`, bad: t`Alte Versionen bleiben nach dem Löschen liegen. Der Schlüssel braucht Lese- und Schreibrechte.` }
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
					{t`Wird geladen…`}
				</p>
			)}
			{data && !data.ready && <p className="cw-problem">{t`Auf dem Server ist kein Speicher eingerichtet, Bilder und Dateien gehen deshalb nicht.`}</p>}
			{data?.ready && (
				<>
					<p>
						<span className="block text-4xl font-extrabold" style={{ fontStretch: '92%' }}>
							{sizeLabel(data.size)}
						</span>
						<span className="cw-note">{plural(data.count, { one: '# Bild oder Datei von allen zusammen', other: '# Bilder und Dateien von allen zusammen' })}</span>
					</p>
					{data.own ? (
						<p className="cw-note">{data.moving > 0 ? plural(data.moving, { one: 'Crew hat einen eigenen Speicher. # Datei zieht noch dorthin um, das läuft von selbst.', other: 'Crew hat einen eigenen Speicher. # Dateien ziehen noch dorthin um, das läuft von selbst.' }) : t`Crew hat einen eigenen Speicher, alle Dateien liegen dort.`}</p>
					) : (
						<div className="cw-problem space-y-2">
							<p>{t`Crew hat noch keinen eigenen Speicher. Bilder und Dateien liegen im älteren, öffentlich lesbaren Speicher: Dort kann sie jeder laden, der die genaue Adresse kennt. Die Adresse verlässt den Server nie.`}</p>
							<ol className="list-decimal space-y-1 pl-5">
								<li>{t`Bei Backblaze einen neuen Bucket anlegen, Einstellung „Private“.`}</li>
								<li>{t`Dazu einen Schlüssel anlegen, nur für diesen Bucket, mit „Read and Write“.`}</li>
								<li>{t`Beides auf dem Server eintragen: CREW_S3_BUCKET, CREW_S3_ACCESS_KEY_ID und CREW_S3_SECRET_ACCESS_KEY.`}</li>
							</ol>
							<p>{t`Vorhandene Dateien ziehen danach von selbst um.`}</p>
						</div>
					)}
					{data.stuck > 0 && (
						<p className="cw-problem">{plural(data.stuck, { one: 'Eine gelöschte Datei ließ sich im Speicher noch nicht entfernen. Der Server versucht es weiter.', other: '# gelöschte Dateien ließen sich im Speicher noch nicht entfernen. Der Server versucht es weiter.' })}</p>
					)}
					<div className="space-y-3">
						<button type="button" className="cw-btn w-full" data-kind="plain" disabled={checking} onClick={check}>
							<Icon name="shield-check" className="h-4 w-4" />
							{checking ? t`Wird geprüft…` : t`Speicher prüfen`}
						</button>
						<p className="cw-note">{t`Legt eine winzige Datei ab, lädt sie mit und ohne Schlüssel und löscht sie wieder.`}</p>
						<Problem text={result?.problem ?? null} />
						{result?.check && (
							<ul className="space-y-1.5" role="status">
								{CHECKS.map(({ key, good, bad }) => {
									const ok = result.check![key];
									return (
										<li key={key} className="flex gap-2.5">
											<span className="mt-0.5 shrink-0" style={{ color: ok ? 'var(--cw-ok)' : 'var(--cw-hot)' }}>
												<Icon name={ok ? 'check-circle' : 'warning'} className="h-5 w-5" label={ok ? t`In Ordnung` : t`Problem`} />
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
