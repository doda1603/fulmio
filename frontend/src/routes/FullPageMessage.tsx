import { t } from '@lingui/core/macro';
import { PageLink } from '../components/ui/PageLink';

interface Props {
	tone: 'offline' | 'error';
	title: string;
	text: string;
	/** Second button goes back instead of to the start page */
	back?: boolean;
}

const SECONDARY =
	'px-6 py-3 bg-gray-200 dark:bg-gray-700 hover:bg-gray-300 dark:hover:bg-gray-600 text-gray-900 dark:text-white font-medium rounded-lg transition-colors';

export function FullPageMessage({ tone, title, text, back = false }: Props) {
	return (
		<div className="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center p-4">
			<div className="text-center max-w-md">
				<div className="mb-6">
					<svg className={`w-20 h-20 mx-auto ${tone === 'offline' ? 'text-amber-500' : 'text-red-500'}`} fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
						<path
							strokeLinecap="round"
							strokeLinejoin="round"
							strokeWidth="1.5"
							d={
								tone === 'offline'
									? 'M18.364 5.636a9 9 0 010 12.728m0 0l-12.728-12.728m12.728 12.728L5.636 5.636m12.728 12.728a9 9 0 01-12.728 0m12.728 0L5.636 5.636'
									: 'M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z'
							}
						/>
					</svg>
				</div>
				<h1 className="text-2xl font-bold text-gray-900 dark:text-white mb-2">{title}</h1>
				<p className="text-gray-600 dark:text-gray-400 mb-6">{text}</p>
				<div className="space-y-3">
					<button
						type="button"
						onClick={() => window.location.reload()}
						className="w-full px-6 py-3 bg-blue-600 hover:bg-blue-700 text-white font-medium rounded-lg transition-colors"
					>
						{t`Erneut versuchen`}
					</button>
					{back ? (
						<button type="button" onClick={() => window.history.back()} className={`w-full ${SECONDARY}`}>
							{t`Zurück`}
						</button>
					) : (
						<PageLink href="/" className={`block w-full ${SECONDARY}`}>
							{t`Zur Startseite`}
						</PageLink>
					)}
				</div>
			</div>
		</div>
	);
}
