interface Props {
	error: unknown;
	onRetry: () => void;
}

import { t } from '@lingui/core/macro';

/** A page that throws while rendering shows this instead of leaving the app blank. */
export function PageCrash({ error, onRetry }: Props) {
	const detail = error instanceof Error ? error.message : String(error);
	return (
		<div className="flex min-h-[70vh] items-center justify-center p-4" role="alert">
			{/* Own card: weather and dashboard are dark in both themes, dark text would vanish there */}
			<div className="w-full max-w-md rounded-2xl bg-white p-6 text-center shadow-lg dark:bg-gray-900">
				<h1 className="mb-2 text-2xl font-bold text-gray-900 dark:text-white">{t`Hier ist etwas schiefgelaufen`}</h1>
				<p className="mb-6 text-gray-600 dark:text-gray-400">
					{t`Diese Seite konnte wegen eines Fehlers nicht angezeigt werden. Oft hilft es, sie neu zu laden.`}
				</p>
				<div className="space-y-3">
					<button
						type="button"
						onClick={() => window.location.reload()}
						className="w-full rounded-lg bg-blue-600 px-6 py-3 font-medium text-white transition-colors hover:bg-blue-700"
					>
						{t`Neu laden`}
					</button>
					<button
						type="button"
						onClick={onRetry}
						className="w-full rounded-lg bg-gray-200 px-6 py-3 font-medium text-gray-900 transition-colors hover:bg-gray-300 dark:bg-gray-700 dark:text-white dark:hover:bg-gray-600"
					>
						{t`Nochmal versuchen`}
					</button>
					{/* On purpose a plain link: it loads the whole app anew */}
					<a href="/" className="block py-2 text-sm text-gray-600 underline dark:text-gray-400">
						{t`Zur Startseite`}
					</a>
				</div>
				{detail && (
					<details className="mt-6 text-left text-xs text-gray-500 dark:text-gray-400">
						<summary className="cursor-pointer">{t`Technische Details`}</summary>
						<pre className="mt-2 overflow-x-auto whitespace-pre-wrap break-words">{detail}</pre>
					</details>
				)}
			</div>
		</div>
	);
}
