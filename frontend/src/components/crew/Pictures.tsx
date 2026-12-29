import { t } from '@lingui/core/macro';
import { useState, type MouseEvent } from 'react';
import type { CallPerson } from '$lib/crew/call';
import { LEVEL_WORDS } from '$lib/crew/quality';
import { allOf, mainTile, tilesOf, tileWidth, type Tile } from '$lib/crew/tiles';
import { useSize } from '$lib/react/useSize';
import { Icon } from '../ui/Icon';
import { Bars } from './Connection';
import { useCall, useCrew } from './context';
import { Face } from './Face';

const GAP = 8;

/** Always silent: the sound has its own way, see sound.ts. */
function Video({ stream, mirrored }: { stream: MediaStream; mirrored: boolean }) {
	/** Taken with a phone held upright */
	const [tall, setTall] = useState(false);
	const measure = (video: HTMLVideoElement) => setTall(video.videoHeight > video.videoWidth);
	function show(node: HTMLVideoElement | null) {
		if (!node) return;
		node.srcObject = stream;
		void node.play().catch(() => {});
		return () => {
			node.srcObject = null;
		};
	}
	// Leaving the full screen of an iPhone pauses it
	return (
		<video
			ref={show}
			autoPlay
			muted
			playsInline
			data-mirrored={mirrored || undefined}
			data-tall={tall || undefined}
			onLoadedMetadata={(event) => measure(event.currentTarget)}
			onResize={(event) => measure(event.currentTarget)}
			onPause={(event) => event.currentTarget.srcObject && void event.currentTarget.play().catch(() => {})}
		/>
	);
}

function fullscreen(event: MouseEvent) {
	const tile = event.currentTarget.closest('.cw-tile')!;
	if (document.fullscreenElement) void document.exitFullscreen();
	else if (tile.requestFullscreen) void tile.requestFullscreen().catch(() => {});
	// iPhones only fill the screen with a video, not with a part of the page
	else (tile.querySelector('video') as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null)?.webkitEnterFullscreen?.();
}

function PictureTile({ tile, width, large, onChoose }: { tile: Tile; width?: number; large?: boolean; onChoose: () => void }) {
	const { call } = useCrew();
	const { facing } = useCall();
	const { person, kind, stream } = tile;
	const name = person.me ? t`Du` : person.username;
	const title = kind === 'screen' ? t`Bildschirm von ${name}` : name;
	return (
		<li
			className="cw-tile"
			style={width ? { width } : undefined}
			data-kind={kind}
			data-large={large || undefined}
			data-speaking={(kind === 'camera' && person.speaking) || undefined}
			data-link={person.link}
		>
			{stream ? <Video stream={stream} mirrored={person.me && facing === 'user'} /> : <Face id={person.user_id} name={person.username} size={large ? 96 : 52} />}
			<button type="button" className="cw-tile-tap" aria-label={large ? t`Alle gleich groß zeigen` : t`${title} groß zeigen`} onClick={onChoose} />
			<span className="cw-tile-name">
				{kind === 'screen' ? <Icon name="monitor-arrow-up" className="h-3.5 w-3.5" /> : person.muted && <Icon name="microphone-slash" className="h-3.5 w-3.5" label={t`Stumm`} />}
				<span className="truncate">{title}</span>
				{kind === 'camera' && person.quality && <Bars level={person.quality.level} label={t`Verbindung ${LEVEL_WORDS[person.quality.level]}`} />}
				{person.link !== 'on' && <span className="font-normal">{person.link === 'lost' ? t`kein Ton` : t`verbindet…`}</span>}
			</span>
			{stream && (
				<span className="cw-tile-tools">
					{person.me && kind === 'camera' && (
						<button type="button" className="cw-only-coarse" aria-label={t`Andere Kamera nehmen`} data-tip={t`Andere Kamera nehmen`} onClick={() => void call.flip()}>
							<Icon name="camera-rotate" />
						</button>
					)}
					{!person.me && (
						<button type="button" aria-label={t`${title} im Vollbild`} data-tip={t`Vollbild`} onClick={fullscreen}>
							<Icon name="corners-out" />
						</button>
					)}
				</span>
			)}
		</li>
	);
}

/** Cameras and shared screens of a conversation. A tap makes one of them large, the others then stand below it. */
export function Pictures({ people }: { people: readonly CallPerson[] }) {
	const [choice, setChoice] = useState<string | null>(null);
	const [space, { width, height }] = useSize();
	const tiles = tilesOf(people);
	const main = mainTile(tiles, choice);
	const rest = tiles.filter((t) => t !== main);
	const each = tileWidth(tiles.length, width, height, GAP);
	return (
		<div className="cw-show" ref={space}>
			{main ? (
				<>
					<ul className="cw-show-main">
						<PictureTile key={main.key} tile={main} large onChoose={() => setChoice(allOf(tiles))} />
					</ul>
					{rest.length > 0 && (
						<ul className="cw-show-strip">
							{rest.map((tile) => (
								<PictureTile key={tile.key} tile={tile} onChoose={() => setChoice(tile.key)} />
							))}
						</ul>
					)}
				</>
			) : (
				<ul className="cw-show-all" style={{ gap: GAP }}>
					{each > 0 && tiles.map((tile) => <PictureTile key={tile.key} tile={tile} width={each} onChoose={() => setChoice(tile.key)} />)}
				</ul>
			)}
		</div>
	);
}
