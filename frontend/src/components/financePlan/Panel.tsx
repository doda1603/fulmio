import { t } from '@lingui/core/macro';
import type { ReactNode, SubmitEvent } from 'react';
import { useUi } from './ui';
import { Zeichen } from './Zeichen';

/** An editing panel: header, fields, buttons. Header and footer stay put, only the middle scrolls */
export function Panel({ titel, ok, onAbsenden, onLoeschen, fuss, children }: {
	titel: ReactNode;
	/** Text of the main button */
	ok?: string;
	onAbsenden?: () => void;
	onLoeschen?: () => void;
	/** own buttons instead of delete, cancel and the main button */
	fuss?: ReactNode;
	children: ReactNode;
}) {
	const { tun } = useUi();
	function absenden(ev: SubmitEvent) {
		ev.preventDefault();
		onAbsenden?.();
	}
	return (
		<form noValidate onSubmit={absenden}>
			<header>
				<h2>{titel}</h2>
				<button type="button" className="icon-btn" aria-label={t`Schließen`} onClick={tun.panelZu}>
					<Zeichen name="x" />
				</button>
			</header>
			<div className="body">{children}</div>
			<footer>
				{fuss ?? (
					<>
						{onLoeschen && (
							<button type="button" className="btn quiet" style={{ marginRight: 'auto', color: 'var(--gap)' }} onClick={onLoeschen}>
								{t`Löschen`}
							</button>
						)}
						<button type="button" className="btn quiet" onClick={tun.panelZu}>
							{t`Abbrechen`}
						</button>
						<button type="submit" className="btn primary">
							{ok}
						</button>
					</>
				)}
			</footer>
		</form>
	);
}

/** Labeled field, `hinweis` appears in small print below */
export function Feld({ label, hinweis, className = 'field', children }: { label: ReactNode; hinweis?: ReactNode; className?: string; children: ReactNode }) {
	return (
		<label className={className}>
			<span>{label}</span>
			{children}
			{hinweis && <span className="hint">{hinweis}</span>}
		</label>
	);
}

/** Choice between two or three options side by side */
export function Segmente<T extends string>({ label, wahl, onWahl, className = 'segmented seg-full', optionen }: {
	label: string;
	wahl: T;
	onWahl: (v: T) => void;
	className?: string;
	optionen: readonly { v: T; label: ReactNode }[];
}) {
	return (
		<div className={className} role="group" aria-label={label}>
			{optionen.map((o) => (
				<button key={o.v} type="button" aria-pressed={o.v === wahl} onClick={() => onWahl(o.v)}>
					{o.label}
				</button>
			))}
		</div>
	);
}

export function Haken({ an, onAn, hinweis, children, ...rest }: { an: boolean; onAn: (an: boolean) => void; hinweis?: ReactNode; disabled?: boolean; children: ReactNode }) {
	return (
		<label className="check">
			<input type="checkbox" checked={an} onChange={(e) => onAn(e.target.checked)} {...rest} />
			<span>
				{children}
				{hinweis !== undefined && <small>{hinweis}</small>}
			</span>
		</label>
	);
}
