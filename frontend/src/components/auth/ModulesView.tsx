import { t } from '@lingui/core/macro';
import type { SelectableModule } from '$lib/moduleCatalog';
import { Icon } from '../ui/Icon';
import { ModulePicker } from './ModulePicker';
import { BackButton, Heading, Problem, Spinner, Steps } from './parts';
import { primaryButton } from './ui';

interface Props {
	modules: SelectableModule[];
	selected: Record<string, boolean>;
	onChange: (selected: Record<string, boolean>) => void;
	busy: boolean;
	/** The proof of work is still running, the account comes after it */
	solving: boolean;
	problem: string | null;
	onBack: () => void;
	onSubmit: () => void;
}

/** Step 2 of 3: which modules appear on the start page */
export function ModulesView({ modules, selected, onChange, busy, solving, problem, onBack, onSubmit }: Props) {
	return (
		<>
			<BackButton label={t`Zurück`} disabled={busy} onClick={onBack} />
			<Steps current={2} />
			<Heading text={t`Was brauchst du?`}>{t`Gewählte Module erscheinen auf deiner Startseite. Ändern kannst du das jederzeit.`}</Heading>

			<div className="mt-6">
				<ModulePicker modules={modules} selected={selected} onChange={onChange} disabled={busy} />
			</div>

			<div className="au-dock sticky bottom-0 z-10 -mx-5 mt-2 flex flex-col gap-3 px-5 pt-6 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:-mx-6 sm:px-6">
				<Problem text={problem} />
				<button type="button" className={primaryButton} onClick={onSubmit} disabled={busy} aria-busy={busy}>
					{busy ? (
						<>
							<Spinner /> {solving ? t`Sicherheitscheck läuft…` : t`Konto wird angelegt…`}
						</>
					) : (
						t`Konto erstellen`
					)}
				</button>
				<p className="m-0 flex items-center justify-center gap-1.5 text-center text-xs text-(--au-ink-3)">
					<Icon name="shield-check" className="h-4 w-4" />
					{t`Statt eines Captchas rechnet dein Gerät kurz eine Aufgabe.`}
				</p>
			</div>
		</>
	);
}
