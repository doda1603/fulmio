import type { ReactNode } from 'react';
import { Affix, Eingabe } from '../felder';
import { Feld } from '../Panel';

/** Amount or percentage in a tab. It applies on leaving the field, which then shows the notation of `wert` */
export function Zahlfeld({ label, einheit, wert, onFertig, platzhalter = '0', hinweis, feld }: {
	label: ReactNode;
	einheit: '€' | '%';
	wert: string;
	onFertig: (text: string) => void;
	platzhalter?: string | null;
	hinweis?: ReactNode;
	/** name under which aktionen.tsx finds the field */
	feld?: string;
}) {
	return (
		<Feld label={label} hinweis={hinweis}>
			<Affix einheit={einheit}>
				<Eingabe className="input" inputMode="decimal" markieren wert={wert} onFertig={onFertig} placeholder={platzhalter ?? undefined} data-feld={feld} />
			</Affix>
		</Feld>
	);
}
