import { t } from '@lingui/core/macro';
import { useActionState, useState } from 'react';
import { adminApi, type WordLists } from '$lib/crew/adminApi';
import { linesOf } from '$lib/crew/filter';
import { submitTo } from '$lib/react/submitTo';
import { useLoaded } from '$lib/react/useLoaded';
import { attempt, Problem } from './parts';

/** What the operator adds to the list of the filter, and takes from it, without a new version of the app. */
export function AdminWords() {
	const { data, error } = useLoaded('words', () => adminApi.words());
	return (
		<section>
			<h3 className="font-semibold">{t`Eigene Wörter für den Filter`}</h3>
			<p className="cw-note mb-3 mt-1">
				{t`Sie gelten zusätzlich zur festen Liste, für alle. Ein Eintrag je Zeile. „wort“ meint genau dieses Wort, „wort*“ alles, was so beginnt, „*wort*“ auch mitten im Wort. Schreibweisen wie w0rt oder w o r t erkennt der Filter selbst. Schon geladene Nachrichten ändern sich erst beim nächsten Öffnen. Die Liste geht auch an die Geräte aller, die verschlüsselte Unterhaltungen haben: Trag hier keine Namen von Leuten ein.`}
			</p>
			<Problem text={error} />
			{data && <Lists start={data} />}
		</section>
	);
}

function Lists({ start }: { start: WordLists }) {
	const [add, setAdd] = useState(start.add.join('\n'));
	const [allow, setAllow] = useState(start.allow.join('\n'));
	const [saved, setSaved] = useState(start);
	const next = { add: linesOf(add), allow: linesOf(allow) };
	const same = (['add', 'allow'] as const).every((kind) => [...next[kind]].sort().join('\n') === [...saved[kind]].sort().join('\n'));
	const [problem, save, busy] = useActionState(() => attempt(async () => setSaved(await adminApi.setWords(next))), null);
	return (
		<form className="space-y-3" onSubmit={submitTo(save)}>
			<div className="grid gap-3 sm:grid-cols-2">
				<label className="block">
					<span className="cw-label block pb-1.5">{t`Auch verdecken`}</span>
					<textarea className="cw-input" rows={5} spellCheck={false} autoCapitalize="none" value={add} onChange={(event) => setAdd(event.target.value)} />
				</label>
				<label className="block">
					<span className="cw-label block pb-1.5">{t`Nie verdecken`}</span>
					<textarea className="cw-input" rows={5} spellCheck={false} autoCapitalize="none" value={allow} onChange={(event) => setAllow(event.target.value)} />
				</label>
			</div>
			<Problem text={problem} />
			<button type="submit" className="cw-btn" data-kind="plain" disabled={busy || same}>
				{same && saved !== start ? t`Gespeichert` : t`Speichern`}
			</button>
		</form>
	);
}
