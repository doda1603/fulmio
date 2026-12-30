import { t } from '@lingui/core/macro';
import { useActionState, useEffect, useRef, useState, type ReactNode } from 'react';
import { crewApi } from '$lib/crew/api';
import { amountOf, titleOf } from '$lib/crew/attached';
import { sizeLabel } from '$lib/crew/files';
import { gather } from '$lib/crew/gather';
import { thumbUrl } from '$lib/crew/images';
import { isRecording } from '$lib/crew/recording';
import { daysLeft, expiresAt, goesOn, KEEP_CHOICES, keepSentence, mayKeep, shorterNote } from '$lib/crew/keep';
import type { CrewView } from '$lib/crew/session';
import { momentLabel } from '$lib/crew/time';
import type { CrewChannel, StoredFile, StoredFiles } from '$lib/crew/types';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { SheetBody, SheetHeader } from '../ui/BottomSheet';
import { useCrew } from './context';
import { nameOf } from './Face';
import { FileLook, ProgressBar } from './Files';
import { attempt, channelTitle, press, Problem } from './parts';

/** A list that grows page by page. What is deleted falls out of it. */
function useStored<T extends StoredFiles>(key: string, fetch: (skip: number) => Promise<T>, wanted: (file: StoredFile) => boolean = () => true) {
	const { sealer, session } = useCrew();
	const open = (file: StoredFile) => sealer.openStored(session.getView().channels.find((c) => c.id === file.channel_id) ?? { id: file.channel_id, kind: 'direct', name: '' }, file);
	const load = (skip: number) => gather(fetch, open, wanted, skip);
	const first = useLoaded(key, async () => ({ key, page: await load(0) }));
	const [grown, setGrown] = useState<{ key: string; files: StoredFile[]; more: boolean; next: number } | null>(null);
	const [gone, setGone] = useState<ReadonlySet<string>>(new Set());
	const [problem, loadMore, busy] = useActionState(
		(_: string | null, skip: number) =>
			attempt(async () => {
				const { files, more, next } = await load(skip);
				setGrown((last) => ({ key, files: [...(last?.key === key ? last.files : []), ...files], more, next }));
			}),
		null
	);
	// The answer for the choice before must not stand under the new one
	const page = first.data?.key === key ? first.data.page : null;
	const later = grown?.key === key ? grown : null;
	const seen = new Set<string>();
	const loaded = [...(page?.files ?? []), ...(later?.files ?? [])];
	const files = loaded.filter((f) => !gone.has(f.id) && !seen.has(f.id) && seen.add(f.id));
	return {
		page,
		files,
		more: later?.more ?? page?.more ?? false,
		error: first.error ?? problem,
		busy,
		// What was deleted here is gone from the list of the server too
		grow: () => press(() => loadMore((later?.next ?? page?.next ?? 0) - loaded.filter((f) => gone.has(f.id)).length)),
		drop: (id: string) => setGone((last) => new Set(last).add(id))
	};
}

function More({ list }: { list: { more: boolean; busy: boolean; grow: () => void } }) {
	return list.more ? (
		<button type="button" className="cw-btn mt-3 w-full" data-kind="plain" disabled={list.busy} onClick={list.grow}>
			{t`Mehr laden`}
		</button>
	) : null;
}

/** Loads once it comes near the screen: a channel can have hundreds of them. */
function Small({ file }: { file: StoredFile }) {
	const node = useRef<HTMLSpanElement>(null);
	const [near, setNear] = useState(false);
	useEffect(() => {
		const observer = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '300px 0px' });
		observer.observe(node.current!);
		return () => observer.disconnect();
	}, []);
	const { data, error } = useLoaded(near ? file.id : '', async () => (near ? thumbUrl(file.channel_id, file) : null));
	return (
		<span ref={node} className="cw-small">
			{data && <img src={data} alt="" draggable={false} decoding="async" />}
			{error && <Icon name="image" className="h-5 w-5" label={t`Bild nicht geladen`} />}
		</span>
	);
}

