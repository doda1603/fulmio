import { t } from '@lingui/core/macro';
import { startTransition, useActionState, useState } from 'react';
import { adminService } from '$lib/adminService';
import { SELECTABLE_MODULES, type SelectableModuleKey } from '$lib/moduleCatalog';
import { linkOrigin } from '$lib/native/shell';
import { failureOf } from '$lib/react/errors';
import { BottomSheet, SheetBody, SheetFooter, SheetHeader } from '../ui/BottomSheet';
import { AllOrNone, Segmented, SheetError } from './parts';
import { btnGhostIcon, btnPrimary, btnSecondary, input, label, muted } from './ui';

interface Props {
	open: boolean;
	onClose: () => void;
	onCreated: () => void;
}

type Validity = '1' | '7' | '30' | '0';

const VALIDITY: { value: Validity; label: string }[] = [
	{ value: '1', label: t`1 Tag` },
	{ value: '7', label: t`7 Tage` },
	{ value: '30', label: t`30 Tage` },
	{ value: '0', label: t`Unbegrenzt` }
];
const MAX_USES = 100;
const COPIED_MS = 2000;

const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function' && /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);

async function copyText(text: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(text);
	} catch {
		// Fallback for browsers without clipboard API (e.g. http)
		const area = document.createElement('textarea');
		area.value = text;
		area.setAttribute('readonly', '');
		area.style.position = 'fixed';
		area.style.opacity = '0';
		document.body.appendChild(area);
		area.select();
		document.execCommand('copy');
		area.remove();
	}
}

export function InviteSheet({ open, onClose, onCreated }: Props) {
	return (
		<BottomSheet open={open} size="lg" onClose={onClose}>
			<InviteForm onClose={onClose} onCreated={onCreated} />
		</BottomSheet>
	);
}

function InviteForm({ onClose, onCreated }: Omit<Props, 'open'>) {
	const [link, setLink] = useState<string | null>(null);
	const [name, setName] = useState('');
	const [modules, setModules] = useState<SelectableModuleKey[]>([]);
	const [maxUses, setMaxUses] = useState(1);
	const [validity, setValidity] = useState<Validity>('7');

	async function send(): Promise<void> {
		const { token } = await adminService.createInvite({
			label: name.trim() || undefined,
			module_permissions: Object.fromEntries(SELECTABLE_MODULES.map((m) => [m.key, modules.includes(m.key)])),
			max_uses: maxUses,
			expires_in_days: Number(validity)
		});
		setLink(`${linkOrigin()}/?invite=${token}`);
		onCreated();
	}

	const [error, create, creating] = useActionState(() => failureOf(send, t`Einladung konnte nicht erstellt werden`), null);

	if (link) return <InviteLink link={link} onClose={onClose} />;

	return (
		<>
			<SheetHeader title={t`Neue Einladung`} description={t`Der Link gilt nur für die gewählten Module.`} />
			<SheetBody>
				<SheetError message={creating ? null : error} />
				<div className="space-y-4">
					<div>
						<label htmlFor="invite-name" className={label}>
							{t`Bezeichnung (optional)`}
						</label>
						<input id="invite-name" className={input} maxLength={100} placeholder={t`z. B. für Max`} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
					</div>

					<fieldset className="m-0 border-0 p-0">
						<legend className="flex w-full items-center justify-between gap-3 p-0 pb-1.5">
							<span className={`${label} !mb-0`}>
								{t`Module · ${modules.length} von ${SELECTABLE_MODULES.length}`}
							</span>
							<span className="flex gap-1">
								<AllOrNone tight onPick={(all) => setModules(all ? SELECTABLE_MODULES.map((m) => m.key) : [])} />
							</span>
						</legend>
						<div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
							{SELECTABLE_MODULES.map((module) => {
								const on = modules.includes(module.key);
								return (
									<button
										key={module.key}
										type="button"
										aria-pressed={on}
										onClick={() => setModules(on ? modules.filter((key) => key !== module.key) : [...modules, module.key])}
										className={`flex min-h-11 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-left text-sm font-medium transition ${
											on
												? 'border-blue-500 bg-blue-50 text-blue-900 dark:bg-blue-500/15 dark:text-blue-100'
												: 'border-gray-200 text-gray-700 hover:border-gray-300 dark:border-gray-700 dark:text-gray-300 dark:hover:border-gray-600'
										}`}
									>
										<span className="shrink-0" aria-hidden="true">
											{module.icon}
										</span>
										<span className="min-w-0 truncate">{module.name}</span>
									</button>
								);
							})}
						</div>
					</fieldset>

					<div className="flex flex-wrap items-end gap-x-6 gap-y-3">
						<div>
							<span className={label}>{t`Nutzungen`}</span>
							<div className="flex items-center gap-1 rounded-xl bg-gray-100 p-0.5 dark:bg-gray-800">
								<button type="button" className={btnGhostIcon} aria-label={t`Weniger Nutzungen`} disabled={maxUses <= 1} onClick={() => setMaxUses(maxUses - 1)}>
									−
								</button>
								<span className="min-w-8 text-center text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">{maxUses}</span>
								<button type="button" className={btnGhostIcon} aria-label={t`Mehr Nutzungen`} disabled={maxUses >= MAX_USES} onClick={() => setMaxUses(maxUses + 1)}>
									+
								</button>
							</div>
						</div>
						<div className="min-w-0">
							<span className={label}>{t`Gültigkeit`}</span>
							<Segmented label={t`Gültigkeit`} options={VALIDITY} value={validity} onChange={setValidity} />
						</div>
					</div>
					{modules.length === 0 && <p className={`${muted} m-0`}>{t`Wähle mindestens ein Modul aus.`}</p>}
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="button" className={btnSecondary} onClick={onClose}>
					{t`Abbrechen`}
				</button>
				<button type="button" className={btnPrimary} onClick={() => startTransition(create)} disabled={creating || modules.length === 0}>
					{creating ? t`Erstellt …` : t`Link erstellen`}
				</button>
			</SheetFooter>
		</>
	);
}

/** The finished invitation. The server stores only a hash, so this is the one chance to copy it. */
function InviteLink({ link, onClose }: { link: string; onClose: () => void }) {
	const [copied, setCopied] = useState(false);

	async function copy(): Promise<void> {
		await copyText(link);
		setCopied(true);
		setTimeout(() => setCopied(false), COPIED_MS);
	}

	return (
		<>
			<SheetHeader title={t`Einladung erstellt`} />
			<SheetBody>
				<p className="m-0 rounded-xl bg-amber-100 px-3 py-2 text-sm font-medium text-amber-900 dark:bg-amber-500/15 dark:text-amber-200">
					{t`Der Link wird nur jetzt angezeigt. Kopiere ihn, bevor du dieses Fenster schließt.`}
				</p>
				<input className={`${input} mt-3 font-mono !text-sm`} readOnly value={link} aria-label={t`Einladungslink`} onFocus={(e) => e.currentTarget.select()} />
				<div className="mt-3 flex flex-wrap gap-2">
					<button type="button" className={btnPrimary} onClick={copy}>
						{copied ? t`Kopiert` : t`Link kopieren`}
					</button>
					{canShare && (
						// Cancelled by the user is not an error
						<button type="button" className={btnSecondary} onClick={() => navigator.share({ title: t`Einladung zu Fulmio`, url: link }).catch(() => {})}>
							{t`Teilen`}
						</button>
					)}
				</div>
			</SheetBody>
			<SheetFooter>
				<button type="button" className={btnSecondary} onClick={onClose}>
					{t`Fertig`}
				</button>
			</SheetFooter>
		</>
	);
}
