import { createAnfrage } from '$lib/financePlan/anfrage';
import { download } from '$lib/financePlan/download';
import { schluesselSpeicher } from '$lib/financePlan/schluesselSpeicher';
import { createSitzung } from '$lib/financePlan/sitzung';
import { createSpeicher, type Konto, type Speicher } from '$lib/financePlan/speicher';
import { createAktionen, type Erinnerungspush } from './aktionen';
import { speicherFragen } from './dialoge/Speicher';
import { createFenster } from './fenster';
import { createMeldungen } from './meldungen';

export interface FinanzplanDeps {
	/** shadow root that holds the finance plan */
	root: ParentNode;
	apiBaseUrl: string;
	getToken(): string | null;
	userId: string;
	/** The Fulmio password opens the plan, see konto.ts */
	konto: Konto;
	navigate(path: string): void;
	/** Checks the session; if it has expired, AuthGuard shows the sign-in and this page disappears */
	onSessionExpired(): void;
	push?: Erinnerungspush;
}

export type Finanzplan = ReturnType<typeof createFinanzplan>;

/** Wires up an opened finance plan: plan, storage, windows and messages, without drawing anything */
export function createFinanzplan(deps: FinanzplanDeps) {
	const fenster = createFenster(), meldungen = createMeldungen(), anfrage = createAnfrage(deps);
	// Session and storage need each other; calls only happen once both exist
	const speicherDa: { wert?: Speicher } = {};
	const sitzung = createSitzung({
		userId: deps.userId,
		speichern: (delay) => speicherDa.wert?.planen(delay),
		merken: () => speicherDa.wert?.merken(),
		melde: meldungen.melde,
		zeigeWirkung: meldungen.zeigeWirkung,
	});
	const speicher = createSpeicher(
		{
			konto: deps.konto,
			anfrage,
			userId: deps.userId,
			getToken: deps.getToken,
			onSessionExpired: deps.onSessionExpired,
			neuLaden: () => location.reload(),
			download,
			schluessel: schluesselSpeicher,
		},
		sitzung,
		speicherFragen(fenster, meldungen)
	);
	speicherDa.wert = speicher;
	const tun = createAktionen({ sitzung, speicher, fenster, meldungen, root: deps.root, navigate: deps.navigate, push: deps.push, anfrage });

	return {
		sitzung,
		speicher,
		fenster,
		meldungen,
		tun,
		/** When leaving the page: whatever is not yet saved goes out */
		destroy(): void {
			speicher.destroy();
			sitzung.destroy();
		},
	};
}
