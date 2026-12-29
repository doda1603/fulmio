import { t } from '@lingui/core/macro';
import { useState } from 'react';
import type { ManageApi, ManageSetup } from '$lib/crew/adminApi';
import type { CrewSkill } from '$lib/crew/types';
import { Icon } from '../ui/Icon';
import { SkillForm } from './NoteSheets';
import { CrewSheet } from './parts';

interface Props {
	setup: ManageSetup;
	api: ManageApi;
	/** Where they count, for the head of the form */
	scope: string;
	onChange: () => void;
}

/** Skills for all channels, of the whole app or of one server */
export function SharedSkills({ setup, api, scope, onChange }: Props) {
	const [editing, setEditing] = useState<CrewSkill | 'new' | null>(null);
	const skill = editing === 'new' ? null : editing;
	return (
		<>
			<p className="cw-note">{t`Diese Anleitungen kennt jeder Agent ${scope}. Was nur für einen Kanal gilt, legt an, wer ihn verwaltet. Hat ein Kanal einen Skill mit demselben Namen, gilt seiner.`}</p>
			{setup.skills.length === 0 && <p className="cw-note">{t`Noch keine.`}</p>}
			<ul>
				{setup.skills.map((s) => (
					<li key={s.id} className="cw-line">
						<button type="button" className="flex min-w-0 flex-1 items-center gap-3 text-left" onClick={() => setEditing(s)}>
							<span className="min-w-0 flex-1">
								<span className="block font-semibold">{s.name}</span>
								<span className="cw-note block truncate">{s.note}</span>
							</span>
							<Icon name="caret-right" className="h-4 w-4" />
						</button>
					</li>
				))}
			</ul>
			<button type="button" className="cw-btn w-full" data-kind="main" onClick={() => setEditing('new')}>
				<Icon name="plus" className="h-4 w-4" />
				{t`Skill anlegen`}
			</button>
			<CrewSheet open={!!editing} size="lg" onClose={() => setEditing(null)}>
				{editing && (
					<SkillForm
						key={skill?.id ?? 'new'}
						start={skill}
						description={t`Gilt ${scope}`}
						onSave={(next) => api.saveSkill(next, skill?.id)}
						onRemove={skill ? () => api.deleteSkill(skill.id) : undefined}
						onDone={() => {
							setEditing(null);
							onChange();
						}}
					/>
				)}
			</CrewSheet>
		</>
	);
}