function Thumb({ file, note, onOpen }: { file: StoredFile; note: string | null; onOpen: () => void }) {
	const { me, covered } = useCrew();
	return (
		<button type="button" className="cw-picture cw-thumb" aria-label={t`Bild von ${nameOf(file.uploader_name)}, ${momentLabel(file.created_at)}`} onClick={onOpen}>
			{covered.has(file.channel_id) && file.uploader_id !== me.id ? (
				<span className="cw-small" style={{ color: 'var(--cw-faint)' }}>
					<Icon name="eye-slash" className="h-6 w-6" label={t`Verdeckt`} />
				</span>
			) : (
				<Small file={file} />
			)}
			{note && <span className="cw-thumb-note">{note}</span>}
		</button>
	);
}

function StoredRow({ file, note, onOpen }: { file: StoredFile; note: string; onOpen: () => void }) {
	return (
		<li>
			<button type="button" className="cw-act !px-1 !py-1.5" onClick={onOpen}>
				{file.name ? (
					<FileLook name={file.lock ? t`Verschlüsselte Datei` : file.name} mime={file.mime} length_ms={file.length_ms} note={note} />
				) : (
					<>
						<span className="cw-file-icon overflow-hidden">{file.readable ? <Small file={file} /> : <Icon name="image" className="h-5 w-5" />}</span>
						<span className="grid min-w-0 flex-1 text-left leading-tight">
							<span className="text-sm font-semibold">{t`Bild`}</span>
							<span className="cw-label truncate font-normal">{note}</span>
						</span>
					</>
				)}
			</button>
		</li>
	);
}

function Chips<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void }) {
	return (
		<div className="flex flex-wrap gap-1.5" role="group" aria-label={label}>
			{options.map(([id, text]) => (
				<button key={id} type="button" className="cw-chip cw-pick" aria-pressed={id === value} onClick={() => onChange(id)}>
					{text}
				</button>
			))}
		</div>
	);
}

/** How long things stay here, and for those who may decide it the choice. */
function Keeping({ channel }: { channel: CrewChannel }) {
	const { session, me } = useCrew();
	const now = channel.keep_days ?? 0;
	const [choice, setChoice] = useState<number | null>(null);
	const kept = useLoaded(choice === null ? '' : channel.id, async () => (choice === null ? null : crewApi.kept(channel.id)));
	const [problem, save, busy] = useActionState(
		() =>
			attempt(async () => {
				await session.run((api) => api.setKeep(channel.id, choice!));
				setChoice(null);
			}),
		null
	);
	if (choice === null) {
		return (
			<div className="flex items-center gap-3">
				<p className="cw-note flex-1">{[keepSentence(now), mayKeep(channel) && channel.kind === 'direct' && t`Das könnt ihr beide ändern.`].filter(Boolean).join(' ')}</p>
				{mayKeep(channel) && (
					<button type="button" className="cw-btn" data-kind="plain" onClick={() => setChoice(now)}>
						{t`Ändern`}
					</button>
				)}
			</div>
		);
	}
	const shorter = choice > 0 && (now === 0 || choice < now) && kept.data ? shorterNote(kept.data, choice) : null;
	return (
		<div className="space-y-3 rounded-2xl border p-3.5" style={{ borderColor: 'var(--cw-line)' }}>
			<fieldset>
				<legend className="cw-label mb-2">{t`Wie lange bleibt das hier?`}</legend>
				<div className="flex flex-wrap gap-1.5">
					{KEEP_CHOICES.map(({ days, label }) => (
						<label key={days} className="cw-chip cw-pick">
							<input type="radio" name="keep" className="sr-only" checked={choice === days} onChange={() => setChoice(days)} />
							{label}
						</label>
					))}
				</div>
			</fieldset>
			<p className="cw-note">{choice === 0 ? t`Sie bleiben, bis sie jemand löscht.` : t`Danach werden sie für alle endgültig gelöscht. Der Text der Nachrichten bleibt.`}</p>
			{shorter && (
				<p className="cw-problem" role="status">
					{shorter}
				</p>
			)}
			<Problem text={problem ?? kept.error} />
			<div className="flex justify-end gap-2">
				<button type="button" className="cw-btn" data-kind="plain" onClick={() => setChoice(null)}>
					{t`Abbrechen`}
				</button>
				<button type="button" className="cw-btn" data-kind="main" disabled={busy || choice === now} onClick={() => press(save)}>
					{t`Speichern`}
				</button>
			</div>
		</div>
	);
}

