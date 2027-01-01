import { t } from '@lingui/core/macro';
import type { ReactNode } from 'react';
import { WEB_ORIGIN } from '$lib/addresses';
import { leaveApp, updateLater } from '$lib/native/appVersion';
import type { SelfUpdate as View, SelfUpdater } from '$lib/native/selfUpdate';
import { useStore } from '$lib/react/useStore';
import { Icon } from './ui/Icon';
import { UpdateBar, updateButton } from './UpdateBar';
import { UpdateScreen } from './UpdateScreen';

const bigButton = `${updateButton} mt-2 min-h-13 px-7 text-base`;
const quietLink = 'flex min-h-11 items-center text-[#b9c0dd] underline underline-offset-4';

/** The app from our own page, see lib/native/selfUpdate.ts. Once it is allowed to, nobody gets to see this any more. */
export function SelfUpdate({ own, busy }: { own: SelfUpdater; busy: boolean }) {
	const view = useStore(own.view);
	if (view?.open && !(view.update.must && busy)) return <Steps own={own} view={view} />;

	return (
		<UpdateBar
			show={view !== null}
			text={view?.update.must ? t`Fulmio braucht ein Update` : t`Neue Version ist da`}
			onLater={
				view && !view.update.must
					? () => {
							updateLater(view.update);
							void own.offer(null);
						}
					: undefined
			}
		>
			{!view?.update.must && (
				<button type="button" className={updateButton} onClick={() => void own.start()}>
					<Icon name="download-simple" className="h-4 w-4" />
					{t({ message: 'Aktualisieren', context: 'get the new version of the app' })}
				</button>
			)}
		</UpdateBar>
	);
}

function Steps({ own, view: { update, step, percent, quiet } }: { own: SelfUpdater; view: View }) {
	const leave = () => (update.must ? void leaveApp() : own.close());
	const later = update.must ? (
		<a href={WEB_ORIGIN} target="_blank" rel="noopener noreferrer" className={quietLink}>
			{t`Solange im Browser weitermachen`}
		</a>
	) : (
		<button type="button" className={quietLink} onClick={() => own.close()}>
			{t`Nicht jetzt`}
		</button>
	);

	switch (step) {
		case 'offer':
			return (
				<UpdateScreen key={step} title={t`Fulmio braucht ein Update`} onBack={leave}>
					<Words>{t`Deine Version ${update.installed} passt nicht mehr zum Server. Hol dir die neue, deine Daten auf diesem Gerät bleiben dabei erhalten.`}</Words>
					<button type="button" className={bigButton} onClick={() => void own.start()}>
						<Icon name="download-simple" className="h-5 w-5" />
						{t`Jetzt aktualisieren`}
					</button>
					{later}
				</UpdateScreen>
			);
		case 'permission':
			return (
				<UpdateScreen key={step} title={t`Einmal erlauben, dann geht es von selbst`} onBack={leave}>
					<Words>{quiet ? t`Dein Handy möchte wissen, ob Fulmio sich selbst aktualisieren darf. Danach musst du dich nie wieder darum kümmern.` : t`Dein Handy möchte wissen, ob Fulmio sich selbst aktualisieren darf. Danach bestätigst du neue Versionen nur noch mit einem Tipp.`}</Words>
					<ol className="mt-1 flex w-full max-w-sm flex-col gap-3 text-left">
						<Step number={1}>{t`Tippe unten auf „Weiter“. Die Einstellungen gehen auf.`}</Step>
						<Step number={2}>
							{t`Schalte den einen Schalter ein.`}
							<span aria-hidden="true" className="mt-2 flex items-center justify-between gap-4 rounded-2xl bg-white/10 px-4 py-3 text-sm">
								{t`Dieser Quelle vertrauen`}
								<span className="flex h-7 w-12 shrink-0 items-center justify-end rounded-full bg-[#ffd43b] p-1">
									<span className="h-5 w-5 rounded-full bg-[#0c1033]" />
								</span>
							</span>
						</Step>
						<Step number={3}>{t`Geh zurück zu Fulmio. Der Rest läuft von selbst.`}</Step>
					</ol>
					<button type="button" className={bigButton} onClick={() => void own.allow()}>
						{t`Weiter`}
					</button>
					{later}
				</UpdateScreen>
			);
		case 'loading':
			return (
				<UpdateScreen key={step} title={t`Update wird geladen`} onBack={leave}>
					<div role="progressbar" aria-label={t`Update wird geladen`} aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} className="mt-2 h-3 w-full max-w-xs overflow-hidden rounded-full bg-white/15">
						<div className="h-full rounded-full bg-[#ffd43b] transition-[width] duration-200" style={{ width: `${percent}%` }} />
					</div>
					<Words>{t`Das dauert meist nur ein paar Sekunden.`}</Words>
				</UpdateScreen>
			);
		case 'ready':
			return (
				<UpdateScreen key={step} title={t`Die neue Version ist da`} onBack={leave}>
					<Words>{t`Google kennt sie noch nicht und fragt gleich, ob es sie prüfen soll. Tippe dann auf „App scannen“, das dauert nur einen Moment.`}</Words>
					<button type="button" className={bigButton} onClick={() => void own.install()}>
						{t`Installieren`}
					</button>
					{later}
				</UpdateScreen>
			);
		case 'installing':
			return (
				<UpdateScreen key={step} title={quiet ? t`Gleich fertig` : t`Noch einmal bestätigen`} onBack={leave}>
					<Words>{quiet ? t`Fulmio schließt sich jetzt kurz. Öffne es danach einfach wieder, deine Daten sind alle noch da.` : t`Dein Handy fragt jetzt noch einmal nach. Tippe auf „Aktualisieren“ und öffne Fulmio danach wieder.`}</Words>
				</UpdateScreen>
			);
		case 'failed':
			return (
				<UpdateScreen key={step} title={t`Das hat nicht geklappt`} onBack={leave}>
					<Words>{t`Fulmio läuft weiter wie bisher. Prüf deine Internetverbindung und den freien Speicher, dann versuch es noch einmal.`}</Words>
					<button type="button" className={bigButton} onClick={() => void own.start()}>
						<Icon name="arrows-clockwise" className="h-5 w-5" />
						{t`Nochmal versuchen`}
					</button>
					<a href={`${WEB_ORIGIN}/android`} target="_blank" rel="noopener noreferrer" className={quietLink}>
						{t`Stattdessen von der Webseite laden`}
					</a>
					{later}
				</UpdateScreen>
			);
	}
}

function Words({ children }: { children: ReactNode }) {
	return <p className="max-w-sm text-[#b9c0dd]">{children}</p>;
}

function Step({ number, children }: { number: number; children: ReactNode }) {
	return (
		<li className="flex gap-3">
			<span aria-hidden="true" className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-[#ffd43b] text-sm font-bold text-[#0c1033]">
				{number}
			</span>
			<div className="min-w-0 flex-1 pt-0.5">{children}</div>
		</li>
	);
}
