import { t } from '@lingui/core/macro';
import { useEffect, useState } from 'react';
import { Icon } from '../ui/Icon';

interface Props {
	code: string;
	/** Ticked "Ich habe den Code sicher notiert" */
	confirmed: boolean;
	onConfirm: (confirmed: boolean) => void;
	/** Second sentence below the code, e.g. that the old code is void */
	note?: string;
}

export function RecoveryCodeCard({ code, confirmed, onConfirm, note }: Props) {
	// A new object for every copy: tapping again starts the 2.5 seconds anew.
	const [copy, setCopy] = useState<{ ok: boolean } | null>(null);
	const copied = copy?.ok === true;

	useEffect(() => {
		if (!copy?.ok) return;
		const timer = setTimeout(() => setCopy(null), 2500);
		return () => clearTimeout(timer);
	}, [copy]);

	async function copyCode() {
		try {
			await navigator.clipboard.writeText(code);
			setCopy({ ok: true });
		} catch {
			// Clipboard blocked (http, old browser): the code is selectable instead.
			setCopy({ ok: false });
		}
	}

	return (
		<section className="au-ticket rounded-3xl p-5" aria-labelledby="recovery-code-title">
			<div className="flex items-center gap-3">
				<span className="au-ticket-badge flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl">
					<Icon name="key" duotone className="h-5 w-5" />
				</span>
				<div className="min-w-0">
					<h2 id="recovery-code-title" className="m-0 text-[15px] font-semibold text-(--au-ink)">
						{t`Dein Recovery-Code`}
					</h2>
					<p className="m-0 text-[13px] text-(--au-ink-3)">{t`Wird nur dieses eine Mal angezeigt`}</p>
				</div>
			</div>

			<output
				className="au-code mt-4 flex min-h-14 items-center justify-center rounded-2xl px-3 font-mono text-[clamp(0.75rem,4vw,1.0625rem)] font-semibold tracking-[0.02em] whitespace-nowrap text-(--au-ink) select-all"
				aria-label={t`Recovery-Code ${code.split('').join(' ')}`}
			>
				{code}
			</output>

			<div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
				<button type="button" className="au-secondary inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 text-sm font-semibold" onClick={copyCode}>
					<Icon name={copied ? 'check' : 'copy'} className={`h-[18px] w-[18px] ${copied ? 'text-(--au-ok)' : ''}`} />
					{copied ? t`Kopiert` : t`Kopieren`}
				</button>
				{copy?.ok === false && <span className="text-[13px] text-(--au-err)">{t`Kopieren ging nicht, markiere den Code von Hand.`}</span>}
			</div>
			<p className="sr-only" aria-live="polite">
				{copied ? t`Code kopiert` : ''}
			</p>

			<p className="m-0 mt-4 text-[13px] leading-relaxed text-(--au-ink-2)">
				{t`Falls du dein Passwort vergisst, bringt er dein Konto zurück, samt Finanzplan und verschlüsselten Nachrichten. Eine E-Mail dafür gibt es nicht, und wir kennen den Code auch nicht.`}{' '}{note}
			</p>

			<label className="au-check-row mt-4 flex cursor-pointer items-center gap-3 rounded-2xl px-3.5 py-3 text-sm font-semibold text-(--au-ink)">
				<input type="checkbox" checked={confirmed} onChange={(event) => onConfirm(event.target.checked)} className="peer sr-only" />
				<span className="au-check flex h-6 w-6 shrink-0 items-center justify-center rounded-lg" aria-hidden="true">
					<Icon name="check" className="h-4 w-4" />
				</span>
				{t`Ich habe den Code sicher notiert`}
			</label>
		</section>
	);
}
