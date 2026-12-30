import { t } from '@lingui/core/macro';
import { useDeferredValue, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { crewApi } from '$lib/crew/api';
import { imageUrl } from '$lib/crew/images';
import { VEILED } from '$lib/crew/filter';
import { createSealedSearch, mergeHits } from '$lib/crew/sealedSearch';
import type { CrewView } from '$lib/crew/session';
import { momentLabel } from '$lib/crew/time';
import type { CrewImage } from '$lib/crew/types';
import { loadFilter } from '$lib/crew/words';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { SheetBody, SheetHeader } from '../ui/BottomSheet';
import { useCrew } from './context';
import { useVeil } from './Filter';
import { nameOf } from './Face';
import { FileName } from './Files';
import { focusWithMouse, fullTitle, Problem } from './parts';

export function Search({ view }: { view: CrewView }) {
	const { goTo, sealer } = useCrew();
	const veil = useVeil();
	const [text, setText] = useState('');
	/** Encrypted conversations, as they were when the sheet opened */
	const [sealed] = useState(() => createSealedSearch({ load: crewApi.sealed, read: sealer.openLine, filter: loadFilter }, view.channels));
	const own = useSyncExternalStore(sealed.subscribe, sealed.getView);
	const wanted = useDeferredValue(text.trim());
	const enough = wanted.length >= 2;
	const { data, pending, error } = useLoaded(enough ? wanted : '', async () => {
		if (!enough) return null;
		// Not with every letter
		await new Promise((done) => setTimeout(done, 200));
		return crewApi.search(wanted);
	});
	useEffect(() => {
		sealed.look(wanted);
		return sealed.stop;
	}, [sealed, wanted]);
	const hits = enough ? mergeHits(data ?? [], own.hits) : [];
	const channels = new Map(view.channels.map((c) => [c.id, fullTitle(c)]));
	const hasSealed = view.channels.some((c) => c.kind === 'direct' && c.sealed);

	return (
		<>
			<SheetHeader title={t`Suchen`} description={t`Nachrichten und Dateinamen in allen Kanälen, in denen du dabei bist`} />
			<SheetBody>
				<input ref={focusWithMouse} className="cw-input" type="search" aria-label={t`Suchbegriff`} placeholder={t`Wort oder Satzteil`} value={text} onChange={(event) => setText(event.target.value)} />
				<div className="min-h-[40vh] pt-3" role="status">
					<Problem text={enough ? error : null} />
					{enough && !pending && data && hits.length === 0 && !own.busy && <p className="cw-note">{t`Nichts gefunden zu „${wanted}“.`}</p>}
					{enough &&
						hits.map((hit) => (
							<button key={hit.id} type="button" className="cw-act !block !py-2 text-left" onClick={() => void goTo(hit.channel_id, hit.id)}>
								<span className="cw-label block">{`${channels.get(hit.channel_id) ?? ''} · ${nameOf(hit.author_name)} · ${momentLabel(hit.created_at)}`}</span>
								{veil(hit) && <span className="cw-note italic">{VEILED}</span>}
								{!veil(hit) && hit.file && (
									<span className="flex items-center gap-1.5 text-[0.9375rem] font-semibold">
										<Icon name="paperclip" className="h-4 w-4" />
										<FileName name={hit.file} />
									</span>
								)}
								{!veil(hit) && (hit.body || !hit.file) && <span className="line-clamp-2 text-[0.9375rem] font-normal">{hit.body || t`Bild`}</span>}
							</button>
						))}
					{enough && own.busy && <p className="cw-note pt-2">{t`Verschlüsselte Unterhaltungen werden auf deinem Gerät durchsucht…`}</p>}
					{!enough && hasSealed && <p className="cw-note">{t`Verschlüsselte Unterhaltungen durchsucht dein Gerät selbst. Das Suchwort geht trotzdem an den Server, denn er durchsucht alles andere.`}</p>}
					{enough && own.failed && <p className="cw-note pt-2">{t`Nicht alle verschlüsselten Unterhaltungen ließen sich durchsuchen.`}</p>}
				</div>
			</SheetBody>
		</>
	);
}

export function LargeImage({ channelId, image, reported, children }: { channelId: string; image: Pick<CrewImage, 'id' | 'key' | 'size'>; reported?: boolean; children: ReactNode }) {
	const { data, error } = useLoaded(image.id, () => imageUrl(channelId, image, reported));
	return (
		<>
			<SheetHeader title={t`Bild`} />
			<SheetBody>
				<Problem text={error} />
				{data && <img src={data} alt="" className="mx-auto max-h-[min(70vh,calc(100dvh-9rem))] w-auto max-w-full rounded-xl" style={{ touchAction: 'pinch-zoom' }} />}
				{children}
			</SheetBody>
		</>
	);
}
