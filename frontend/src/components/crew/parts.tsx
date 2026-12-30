import { t } from '@lingui/core/macro';
import { startTransition, useEffect, useRef, type ReactNode } from 'react';
import { problemOf } from '$lib/crew/api';
import type { CrewChannel } from '$lib/crew/types';
import { BottomSheet } from '../ui/BottomSheet';
import { Icon } from '../ui/Icon';
import { Face, nameOf } from './Face';

/** A sheet in the colors of Crew. It has to stand outside of .cw-root, which is a stacking context. */
export function CrewSheet({ open, size, onClose, children }: { open: boolean; size?: 'md' | 'lg'; onClose: () => void; children: ReactNode }) {
	const frame = useRef<HTMLDivElement>(null);
	// What was being written behind it must not go on under the keys, and is back afterwards
	useEffect(() => {
		if (!open) return;
		const node = frame.current!;
		const before = document.activeElement;
		const panel = node.querySelector<HTMLElement>('[role="dialog"]');
		if (panel && !panel.contains(before)) {
			panel.tabIndex = -1;
			panel.focus({ preventScroll: true });
		}
		return () => {
			const now = document.activeElement;
			if (before instanceof HTMLElement && (now === document.body || node.contains(now)) && matchMedia('(hover: hover)').matches) before.focus({ preventScroll: true });
		};
	}, [open]);
	return (
		<div className="cw-look" ref={frame}>
			<BottomSheet pull open={open} size={size} onClose={onClose} panelClass="!bg-[var(--cw-bg)] !text-[var(--cw-ink)]">
				{children}
			</BottomSheet>
		</div>
	);
}

/** Text or voice, public or private, at a glance. With one person it is their face. */
export function ChannelIcon({ channel, className = 'h-4 w-4' }: { channel: Pick<CrewChannel, 'kind' | 'is_public' | 'name' | 'peer_id'>; className?: string }) {
	if (channel.kind === 'direct') {
		return channel.peer_id ? <Face id={channel.peer_id} name={channel.name} size={20} /> : <Icon name="chat-circle-dots" className={className} label={t`Zu zweit`} />;
	}
	const access = channel.is_public ? t`Offen` : t`Privat`;
	if (channel.kind === 'voice') return <Icon name="speaker-high" className={className} label={channel.is_public ? t`Sprachkanal, offen` : t`Sprachkanal, privat`} />;
	return <Icon name={channel.is_public ? 'hash' : 'lock-simple'} className={className} label={access} />;
}

/** Name of a channel in a sentence or a title */
export const channelTitle = (channel: Pick<CrewChannel, 'kind' | 'name'>) => (channel.kind === 'direct' ? nameOf(channel.name) : channel.kind === 'voice' ? channel.name : `#${channel.name}`);

/** With its server, where channels of several stand together: each of them has one called "allgemein" */
export const fullTitle = (channel: Pick<CrewChannel, 'kind' | 'name' | 'server_name'>) => (channel.server_name ? `${channelTitle(channel)} · ${channel.server_name}` : channelTitle(channel));

/** Runs an action and gives back what went wrong as a sentence. */
export async function attempt(action: () => Promise<unknown>): Promise<string | null> {
	return action().then(
		() => null,
		(error) => problemOf(error)
	);
}

/** For `ref`: whoever opens a form with a mouse writes at once. On a phone the keyboard would cover it before it was read. */
export function focusWithMouse(field: HTMLInputElement | null) {
	if (field && matchMedia('(hover: hover)').matches) field.focus({ preventScroll: true });
}

/** Actions of useActionState have to start in a transition, also from a button outside of a form. */
export const press = (action: () => void) => startTransition(action);

export function Switch({ on, label, onChange, disabled }: { on: boolean; label: string; onChange: (on: boolean) => void; disabled?: boolean }) {
	return <button type="button" role="switch" className="cw-switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} />;
}

/** Somebody is busy, a person or an agent. What with stands next to it. */
export const Dots = () => (
	<span className="cw-dots" aria-hidden="true">
		<i />
		<i />
		<i />
	</span>
);

export function Problem({ text }: { text: string | null }) {
	return text ? (
		<p className="cw-problem" role="alert">
			{text}
		</p>
	) : null;
}

/**
 * Says what "private" means here, wherever somebody chooses it or looks at it. The app shows
 * the superadmin only what was reported, but on the server everything lies unencrypted: so both
 * sentences have to stand here, and in the one for two people.
 */
export const PRIVATE_NOTE = t`Nur Eingeladene. Auch der Betreiber hat in der App keinen Einblick, außer in eine Nachricht, die jemand meldet. Nicht Ende-zu-Ende-verschlüsselt.`;
export const PAIR_NOTE = t`Nur ihr zwei. Auch der Betreiber hat in der App keinen Einblick, außer in eine Nachricht, die einer von euch meldet. Nicht Ende-zu-Ende-verschlüsselt.`;
export const PUBLIC_NOTE = t`Alle auf dem Server lesen und schreiben mit.`;

export function VisibilityChoice({ isPublic, onChange }: { isPublic: boolean; onChange: (isPublic: boolean) => void }) {
	const options = [
		{ value: true, title: t`Offen`, note: PUBLIC_NOTE },
		{ value: false, title: t`Privat`, note: PRIVATE_NOTE }
	];
	return (
		<fieldset className="space-y-2">
			<legend className="cw-label mb-2">{t`Wer darf rein?`}</legend>
			{options.map((option) => (
				<label key={option.title} className="cw-choice">
					<input type="radio" name="visibility" checked={isPublic === option.value} onChange={() => onChange(option.value)} />
					<span>
						<span className="block font-semibold">{option.title}</span>
						<span className="cw-note block">{option.note}</span>
					</span>
				</label>
			))}
		</fieldset>
	);
}
