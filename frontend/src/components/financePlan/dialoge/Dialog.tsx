import { t } from '@lingui/core/macro';
import { useState, type ReactNode, type SubmitEvent } from 'react';
import type { Absatz } from '$lib/financePlan/speicher';
import { zuerst } from '../zeiger';

/** A dialog in the middle: content and buttons. With `onAbsenden` it is a form */
export function Dialog({ titel, fuss, onAbsenden, children }: { titel: ReactNode; fuss: ReactNode; onAbsenden?: (form: HTMLFormElement) => void; children: ReactNode }) {
	function absenden(ev: SubmitEvent<HTMLFormElement>) {
		ev.preventDefault();
		onAbsenden?.(ev.currentTarget);
	}
	return (
		<form noValidate onSubmit={absenden}>
			<div className="m-body">
				<h2>{titel}</h2>
				{children}
			</div>
			<div className="m-foot">{fuss}</div>
		</form>
	);
}

export const Absaetze = ({ text }: { text: Absatz[] }) =>
	text.map((a) => (
		<p key={a.text} className={a.klein ? 'small-print' : undefined}>
			{a.text}
		</p>
	));

export interface Rueckfrage {
	titel: string;
	text: ReactNode;
	ok?: string;
	abbrechen?: string;
	gefahr?: boolean;
}
export function Bestaetigen({ titel, text, ok = 'OK', abbrechen, gefahr = false, antworte }: Rueckfrage & { antworte: (ja: boolean) => void }) {
	return (
		<Dialog
			titel={titel}
			onAbsenden={() => antworte(true)}
			fuss={
				<>
					<button type="button" className="btn quiet" onClick={() => antworte(false)}>
						{abbrechen ?? t`Abbrechen`}
					</button>
					{/* Has the focus on opening, so that Enter confirms and Escape cancels */}
					<button type="submit" className={`btn ${gefahr ? 'danger' : 'primary'}`} ref={zuerst}>
						{ok}
					</button>
				</>
			}
		>
			{typeof text === 'string' ? <p>{text}</p> : text}
		</Dialog>
	);
}

export interface Textfrage {
	titel: string;
	text?: ReactNode;
	label: string;
	wert?: string;
	ok?: string;
}
/** Asks for a name. If left empty, the suggestion applies */
export function TextEingabe({ titel, text, label, wert = '', ok, antworte }: Textfrage & { antworte: (text: string | null) => void }) {
	const [eingabe, setEingabe] = useState(wert);
	function absenden(form: HTMLFormElement) {
		// Without a suggestion a name is required
		if (eingabe.trim() || wert) antworte(eingabe.trim() || wert);
		else form.querySelector('input')!.focus();
	}
	return (
		<Dialog
			titel={titel}
			onAbsenden={absenden}
			fuss={
				<>
					<button type="button" className="btn quiet" onClick={() => antworte(null)}>
						{t`Abbrechen`}
					</button>
					<button type="submit" className="btn primary">
						{ok ?? t`Speichern`}
					</button>
				</>
			}
		>
			{text}
			<label className="field">
				<span>{label}</span>
				<input className="input" ref={zuerst} value={eingabe} maxLength={40} onFocus={(e) => e.target.select()} onChange={(e) => setEingabe(e.target.value)} />
			</label>
		</Dialog>
	);
}
