import { t } from '@lingui/core/macro';
import { useEffect, useRef } from 'react';
import { WEB_ORIGIN } from '$lib/addresses';
import { appUpdate, leaveApp, updateLater, type AppUpdate } from '$lib/native/appVersion';
import { held } from '$lib/pwa/appUpdate';
import { useBackClose } from '$lib/react/useBackClose';
import { useStore } from '$lib/react/useStore';
import { Icon } from './ui/Icon';
import { UpdateBar, updateButton } from './UpdateBar';

/** The store has a newer version of the app, see lib/native/appVersion.ts. Only in the apps. */
export function AppUpdateNotice() {
	const update = useStore(appUpdate);
	// Somebody is in a call or has something open that is not saved yet: it may be finished first
	const busy = useStore(held);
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

/** Covers everything, the server no longer understands this version. What is stored on the device stays there. */
function TooOld({ update: { installed, platform, store } }: { update: AppUpdate }) {
	const dialog = useRef<HTMLDialogElement>(null);
	useEffect(() => {
		const element = dialog.current!;
		element.showModal();
		return () => element.close();
	}, []);
	useBackClose(true, () => void leaveApp());

	return (
		<dialog
			ref={dialog}
			// Chrome lets a page object to Escape only once, the second time the dialog closes all the same
			onCancel={(event) => event.preventDefault()}
			onClose={({ currentTarget }) => currentTarget.isConnected && !currentTarget.open && currentTarget.showModal()}
			aria-labelledby="too-old-title"
			className="fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none flex-col items-center justify-center gap-4 overflow-y-auto bg-[#070a1c] p-6 text-center text-white open:flex"
		>
			<img src="/icon-192.png" alt="" width="72" height="72" className="rounded-[19px]" />
			<h1 id="too-old-title" className="mt-2 text-2xl font-bold">{t`Fulmio braucht ein Update`}</h1>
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
		</dialog>
	);
}
