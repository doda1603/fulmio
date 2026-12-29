import type { FpUi } from '../ui';
import { Zeichen } from '../Zeichen';

/* Header of an input column that collapses on tablet and phone */
export function KlappKopf({ ui, name, titel, zu }: { ui: FpUi; name: string; titel: string; zu: boolean }) {
	return (
		<h2 className="klapp-kopf">
			<button type="button" aria-expanded={!zu} onClick={() => ui.tun.klappen(name, !zu)}>
				{titel}
				<Zeichen name="chev" />
			</button>
		</h2>
	);
}
