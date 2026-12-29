import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { imageUrl } from '$lib/crew/images';
import type { CrewImage } from '$lib/crew/types';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';
import { useCrew } from './context';

const MAX_WIDTH = 420;
const MAX_HEIGHT = 340;

interface PictureProps {
	channelId: string;
	image: CrewImage;
	alone: boolean;
	sent: string;
	/** Is not even loaded before somebody wants to see it */
	covered: boolean;
}

/** Takes up its place before it is loaded, so nothing jumps when it arrives. */
export function Picture({ channelId, image, alone, sent, covered }: PictureProps) {
	const { open } = useCrew();
	const [wanted, setWanted] = useState(false);
	const hidden = covered && !wanted;
	const { data, error } = useLoaded(hidden ? '' : image.id, async () => (hidden ? null : imageUrl(channelId, image.id)));
	const width = alone ? Math.min(MAX_WIDTH, image.width, (MAX_HEIGHT * image.width) / image.height) : 200;

	if (hidden) {
		return (
			<button type="button" className="cw-picture" style={{ width: Math.max(width, 200), maxWidth: '100%', aspectRatio: alone ? `${image.width} / ${image.height}` : '1', minHeight: '6rem' }} onClick={() => setWanted(true)}>
				<span className="grid h-full place-content-center justify-items-center gap-1.5 p-3 text-sm font-semibold" style={{ color: 'var(--cw-faint)' }}>
					<Icon name="eye-slash" className="h-6 w-6" />
					{t`Verdecktes Bild ansehen`}
				</span>
			</button>
		);
	}
	return (
		<button
			type="button"
			className="cw-picture"
			style={{ width, maxWidth: '100%', aspectRatio: alone ? `${image.width} / ${image.height}` : '1' }}
			aria-label={t`Bild groß ansehen`}
			onClick={() => open({ kind: 'image', channelId, image, sent })}
		>
			{data && <img src={data} alt="" draggable={false} decoding="async" />}
			{error && (
				<span className="grid h-full place-items-center" style={{ color: 'var(--cw-faint)' }}>
					<Icon name="image" className="h-6 w-6" label={t`Bild nicht geladen`} />
				</span>
			)}
		</button>
	);
}
