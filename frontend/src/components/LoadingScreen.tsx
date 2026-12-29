import { t } from '@lingui/core/macro';
import styles from './LoadingScreen.module.css';

/** Nothing for the first two seconds, usually the page is there long before. */
export function LoadingScreen() {
	return (
		<div className={styles['loading-container']} role="status">
			<img src="/icon-192.png" alt="" width="56" height="56" className={styles['loading-logo']} />
			<p>{t`App wird geladen…`}</p>
		</div>
	);
}
