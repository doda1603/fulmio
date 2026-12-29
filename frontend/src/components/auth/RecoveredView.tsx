import { t } from '@lingui/core/macro';
import { useState } from 'react';
import { Icon } from '../ui/Icon';
import { DoneMark, Heading } from './parts';
import { RecoveryCodeCard } from './RecoveryCodeCard';
import { primaryButton } from './ui';

/** After a reset the old code is void, so the new one has to be written down first */
export function RecoveredView({ code, onLogin }: { code: string; onLogin: () => void }) {
	const [saved, setSaved] = useState(false);

	return (
		<>
			<DoneMark icon="lock-key" />
			<Heading text={t`Passwort geändert`}>{t`Du kannst dich jetzt mit dem neuen Passwort anmelden. Ein Wetter-Widget braucht danach einen neuen Token.`}</Heading>

			<div className="mt-7 flex flex-col gap-4">
				{code && <RecoveryCodeCard code={code} confirmed={saved} onConfirm={setSaved} note={t`Der alte Code gilt nicht mehr.`} />}
				<button type="button" className={`${primaryButton} mt-2`} onClick={onLogin} disabled={!!code && !saved}>
					{t`Zur Anmeldung`}{' '}<Icon name="arrow-right" className="h-[18px] w-[18px]" />
				</button>
			</div>
		</>
	);
}
