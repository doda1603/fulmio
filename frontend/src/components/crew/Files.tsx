import { t } from '@lingui/core/macro';
import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { installPlatform } from '$lib/authForm';
import { problemOf } from '$lib/crew/api';
import { loadAttachment } from '$lib/crew/attachments';
import { amountOf, titleOf } from '$lib/crew/attached';
import { iconOf, isRisky, shownAs, sizeLabel, splitName } from '$lib/crew/files';
import { goesOn } from '$lib/crew/keep';
import type { CrewFile, GoneWhy } from '$lib/crew/types';
import { inApp } from '$lib/native/shell';
import { useMediaQuery } from '$lib/react/useMediaQuery';
import { Icon } from '../ui/Icon';
import { SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { useCrew } from './context';
import { Problem } from './parts';

/** Name that gives way in the middle: what a file is stands at its end. */
export function FileName({ name }: { name: string }) {
	const { base, ending } = splitName(name);
	return (
		<span className="flex min-w-0" title={name}>
			<span className="truncate">{base}</span>
			<span className="shrink-0">{ending}</span>
		</span>
	);
}

/** How a file looks, whether it is sent, on its way or only chosen. */
export function FileLook({ name, mime = '', length_ms, note, children }: { name: string; mime?: string; length_ms?: number; note: string; children?: ReactNode }) {
	return (
		<>
			<span className="cw-file-icon">
				<Icon name={iconOf({ name, mime, length_ms })} className="h-5 w-5" />
			</span>
			<span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)] text-left leading-tight">
				<span className="text-sm font-semibold">
					<FileName name={titleOf({ name, length_ms })} />
				</span>
				<span className="cw-label font-normal">{note}</span>
			</span>
			{children}
		</>
	);
}

export function FileButton({ file, onOpen }: { file: CrewFile; onOpen: () => void }) {
	return (
		<button type="button" className="cw-file" aria-label={t`Datei ${file.name}, ${sizeLabel(file.size)}`} onClick={onOpen}>
			<FileLook name={file.name} mime={file.mime} note={sizeLabel(file.size)} />
		</button>
	);
}

const GONE: Record<GoneWhy, string> = { expired: t`abgelaufen`, removed: t`gelöscht` };

/** Where something was that the channel did not keep, or that somebody has taken out of the message */
export function Gone({ what, why, picture = false }: { what: string; why: GoneWhy; picture?: boolean }) {
	return (
		<span className="cw-gone">
			<Icon name={why === 'expired' ? 'clock-countdown' : picture ? 'image' : 'file'} className="h-4 w-4" />
			<span className="flex min-w-0 gap-1">
				<FileName name={what} />
				<span className="shrink-0">{GONE[why]}</span>
			</span>
		</span>
	);
}

/** In a channel that does not keep things for good */
export function GoesOn({ until }: { until: Date | null }) {
	const text = goesOn(until);
	return text ? <p className="cw-note pt-3">{text}</p> : null;
}

export function ProgressBar({ part, label }: { part: number; label: string }) {
	return (
		<span className="cw-progress" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(part * 100)}>
			<span style={{ width: `${part * 100}%` }} />
		</span>
	);
}

/** A tab that has just been opened still reads from the copy */
const FORGET_MS = 60_000;

/** The file in memory, loaded while the sheet is open and it is wanted. Closing it stops the download. */
function useFile(file: CrewFile, reported: boolean, wanted: boolean) {
	const [state, setState] = useState<{ blob: Blob; url: string } | null>(null);
	const [part, setPart] = useState(0);
	const [problem, setProblem] = useState<string | null>(null);
	const load = useEffectEvent((signal: AbortSignal) => loadAttachment(file, reported, setPart, signal));
	useEffect(() => {
		if (!wanted) return;
		const stop = new AbortController();
		let url = '';
		load(stop.signal).then(
			(blob) => {
				if (stop.signal.aborted) return;
				url = URL.createObjectURL(blob);
				setState({ blob, url });
			},
			(error) => !stop.signal.aborted && setProblem(problemOf(error))
		);
		return () => {
			stop.abort();
			if (url) setTimeout(() => URL.revokeObjectURL(url), FORGET_MS);
		};
	}, [file.id, wanted]);
	return { state, part, problem };
}

