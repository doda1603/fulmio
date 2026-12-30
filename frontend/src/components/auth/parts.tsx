import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import type { IconName } from '$lib/icons/glyphs';
import { Icon } from '../ui/Icon';
import { lead, spinner, title } from './ui';

/** Icon and name at the top left. `heading`: the page has no other title */
export function Brand({ heading = false }: { heading?: boolean }) {
	const Name = heading ? 'h1' : 'span';
	return (
		<>
			<img src="/icon-192.png" alt="" width="36" height="36" className="h-9 w-9 rounded-[10px] ring-1 ring-white/25" />
			<Name className="au-display m-0 text-[19px] leading-none" {...(heading && { 'data-au-title': true, tabIndex: -1 })}>
				Fulmio
			</Name>
		</>
	);
}

/** What holds for all of Fulmio, on the sky */
export function Vow({ className }: { className: string }) {
	return <p className={className}>{t`Keine Werbung, kein Tracking, keine E-Mail nötig, kostenlos`}</p>;
}

export function Spinner() {
	return <span className={spinner} />;
}

/** Title and first sentence of a view. The title takes the focus where no field should. */
export function Heading({ text, children }: { text: string; children: ReactNode }) {
	return (
		<>
			<h1 className={title} data-au-title tabIndex={-1}>
				{text}
			</h1>
			<p className={lead}>{children}</p>
		</>
	);
}

interface CalloutProps {
	tone: 'error' | 'warn' | 'info';
	icon: IconName;
	children: ReactNode;
}

export function Callout({ tone, icon, children }: CalloutProps) {
	return (
		<div className={`au-callout au-callout-${tone} flex items-start gap-2.5 rounded-2xl px-4 py-3 text-sm leading-snug`} role={tone === 'error' ? 'alert' : 'status'}>
			<Icon name={icon} duotone className="mt-px h-5 w-5" />
			<span>{children}</span>
		</div>
	);
}

export function Problem({ text }: { text: string | null }) {
	return (
		text && (
			<Callout tone="error" icon="warning-circle">
				{text}
			</Callout>
		)
	);
}

export function Steps({ current }: { current: 1 | 2 | 3 }) {
	return (
		<ol className="m-0 mb-7 flex list-none gap-2 p-0" aria-label={t`Registrierung, Schritt ${current} von 3`}>
			{[t`Konto`, t`Module`, t`Fertig`].map((label, i) => (
				<li key={label} className="flex-1" aria-current={i + 1 === current ? 'step' : undefined}>
					<span className={`au-step-bar block h-1 rounded-full ${i < current ? 'au-step-on' : ''}`} />
					<span className={`mt-2 block text-xs font-semibold ${i + 1 === current ? 'text-(--au-ink)' : 'text-(--au-ink-3)'}`}>{label}</span>
				</li>
			))}
		</ol>
	);
}

export function BackButton({ label, disabled, onClick }: { label: string; disabled: boolean; onClick: () => void }) {
	return (
		<button
			type="button"
			className="au-icon-btn -ml-2 mb-5 inline-flex items-center gap-1 rounded-xl py-1.5 pr-3 pl-1.5 text-sm font-semibold text-(--au-ink-2)"
			onClick={onClick}
			disabled={disabled}
		>
			<Icon name="caret-left" className="h-5 w-5" />
			{label}
		</button>
	);
}

/** Yellow badge above "Dein Konto steht" and "Passwort geändert" */
export function DoneMark({ icon }: { icon: IconName }) {
	return (
		<span className="au-done-mark mb-5 flex h-14 w-14 items-center justify-center rounded-[1.25rem]" aria-hidden="true">
			<Icon name={icon} className="h-7 w-7" />
		</span>
	);
}