/** Everything that was sent in a channel and is still there. */
export function ChannelFiles({ channel }: { channel: CrewChannel }) {
	const { open } = useCrew();
	const [what, setWhat] = useState<'pictures' | 'files' | 'recordings'>('pictures');
	const [order, setOrder] = useState<'new' | 'large'>('new');
	const list = useStored(
		`${channel.id}-${what}-${order}`,
		(skip) => crewApi.channelFiles(channel.id, what, order === 'large', skip),
		// What cannot be opened here stands with the files, somebody may want to delete it
		(file) => what === (file.lock ? 'files' : !file.name ? 'pictures' : isRecording(file) ? 'recordings' : 'files')
	);
	const show = (file: StoredFile) => open({ kind: 'stored', file, onGone: () => list.drop(file.id) });
	const left = (file: StoredFile) => daysLeft(expiresAt(channel, file.created_at));
	return (
		<>
			<SheetHeader title={t`Bilder und Dateien`} description={channelTitle(channel)} />
			<SheetBody>
				<Keeping channel={channel} />
				<div className="flex flex-wrap justify-between gap-2 pb-3 pt-4">
					<Chips label={t`Was?`} value={what} options={[['pictures', t`Bilder`], ['files', t`Dateien`], ['recordings', t`Sprachnachrichten`]]} onChange={setWhat} />
					<Chips label={t`Reihenfolge`} value={order} options={[['new', t`Neueste`], ['large', t`Größte`]]} onChange={setOrder} />
				</div>
				<div className="min-h-[40vh]">
					<Problem text={list.error} />
					{!list.page && !list.error && (
						<p className="cw-note" role="status">
							{t`Wird geladen…`}
						</p>
					)}
					{list.page && list.files.length === 0 && <p className="cw-note">{what === 'pictures' ? t`Hier liegen keine Bilder.` : what === 'files' ? t`Hier liegen keine Dateien.` : t`Hier liegen keine Sprachnachrichten.`}</p>}
					{what === 'pictures' ? (
						<div className="cw-thumbs">
							{list.files.map((file) => (
								<Thumb key={file.id} file={file} note={order === 'large' ? sizeLabel(file.size) : left(file)} onOpen={() => show(file)} />
							))}
						</div>
					) : (
						<ul>
							{list.files.map((file) => (
								<StoredRow key={file.id} file={file} note={[amountOf(file), nameOf(file.uploader_name), momentLabel(file.created_at), left(file)].filter(Boolean).join(' · ')} onOpen={() => show(file)} />
							))}
						</ul>
					)}
					<More list={list} />
				</div>
			</SheetBody>
		</>
	);
}

