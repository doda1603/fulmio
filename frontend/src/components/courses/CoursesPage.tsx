import { plural, t } from '@lingui/core/macro';
import { useEffect, useState, useTransition } from 'react';
import { currentUser } from '$lib/authService';
import { addSelection, fetchCourses, fetchSelections, removeSelection, type CoinCourse, type DetailedCourseSelection } from '$lib/coursesService';
import { errorText, failureOf } from '$lib/react/errors';
import { StillWhenClosed } from '$lib/react/StillWhenClosed';
import { fade, usePresence } from '$lib/react/transitions';
import { useStore } from '$lib/react/useStore';
import { CourseTable } from './CourseTable';
import { Favorites } from './Favorites';
import { iconPath } from './format';

const COURSES = 200;
const INFO_MS = 2000;

interface Message {
	tone: 'error' | 'info';
	text: string;
}

export function CoursesPage() {
	const user = useStore(currentUser);
	if (!user) {
		return (
			<div className="max-w-3xl mx-auto rounded-3xl border border-blue-200/60 dark:border-blue-500/30 bg-white/70 dark:bg-gray-900/60 backdrop-blur p-10 text-center shadow-xl">
				<h1 className="text-3xl font-semibold text-gray-900 dark:text-gray-100">{t`Lade Benutzer…`}</h1>
				<p className="mt-4 text-gray-600 dark:text-gray-400">{t`Bitte melde dich an, um deine Kurse zu verwalten.`}</p>
			</div>
		);
	}
	return <Courses key={user.id} />;
}

function Courses() {
	const [courses, setCourses] = useState<CoinCourse[]>([]);
	const [selections, setSelections] = useState<DetailedCourseSelection[]>([]);
	const [loading, setLoading] = useState(true);
	const [message, setMessage] = useState<Message | null>(null);
	const [search, setSearch] = useState('');
	const [onlyFavorites, setOnlyFavorites] = useState(false);
	const [favoritesOpen, setFavoritesOpen] = useState(false);
	const [changing, startChange] = useTransition();

	useEffect(() => {
		let current = true;
		const fail = (fallback: string) => (thrown: unknown) => {
			if (current) setMessage({ tone: 'error', text: errorText(thrown, fallback) });
		};
		const parts = [
			fetchCourses(COURSES).then((loaded) => {
				if (current) setCourses(loaded);
			}, fail(t`Kurse konnten nicht geladen werden`)),
			fetchSelections().then((loaded) => {
				if (current) setSelections(loaded);
			}, fail(t`Favorisierte Kurse konnten nicht geladen werden`))
		];
		void Promise.all(parts).then(() => {
			if (current) setLoading(false);
		});
		return () => {
			current = false;
		};
	}, []);

	// What went well says so for a moment, an error stays until it is closed
	useEffect(() => {
		if (message?.tone !== 'info') return;
		const timer = setTimeout(() => setMessage(null), INFO_MS);
		return () => clearTimeout(timer);
	}, [message]);

	const favoriteIds = new Set(selections.map((selection) => selection.coin_id));
	const wanted = search.trim().toLowerCase();
	const visible = courses.filter(
		(course) => `${course.name} ${course.symbol}`.toLowerCase().includes(wanted) && (!onlyFavorites || favoriteIds.has(course.id))
	);

	function toggle(course: CoinCourse) {
		if (changing) return;
		startChange(async () => {
			const failed = await failureOf(async () => {
				if (favoriteIds.has(course.id)) {
					await removeSelection(course.id);
					setSelections((all) => all.filter((selection) => selection.coin_id !== course.id));
					// The last one gone closes the list
					if (selections.length === 1) setFavoritesOpen(false);
					setMessage({ tone: 'info', text: t`${course.name} entfernt` });
					return;
				}
				const added = await addSelection(course.id);
				setSelections((all) => [...all, { ...added.selection, course: added.course ?? course }]);
				setMessage({ tone: 'info', text: t`${course.name} hinzugefügt` });
			}, t`Aktion fehlgeschlagen`);
			if (failed) setMessage({ tone: 'error', text: failed });
		});
	}

	return (
		<div className="space-y-8">
			<section className="relative overflow-hidden rounded-3xl border border-white/40 dark:border-gray-800 bg-white/80 dark:bg-gray-900/80 shadow-2xl backdrop-blur">
				<div className="absolute inset-0 bg-gradient-to-br from-emerald-500/10 via-sky-500/10 to-transparent dark:from-emerald-500/20 dark:via-sky-500/10 pointer-events-none" />
				<div className="relative p-8 md:p-10">
					<div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
						<div>
							<p className="text-sm uppercase tracking-[0.4em] text-emerald-500 dark:text-emerald-400">{t`Deine Auswahl`}</p>
							<h1 className="mt-2 text-4xl font-semibold text-gray-900 dark:text-gray-100">{t`Krypto Kurse`}</h1>
							<p className="mt-2 text-gray-600 dark:text-gray-400">
								{t`Stöbere in aktuellen Kursen von CoinLore und markiere deine Favoriten. Wir speichern deine Auswahl pro Benutzerkonto.`}
							</p>
						</div>
					</div>

					<div className="mt-8 grid gap-4 md:grid-cols-[2fr,auto] md:items-end">
						<label className="relative block">
							<span className="mb-2 block text-sm font-medium text-gray-700 dark:text-gray-300">{t`Suche`}</span>
							<div className="relative">
								<svg className="pointer-events-none absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-emerald-500" viewBox="0 0 24 24" fill="none" stroke="currentColor">
									<path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
								</svg>
								<input
									type="search"
									placeholder={t`Coin oder Symbol suchen`}
									value={search}
									onChange={(event) => setSearch(event.target.value)}
									className="w-full rounded-xl border border-gray-200 dark:border-gray-700 bg-white/90 dark:bg-gray-900/70 px-10 py-3 text-base text-gray-900 dark:text-gray-100 shadow-sm focus:border-emerald-500 focus:outline-none focus:ring-2 focus:ring-emerald-200 dark:focus:ring-emerald-500"
								/>
							</div>
						</label>

						<label className="flex items-center gap-3 rounded-xl border border-emerald-200/80 px-4 py-3 text-sm font-medium text-emerald-700 shadow-sm transition hover:border-emerald-300 hover:bg-emerald-50 dark:border-emerald-500/40 dark:bg-emerald-500/10 dark:text-emerald-200">
							<input
								type="checkbox"
								checked={onlyFavorites}
								onChange={(event) => setOnlyFavorites(event.target.checked)}
								className="h-4 w-4 rounded border-emerald-400 text-emerald-600 focus:ring-emerald-500"
							/>
							{t`Nur Favoriten anzeigen`}
						</label>
					</div>

					<div className="mt-6 flex flex-wrap items-center gap-4 text-sm text-gray-600 dark:text-gray-400">
						<span className="inline-flex items-center gap-2 rounded-full bg-emerald-100/70 px-3 py-1 font-semibold text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200">
							{iconPath('h-4 w-4', 'M5 13l4 4L19 7')}
							{plural(selections.length, { one: '# Favoriten gespeichert', other: '# Favoriten gespeichert' })}
						</span>
						<span className="inline-flex items-center gap-2 rounded-full bg-gray-100/80 px-3 py-1 font-medium text-gray-600 dark:bg-gray-800/60 dark:text-gray-300">
							{iconPath(
								'h-4 w-4',
								'M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6'
							)}
							{t`Datenquelle: CoinLore API`}
						</span>
					</div>

					<MessageBox message={message} onClose={() => setMessage(null)} />
				</div>
			</section>

			<CourseTable courses={visible} favoriteIds={favoriteIds} loading={loading} busy={changing} onToggle={toggle} />

			<div className="mt-3 flex justify-center">
				<button
					type="button"
					className="inline-flex items-center gap-2 rounded-full bg-emerald-600 px-4 py-2 text-sm font-semibold text-white shadow-md hover:bg-emerald-700 focus:outline-none focus:ring-2 focus:ring-emerald-400"
					onClick={() => setFavoritesOpen(!favoritesOpen)}
					aria-expanded={favoritesOpen}
					aria-controls="favorites-section"
				>
					{favoritesOpen ? t`Favoriten verbergen` : t`Favoriten anzeigen (${selections.length})`}
					{iconPath('h-3 w-3', favoritesOpen ? 'M5 15l7-7 7 7' : 'M19 9l-7 7-7-7')}
				</button>
			</div>

			{favoritesOpen && (
				<Favorites
					selections={selections}
					busy={changing}
					onRemove={(selection) => {
						const course = selection.course ?? courses.find((item) => item.id === selection.coin_id);
						if (course) toggle(course);
					}}
				/>
			)}
		</div>
	);
}

