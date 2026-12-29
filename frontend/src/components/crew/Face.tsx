import { t } from '@lingui/core/macro';
import type { CSSProperties } from 'react';
import { hueOf, initialsOf, nameOf } from '$lib/crew/hue';
import { avatarUrl } from '$lib/crew/images';
import { useLoaded } from '$lib/react/useLoaded';
import { Icon } from '../ui/Icon';

export { nameOf };

export const hueStyle = (id: string) => ({ '--h': hueOf(id) }) as CSSProperties;

/** Picture of a person: initials on a color that always belongs to the same account. */
export function Face({ id, name, size = 40 }: { id: string; name: string; size?: number }) {
	return (
		<span className="cw-face" aria-hidden="true" style={{ ...hueStyle(id), width: size, height: size, fontSize: size * 0.4 }}>
			{initialsOf(name)}
		</span>
	);
}

/** Picture of an agent: always round, so it is told apart from people at a glance. */
export function AgentFace({ avatar, size = 40 }: { avatar: string; size?: number }) {
	const { data } = useLoaded(avatar, async () => (avatar ? avatarUrl(avatar) : null));
	return (
		<span className="cw-bot" aria-hidden="true" style={{ width: size, height: size }}>
			{avatar && data ? <img src={data} alt="" draggable={false} /> : <Icon name="robot" className="h-3/5 w-3/5" />}
		</span>
	);
}

/** Stands behind every name of an agent, however human it is. */
export const KiBadge = () => <span className="cw-ki">{t`KI`}</span>;

/** Name in the color of its account */
export function Name({ id, name }: { id: string; name: string }) {
	return (
		<span className="cw-name" style={hueStyle(id)}>
			{nameOf(name)}
		</span>
	);
}
