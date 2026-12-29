import { t } from '@lingui/core/macro';
import type { SelectableModule } from '$lib/moduleCatalog';
import { Icon } from '../ui/Icon';

interface Props {
	/** Only these appear: with an invite, only the invited modules */
	modules: SelectableModule[];
	selected: Record<string, boolean>;
	onChange: (selected: Record<string, boolean>) => void;
	disabled: boolean;
}

export function ModulePicker({ modules, selected, onChange, disabled }: Props) {
	const count = modules.filter((mod) => selected[mod.key]).length;
	const allOn = count === modules.length;

	return (
		<fieldset className="m-0 min-w-0 border-0 p-0" disabled={disabled}>
			<legend className="sr-only">{t`Module`}</legend>

			{modules.length > 1 && (
				<div className="mb-3 flex items-center justify-between gap-3 text-sm">
					<span className="font-medium text-(--au-ink-3) tabular-nums" aria-live="polite">
						{/* One piece of text: React would split it, and a screen reader then announces only the number */}
						{t`${count} von ${modules.length} gewählt`}
					</span>
					<button
						type="button"
						className="au-link rounded-md font-semibold"
						onClick={() => onChange({ ...selected, ...Object.fromEntries(modules.map((mod) => [mod.key, !allOn])) })}
					>
						{allOn ? t`Alle abwählen` : t`Alle wählen`}
					</button>
				</div>
			)}

			<ul className="au-modules m-0 list-none overflow-hidden rounded-3xl p-0">
				{modules.map((mod) => (
					<li key={mod.key}>
						<label className="au-module flex cursor-pointer items-start gap-3.5 px-4 py-3.5">
							<input
								type="checkbox"
								className="peer sr-only"
								checked={selected[mod.key]}
								onChange={(event) => onChange({ ...selected, [mod.key]: event.target.checked })}
							/>
							<span className="au-module-icon mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl" aria-hidden="true">
								<Icon name={mod.glyph} duotone className="h-[22px] w-[22px]" />
							</span>
							<span className="min-w-0 flex-1">
								<span className="block text-[15px] font-semibold text-(--au-ink)">{mod.name}</span>{' '}
								<span className="mt-0.5 line-clamp-2 text-[13px] leading-snug text-(--au-ink-3)">{mod.description}</span>
							</span>
							<span className="au-check mt-2 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg" aria-hidden="true">
								<Icon name="check" className="h-4 w-4" />
							</span>
						</label>
					</li>
				))}
			</ul>
		</fieldset>
	);
}
