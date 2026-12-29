import { t } from '@lingui/core/macro';
import { useLayoutEffect, type ReactNode, type Ref, type SubmitEvent } from 'react';
import { useUi } from '../ui';
import { Zeichen } from '../Zeichen';

/* Panels whose header shows more than a title (month-end closing, year in review, life event) */

export function Schliessen() {
	const { tun } = useUi();
	return (
		<button type="button" className="icon-btn" aria-label={t`Schließen`} onClick={tun.panelZu}>
			<Zeichen name="x" />
		</button>
	);
}

/** Title with a line below */
export function Kopf({ titel, children }: { titel: string; children: ReactNode }) {
	return (
		<div>
			<h2>{titel}</h2>
			<p className="sa-abs-schritt">{children}</p>
		</div>
	);
}

export function Rahmen({ kopf, fuss, onAbsenden, mitte, className = 'body', children }: {
	kopf: ReactNode;
	fuss: ReactNode;
	onAbsenden?: () => void;
	/** the part that scrolls */
	mitte?: Ref<HTMLDivElement>;
	className?: string;
	children: ReactNode;
}) {
	function absenden(ev: SubmitEvent) {
		ev.preventDefault();
		onAbsenden?.();
	}
	return (
		<form noValidate onSubmit={absenden}>
			<header>{kopf}</header>
			<div className={className} ref={mitte}>
				{children}
			</div>
			<footer>{fuss}</footer>
		</form>
	);
}

/**
 * There is nothing to show: the panel closes before anyone sees it, and a message says why. The microtask runs
 * after the dialog opens and before the next frame.
 */
export function NurMeldung({ text }: { text: string }) {
	const { tun } = useUi();
	useLayoutEffect(() => {
		let da = true;
		queueMicrotask(() => {
			if (!da) return;
			tun.panelZu();
			tun.melde(text);
		});
		return () => {
			da = false;
		};
	}, [tun, text]);
	return null;
}