interface FileSheetProps {
	file: CrewFile;
	/** The superadmin looks at it because of a report */
	reported?: boolean;
	/** Loads only when somebody asks for it: a large file is not downloaded just to be deleted */
	waits?: boolean;
	children: ReactNode;
}

export function FileSheet({ file, reported = false, waits = false, children }: FileSheetProps) {
	const { complain } = useCrew();
	const [wanted, setWanted] = useState(!waits);
	const { state, part, problem } = useFile(file, reported, wanted);
	const touch = useMediaQuery('(hover: none)');
	const installed = useMediaQuery('(display-mode: standalone)') || inApp;
	// Of an encrypted one only its content says whether it is a PDF
	const { kind } = shownAs(file.key ? { ...file, mime: state?.blob.type ?? '' } : file);
	const handed = state && new File([state.blob], file.name, { type: state.blob.type });
	// On phones the system knows best where a file belongs
	const shares = (touch || inApp) && !!handed && !!navigator.canShare?.({ files: [handed] });

	async function share() {
		await navigator.share({ files: [handed!] }).catch((error: Error) => {
			if (error.name !== 'AbortError') complain(t`Die Datei ließ sich nicht weitergeben.`);
		});
	}

	return (
		<>
			<SheetHeader title={titleOf(file)} description={amountOf(file)} />
			<SheetBody>
				{state && kind === 'video' && (
					// eslint-disable-next-line jsx-a11y/media-has-caption -- sent by a person, there are no captions for it
					<video className="mx-auto max-h-[55vh] max-w-full rounded-xl" src={state.url} controls playsInline />
				)}
				{state && kind === 'audio' && (
					// eslint-disable-next-line jsx-a11y/media-has-caption -- as above
					<audio className="w-full" src={state.url} controls />
				)}
				{wanted && !state && !problem && (
					<div className="space-y-2 py-2">
						<ProgressBar part={part} label={t`Datei wird geladen`} />
						<p className="cw-note">{t`${sizeLabel(part * file.size)} von ${sizeLabel(file.size)}`}</p>
					</div>
				)}
				{isRisky(file.name) && (
					<p className="cw-note flex gap-2 pt-2">
						<Icon name="warning" className="mt-0.5 h-4 w-4" />
						{t`Solche Dateien führen beim Öffnen etwas aus. Öffne sie nur, wenn du weißt, was es ist.`}
					</p>
				)}
				<Problem text={problem} />
				{children}
			</SheetBody>
			{!wanted && (
				<SheetFooter>
					<button type="button" className="cw-btn" data-kind="plain" onClick={() => setWanted(true)}>
						<Icon name="download-simple" className="h-4 w-4" />
						{t`Laden`}
					</button>
				</SheetFooter>
			)}
			{state && (
				<SheetFooter>
					{/* An installed app on an iPhone has no tab to open it in, sharing shows a preview there. The apps have none at all. */}
					{kind === 'pdf' && !(installed && (inApp || installPlatform(navigator.userAgent, navigator.maxTouchPoints) === 'ios')) && (
						<a className="cw-btn" data-kind="plain" href={state.url} target="_blank" rel="noreferrer">
							<Icon name="arrow-square-out" className="h-4 w-4" />
							{t`Ansehen`}
						</a>
					)}
					{shares ? (
						<button type="button" className="cw-btn" data-kind="main" onClick={() => void share()}>
							<Icon name="export" className="h-4 w-4" />
							{t`Sichern oder teilen`}
						</button>
					) : (
						<a className="cw-btn" data-kind="main" href={state.url} download={file.name}>
							<Icon name="download-simple" className="h-4 w-4" />
							{t`Sichern`}
						</a>
					)}
				</SheetFooter>
			)}
		</>
	);
}
