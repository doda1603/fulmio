import { t } from '@lingui/core/macro';
import { listOf } from '$lib/i18n/format';
import { SELECTABLE_MODULES } from '$lib/moduleCatalog';
import type { ShowScene } from '$lib/showcase';
import { Icon } from '../ui/Icon';

/** The way from the form on a phone to what Fulmio can do */
export function ShowcaseLink({ scenes, onOpen }: { scenes: readonly ShowScene[]; onOpen: () => void }) {
	const modules = scenes.flatMap((scene) => SELECTABLE_MODULES.filter((mod) => mod.key === scene));
	return (
		<button type="button" className="au-tour mx-auto block w-full max-w-[26rem] px-5 py-3 text-left active:opacity-70 sm:px-6" onClick={onOpen}>
			<span className="flex items-center justify-between gap-4">
				<span className="text-[15px] font-semibold text-(--au-ink)">{t`Was Fulmio kann`}</span>
				<span className="au-tour-icons flex gap-2.5">
					{modules.map((mod) => (
						<Icon key={mod.key} name={mod.glyph} className="h-[21px] w-[21px]" />
					))}
				</span>
			</span>
			<span className="block text-sm leading-snug text-(--au-ink-3)">{listOf(modules.map((mod) => mod.name))}</span>
		</button>
	);
}
