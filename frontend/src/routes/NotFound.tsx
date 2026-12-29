import { FullPageMessage } from './FullPageMessage';

export function NotFound() {
	return (
		<>
			<title>Seite nicht gefunden | Fulmio</title>
			<FullPageMessage tone="error" title="Fehler 404" text="Diese Seite gibt es nicht." />
		</>
	);
}
