import { t } from '@lingui/core/macro';
import { WEB_ORIGIN } from '$lib/addresses';
import { appUpdate, leaveApp, updateLater, type AppUpdate } from '$lib/native/appVersion';
import { selfUpdater } from '$lib/native/selfUpdate';
import { held } from '$lib/pwa/appUpdate';
import { useStore } from '$lib/react/useStore';
import { SelfUpdate } from './SelfUpdate';
import { Icon } from './ui/Icon';
import { UpdateBar, updateButton } from './UpdateBar';
import { UpdateScreen } from './UpdateScreen';

/** There is a newer version of the app, see lib/native/appVersion.ts. Only in the apps. */
export function AppUpdateNotice() {
	const update = useStore(appUpdate);
	const own = useStore(selfUpdater);
	// Somebody is in a call or has something open that is not saved yet: it may be finished first
	const busy = useStore(held);
	if (own) return <SelfUpdate own={own} busy={busy} />;
	if (update?.must && !busy) return <TooOld update={update} />;

	return (
		<UpdateBar
			show={update !== null}
			text={update?.must ? t`Fulmio braucht ein Update` : t`Neue Version ist da`}
			onLater={update && !update.must ? () => updateLater(update) : undefined}
		>
			{update?.store && (
				<a href={update.store} target="_blank" rel="noopener noreferrer" className={updateButton}>
					<Icon name="download-simple" className="h-4 w-4" />
					{t({ message: 'Aktualisieren', context: 'get the new version of the app' })}
				</a>
			)}
		</UpdateBar>
	);
}

/** The server no longer understands this version, and only the store has another. */
function TooOld({ update: { installed, platform, store } }: { update: AppUpdate }) {
	return (
		<UpdateScreen title={t`Fulmio braucht ein Update`} onBack={() => void leaveApp()}>
			<p className="max-w-sm text-[#b9c0dd]">
				{t`Deine Version ${installed} passt nicht mehr zum Server. Hol dir die neue, deine Daten auf diesem Gerät bleiben dabei erhalten.`}
			</p>
			{store ? (
				<a href={store} target="_blank" rel="noopener noreferrer" className={`${updateButton} mt-2 min-h-12 px-6`}>
					<Icon name="download-simple" className="h-5 w-5" />
					{platform === 'ios' ? t`Zum App Store` : t`Zum Play Store`}
				</a>
			) : (
				<p className="max-w-sm font-medium">{platform === 'ios' ? t`Du findest sie im App Store.` : t`Du findest sie im Play Store.`}</p>
			)}
			<a href={WEB_ORIGIN} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center text-[#b9c0dd] underline underline-offset-4">
				{t`Solange im Browser weitermachen`}
			</a>
		</UpdateScreen>
	);
}