const BOX: Record<Message['tone'], { box: string; button: string; label: string }> = {
	error: {
		box: 'border-red-300 bg-red-50 text-red-700 dark:border-red-500/50 dark:bg-red-500/10 dark:text-red-200',
		button: 'border-red-200 text-red-600 hover:border-red-400 hover:text-red-700 dark:border-red-500/40 dark:bg-red-500/20 dark:text-red-200',
		label: t`Schließen`
	},
	info: {
		box: 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/50 dark:bg-emerald-500/10 dark:text-emerald-200',
		button: 'border-emerald-200 text-emerald-600 hover:border-emerald-400 hover:text-emerald-700 dark:border-emerald-500/40 dark:bg-emerald-500/20 dark:text-emerald-200',
		label: 'OK'
	}
};

function MessageBox({ message, onClose }: { message: Message | null; onClose: () => void }) {
	const [mounted, box] = usePresence(message !== null, fade(400));
	if (!mounted) return null;
	return (
		<div ref={box} role={message?.tone === 'error' ? 'alert' : 'status'}>
			<StillWhenClosed open={message !== null}>
				{message && (
					<div className={`mt-6 rounded-xl border px-5 py-4 text-sm ${BOX[message.tone].box}`}>
						<div className="flex items-start justify-between gap-4">
							<span>{message.text}</span>
							<button
								type="button"
								className={`rounded-full border bg-white/40 px-3 py-1 text-xs font-semibold transition ${BOX[message.tone].button}`}
								onClick={onClose}
							>
								{BOX[message.tone].label}
							</button>
						</div>
					</div>
				)}
			</StillWhenClosed>
		</div>
	);
}