/** What this account has uploaded everywhere, the largest first. */
export function MyStorage({ view }: { view: CrewView }) {
	const { open } = useCrew();
	const [freed, setFreed] = useState(0);
	const list = useStored('mine', (skip) => crewApi.myFiles(skip));
	const channels = new Map(view.channels.map((c) => [c.id, c]));
	const where = (file: StoredFile) => {
		const channel = channels.get(file.channel_id);
		return channel ? channelTitle(channel) : t`Kanal, in dem du nicht mehr bist`;
	};
	const used = Math.max(0, (list.page?.used ?? 0) - freed);
	const limit = list.page?.limit ?? 0;
	return (
		<>
			<SheetHeader title={t`Mein Speicher`} description={t`Was du in Crew hochgeladen hast, das Größte zuerst`} />
			<SheetBody>
				<Problem text={list.error} />
				{!list.page && !list.error && (
					<p className="cw-note" role="status">
						{t`Wird geladen…`}
					</p>
				)}
				{list.page && (
					<div className="pb-4">
						<p>
							<span className="text-3xl font-extrabold" style={{ fontStretch: '92%' }}>
								{sizeLabel(used)}
							</span>
							<span className="cw-note">{` ${limit ? t({ message: `von ${sizeLabel(limit)}`, context: 'limit' }) : t`belegt`}`}</span>
						</p>
						{limit > 0 && (
							<div className="pt-2">
								<ProgressBar part={Math.min(1, used / limit)} label={t`Belegter Speicher`} />
							</div>
						)}
					</div>
				)}
				{list.page && list.files.length === 0 && <p className="cw-note">{t`Hier liegt noch nichts von dir.`}</p>}
				<ul>
					{list.files.map((file) => {
						const left = daysLeft(expiresAt(channels.get(file.channel_id), file.created_at));
						return (
							<StoredRow
								key={file.id}
								file={file}
								note={[amountOf(file), where(file), momentLabel(file.created_at), left].filter(Boolean).join(' · ')}
								onOpen={() =>
									open({
										kind: 'stored',
										file,
										waits: true,
										onGone: () => {
											list.drop(file.id);
											setFreed((n) => n + file.size);
										}
									})
								}
							/>
						);
					})}
				</ul>
				<More list={list} />
			</SheetBody>
		</>
	);
}

/** Below an attachment that was opened from a list: where it comes from, and the way to get rid of it. */
export function StoredActions({ file, channel, onGone, onClose }: { file: StoredFile; channel: CrewChannel | undefined; onGone: () => void; onClose: () => void }) {
	const { me, goTo } = useCrew();
	const [asking, setAsking] = useState(false);
	const [problem, remove, busy] = useActionState(
		() =>
			attempt(async () => {
				await crewApi.removeFile(file.id, file.wordless);
				onGone();
				onClose();
			}),
		null
	);
	const may = file.uploader_id === me.id || !!channel?.manages;
	return (
		<div className="pt-3">
			<p className="cw-note">{[t`Von ${nameOf(file.uploader_name)}, ${momentLabel(file.created_at)}.`, goesOn(expiresAt(channel, file.created_at))].filter(Boolean).join(' ')}</p>
			{asking ? (
				<div className="mt-3 space-y-3">
					<p className="font-semibold">{file.length_ms ? t`Sprachnachricht für alle löschen? Das lässt sich nicht zurücknehmen.` : file.name ? t`Datei für alle löschen? Das lässt sich nicht zurücknehmen.` : t`Bild für alle löschen? Das lässt sich nicht zurücknehmen.`}</p>
					<Problem text={problem} />
					<div className="flex justify-end gap-2">
						<button type="button" className="cw-btn" data-kind="plain" onClick={() => setAsking(false)}>
							{t`Abbrechen`}
						</button>
						<button type="button" className="cw-btn" data-kind="danger" disabled={busy} onClick={() => press(remove)}>
							{t`Löschen`}
						</button>
					</div>
				</div>
			) : (
				<div className="mt-1">
					{file.readable && channel && (
						<button type="button" className="cw-act !px-1" onClick={() => void goTo(file.channel_id, file.message_id)}>
							<Icon name="chat-circle-dots" />
							{t`Zur Nachricht`}
						</button>
					)}
					{may && (
						<button type="button" className="cw-act !px-1" onClick={() => setAsking(true)}>
							<Icon name="trash" />
							{t`Löschen`}
						</button>
					)}
				</div>
			)}
		</div>
	);
}

/** It counts for this account, but lies in a channel it may not read any more, or was encrypted with keys this device does not have. */
export function LeftBehind({ file, children }: { file: StoredFile; children: ReactNode }) {
	return (
		<>
			<SheetHeader title={file.lock ? t`Verschlüsselte Datei` : titleOf(file) || t`Bild`} description={amountOf(file)} />
			<SheetBody>
				<p className="cw-note">{file.readable ? t`Dieses Gerät hat den Schlüssel dafür nicht, ansehen geht deshalb nicht. Löschen kannst du es trotzdem.` : t`Der Kanal ist für dich nicht mehr offen, ansehen geht deshalb nicht. Löschen kannst du es trotzdem.`}</p>
				{children}
			</SheetBody>
		</>
	);
}
