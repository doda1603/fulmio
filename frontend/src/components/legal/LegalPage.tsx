import type { ReactNode } from 'react';
import { FIELD_NAMES, LEGAL_DATE, LEGAL_PAGES, missingIn, operator, type OperatorField } from '$lib/legal/operator';
import { PageLink } from '../ui/PageLink';
import s from './legal.module.css';

/** Frame of the three legal pages. Open to everybody, also without an account. */
export function LegalPage({ title, children }: { title: string; children: ReactNode }) {
	const missing = missingIn(operator);
	return (
		<main className={s.page}>
			<div className={s.text}>
				{missing.length > 0 && (
					<div className={s.draft} role="note">
						<p>
							<strong style={{ color: 'inherit' }}>Entwurf, gilt noch nicht.</strong> {`Es fehlt: ${missing.join(', ')}. Solange das so ist, führt in der App kein Link hierher.`}
						</p>
					</div>
				)}
				<h1>{title}</h1>
				{children}
				<p className={s.date}>{`Stand: ${LEGAL_DATE}`}</p>
				<nav className={s.others} aria-label="Rechtliches">
					<PageLink href="/">Zur App</PageLink>
					{LEGAL_PAGES.filter((page) => page.label !== title && !title.startsWith(page.label)).map((page) => (
						<PageLink key={page.href} href={page.href}>
							{page.label}
						</PageLink>
					))}
				</nav>
			</div>
		</main>
	);
}

/** Something only the operator knows, or a mark where it is missing */
export function Fill({ of }: { of: OperatorField }) {
	return operator[of] || <span className={s.gap}>{`[${FIELD_NAMES[of]}]`}</span>;
}

export function Address() {
	return (
		<address>
			<Fill of="name" />
			<br />
			<Fill of="street" />
			<br />
			<Fill of="city" />
		</address>
	);
}
