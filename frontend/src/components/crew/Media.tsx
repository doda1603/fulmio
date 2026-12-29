import { t } from '@lingui/core/macro';
import { useActionState, useId, useState } from 'react';
import { BEST, isAbove, limitsIn, PARTS, stepLabel, STEPS, tighter, type Media, type MediaPart } from '$lib/crew/media';
import { CAMERA_TOTAL, canShare, SCREEN_TOTAL } from '$lib/crew/pictures';
import type { Sent } from '$lib/crew/quality';
import type { CrewView } from '$lib/crew/session';
import type { CrewChannel, CrewServer } from '$lib/crew/types';
import { submitTo } from '$lib/react/submitTo';
import { useStore } from '$lib/react/useStore';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { useCall, useCrew } from './context';
import { attempt, Problem } from './parts';

const TITLES: Record<MediaPart, string> = { voice: t`Stimme`, camera: t`Kamera`, screen: t`Bildschirm`, frames: t`Bilder je Sekunde beim Teilen` };

interface StepsProps {
	title: string;
	options: readonly { value: number; label: string; disabled?: boolean }[];
	value: number;
	note?: string;
	onChange: (value: number) => void;
}

function Steps({ title, options, value, note, onChange }: StepsProps) {
	const name = useId();
	return (
		<fieldset>
			<legend className="mb-2 font-semibold">{title}</legend>
			<div className="cw-seg">
				{options.map((option) => (
					<label key={option.value}>
						<input type="radio" name={name} checked={value === option.value} disabled={option.disabled} onChange={() => onChange(option.value)} />
						{option.label}
					</label>
				))}
			</div>
			{note && <p className="cw-note mt-1.5">{note}</p>}
		</fieldset>
	);
}

const stepsOf = (part: MediaPart, limit = 0) => STEPS[part].map((step) => ({ value: step, label: stepLabel(part, step), disabled: isAbove(step, limit) }));

const sentText = ({ width, height, frames }: Sent) => t`Geht gerade mit ${width} × ${height} und ${frames} Bildern hinaus.`;
const inMbit = (bits: number) => Math.round(bits / 1_000_000);

/** What this device sends. Counts at once, also while a conversation is going on. */
export function MediaSheet({ view }: { view: CrewView }) {
	const { wish: store } = useCrew();
	const wish = useStore(store);
	const { channel, sending } = useCall();
	// In a conversation it is about its channel, before one about the channel somebody looks at
	const here = view.channels.find((c) => c.id === (channel ?? view.openId));
	const limits = here?.kind === 'voice' ? limitsIn(view.servers, here) : BEST;
	const shares = canShare();

	function note(part: MediaPart): string | undefined {
		const held = isAbove(wish[part], limits[part]) && t`In ${here!.name} gehen höchstens ${stepLabel(part, limits[part])}.`;
		const sent = (part === 'camera' || part === 'screen') && sending[part];
		return [held, sent && sentText(sent)].filter(Boolean).join(' ') || undefined;
	}

	return (
		<>
			<SheetHeader title={t`Ton und Bild`} description={t`Was von diesem Gerät hinausgeht, in allen Gesprächen`} />
			<SheetBody>
				<div className="space-y-6 pt-2">
					{PARTS.filter((part) => shares || part === 'voice' || part === 'camera').map((part) => (
						<Steps key={part} title={TITLES[part]} options={stepsOf(part)} value={wish[part]} note={note(part)} onChange={(step) => store.change({ [part]: step })} />
					))}
					{shares && (
						<Steps
							title={t`Was ist beim Teilen wichtiger?`}
							options={[
								{ value: 0, label: t`Scharfe Schrift` },
								{ value: 1, label: t`Flüssige Bewegung` }
							]}
							value={wish.smooth ? 1 : 0}
							note={wish.smooth ? t`Für Spiele und Filme. Reicht die Leitung nicht, wird das Bild kleiner.` : t`Für Texte und Programme. Reicht die Leitung nicht, kommen weniger Bilder.`}
							onChange={(smooth) => store.change({ smooth: smooth === 1 })}
						/>
					)}
					<p className="cw-note">
						{shares
							? t`Dein Gerät schickt sein Bild an jeden einzeln. Je mehr Leute zusehen, desto kleiner wird es deshalb: Zusammen gehen höchstens ${inMbit(CAMERA_TOTAL)} Mbit/s für die Kamera hinaus und ${inMbit(SCREEN_TOTAL)} für den Bildschirm. Ist dein Netz schwächer, passt es sich von selbst an.`
							: t`Dein Gerät schickt sein Bild an jeden einzeln. Je mehr Leute zusehen, desto kleiner wird es deshalb: Zusammen gehen höchstens ${inMbit(CAMERA_TOTAL)} Mbit/s für die Kamera hinaus. Ist dein Netz schwächer, passt es sich von selbst an.`}
					</p>
				</div>
			</SheetBody>
		</>
	);
}

interface LimitsProps {
	/** What is allowed anyway, nothing here can go beyond it */
	outer?: Media;
	media: Media | undefined;
	onSave: (media: Media) => Promise<unknown>;
	onClose: () => void;
}

function Limits({ outer = BEST, media = BEST, onSave, onClose }: LimitsProps) {
	const [chosen, setChosen] = useState(media);
	const shown = tighter(outer, chosen);
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				await onSave(chosen);
				onClose();
			}),
		null
	);
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(save)}>
			<SheetBody>
				<div className="space-y-6 pt-2">
					{PARTS.map((part) => (
						<Steps
							key={part}
							title={TITLES[part]}
							options={stepsOf(part, outer[part])}
							value={shown[part]}
							// The limit of the server itself is none of the channel: it goes along when the server changes
							onChange={(step) => setChosen((last) => ({ ...last, [part]: step === outer[part] ? 0 : step }))}
						/>
					))}
					<Problem text={problem} />
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="submit" className="cw-btn" data-kind="main" disabled={busy}>
					{t`Speichern`}
				</button>
			</SheetFooter>
		</form>
	);
}

export function ServerMedia({ server, onClose }: { server: CrewServer; onClose: () => void }) {
	const { session } = useCrew();
	return (
		<>
			<SheetHeader title={t`Ton und Bild`} description={t`Obergrenzen für alle Sprachkanäle auf ${server.name}. Niedriger stellt es jeder für sich ein, höher geht es nicht.`} />
			<Limits media={server.media} onSave={(media) => session.run((api) => api.setServerMedia(server.id, media))} onClose={onClose} />
		</>
	);
}

export function ChannelMedia({ channel, server, onClose }: { channel: CrewChannel; server: CrewServer | undefined; onClose: () => void }) {
	const { session } = useCrew();
	return (
		<>
			<SheetHeader title={t`Ton und Bild`} description={t`Obergrenzen für ${channel.name}. Mehr, als der Server erlaubt, geht hier nicht.`} />
			<Limits outer={server?.media} media={channel.media} onSave={(media) => session.run((api) => api.setChannelMedia(channel.id, media))} onClose={onClose} />
		</>
	);
}
