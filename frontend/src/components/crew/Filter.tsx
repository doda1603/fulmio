import { t } from '@lingui/core/macro';
import { useActionState, useOptimistic, useState } from 'react';
import { VEILED, type CrewFilter } from '$lib/crew/filter';
import type { CrewView } from '$lib/crew/session';
import type { CrewChannel, CrewServer } from '$lib/crew/types';
import { submitTo } from '$lib/react/submitTo';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { Toggle } from './AgentFields';
import { useCrew } from './context';
import { attempt, press, Problem } from './parts';

const PICTURES: { value: CrewFilter['pictures']; title: string; note: string }[] = [
	{ value: 'strangers', title: t`Von Fremden verdecken`, note: t`In Direktnachrichten mit Leuten, mit denen du keinen Server teilst.` },
	{ value: 'all', title: t`Alle verdecken`, note: t`Überall, bis du sie antippst.` },
	{ value: 'none', title: t`Nie verdecken`, note: t`Bilder sind immer gleich zu sehen.` }
];

/** Stands in for what somebody may not want to see */
export function Hidden({ text, onShow }: { text: string; onShow: () => void }) {
	return (
		<p className="cw-note flex flex-wrap items-baseline gap-x-2 italic">
			{text}
			<button type="button" className="min-h-8 font-semibold not-italic underline underline-offset-2" onClick={onShow}>
				{t`Anzeigen`}
			</button>
		</p>
	);
}

/** What this account does not want to see. Every change counts at once. */
export function FilterSheet({ view }: { view: CrewView }) {
	const { session } = useCrew();
	const [filter, show] = useOptimistic(view.filter);
	const [problem, save] = useActionState((_: string | null, next: CrewFilter) => {
		show(next);
		return attempt(() => session.run((api) => api.setFilter(next)));
	}, null);
	const change = (part: Partial<CrewFilter>) => press(() => save({ ...filter, ...part }));
	return (
		<>
			<SheetHeader title={t`Filter`} description={t`Was du nicht ungefragt sehen willst. Gilt auf allen deinen Geräten.`} />
			<SheetBody>
				<div className="space-y-6 pt-2">
					<Toggle title={t`Anstößige Texte verdecken`} note={t`Hass, harte Beleidigungen, Sexuelles und Aufrufe zu Gewalt. Ein Tipp zeigt sie trotzdem.`} on={filter.texts} onChange={(texts) => change({ texts })} />
					<fieldset className="space-y-2">
						<legend className="mb-2 font-semibold">{t`Bilder von anderen`}</legend>
						{PICTURES.map(({ value, title, note }) => (
							<label key={value} className="cw-choice">
								<input type="radio" name="pictures" checked={filter.pictures === value} onChange={() => change({ pictures: value })} />
								<span>
									<span className="block font-semibold">{title}</span>
									<span className="cw-note block">{note}</span>
								</span>
							</label>
						))}
					</fieldset>
					<Problem text={problem} />
					<p className="cw-note">
						{t`Texte prüft der Server der App selbst, verschlüsselte dein Gerät. Sie gehen dafür an niemanden sonst. Der Filter kennt Wörter, nicht, was gemeint ist: Manches übersieht er, manches Harmlose verdeckt er. Was dich stört, kannst du melden.`}
					</p>
				</div>
			</SheetBody>
		</>
	);
}

/** What the owner accepts on their server */
export function ServerFilter({ server, onClose }: { server: CrewServer; onClose: () => void }) {
	const { session } = useCrew();
	const [strict, setStrict] = useState(!!server.strict);
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run((api) => api.setServerFilter(server.id, strict));
				onClose();
			}),
		null
	);
	const options = [
		{ value: false, title: t`Verdecken`, note: t`Die Nachricht kommt an, lesen kann sie, wer sie antippt. Wer seinen eigenen Filter ausschaltet, sieht sie gleich.` },
		{ value: true, title: t`Nicht zulassen`, note: t`Sie wird gar nicht erst abgeschickt, und die App sagt, an welchem Wort es liegt. Antworten von Agenten werden weiter nur verdeckt.` }
	];
	return (
		<form className="flex min-h-0 flex-col" onSubmit={submitTo(save)}>
			<SheetHeader title={t`Filter`} description={t`Was mit anstößigen Texten auf ${server.name} passiert: Hass, harte Beleidigungen, Sexuelles, Aufrufe zu Gewalt`} />
			<SheetBody>
				<fieldset className="space-y-2">
					<legend className="sr-only">{t`Anstößige Texte`}</legend>
					{options.map((option) => (
						<label key={option.title} className="cw-choice">
							<input type="radio" name="strict" checked={strict === option.value} onChange={() => setStrict(option.value)} />
							<span>
								<span className="block font-semibold">{option.title}</span>
								<span className="cw-note block">{option.note}</span>
							</span>
						</label>
					))}
				</fieldset>
				<div className="mt-3">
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

/** In the details of a channel: its pictures can be told apart from all others, in both directions. */
export function PicturesButton({ channel }: { channel: CrewChannel }) {
	const { session, covered } = useCrew();
	const shown = !!channel.show_pictures;
	const [problem, turn, busy] = useActionState(() => attempt(() => session.run((api) => api.showPictures(channel.id, !shown))), null);
	if (!shown && !covered.has(channel.id)) return null;
	return (
		<>
			<button type="button" className="cw-act" disabled={busy} onClick={() => press(turn)}>
				<Icon name={shown ? 'eye-slash' : 'eye'} />
				<span className="py-2 text-left">
					<span className="block">{shown ? t`Bilder wieder verdecken` : t`Bilder hier immer zeigen`}</span>
					<span className="cw-label block font-normal">{shown ? t`Dann gilt hier wieder dein Filter` : t`Dein Filter verdeckt sie, bis du sie antippst`}</span>
				</span>
			</button>
			<Problem text={problem} />
		</>
	);
}

/** The text of a quote or a hit, unless the filter has something against it */
export function useVeil() {
	const { filter, me } = useCrew();
	return (what: { veiled?: boolean; author_name: string }) => (what.veiled && filter.texts && what.author_name !== me.name ? VEILED : null);
}
