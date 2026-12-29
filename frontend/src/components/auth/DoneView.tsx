import { t } from '@lingui/core/macro';
import { useState } from 'react';
import type { InstallPlatform, InstallPromptEvent } from '$lib/authForm';
import { Icon } from '../ui/Icon';
import { InstallGuide } from './InstallGuide';
import { DoneMark, Heading, Steps } from './parts';
import { RecoveryCodeCard } from './RecoveryCodeCard';
import { primaryButton } from './ui';

interface Props {
	code: string;
	/** null: the app already runs from the home screen */
	platform: InstallPlatform | null;
	prompt: InstallPromptEvent | null;
	onPromptUsed: () => void;
	onFinish: () => void;
}

/** Step 3 of 3: nobody gets on before the recovery code is written down, it never appears again */
export function DoneView({ code, platform, prompt, onPromptUsed, onFinish }: Props) {
	const [saved, setSaved] = useState(false);
	const waiting = !!code && !saved;

	return (
		<>
			<Steps current={3} />
			<DoneMark icon="check" />
			<Heading text={t`Dein Konto steht`}>{code ? t`Eine Sache noch: Sichere deinen Recovery-Code.` : t`Viel Spaß mit Fulmio.`}</Heading>

			<div className="mt-7 flex flex-col gap-4">
				{code && <RecoveryCodeCard code={code} confirmed={saved} onConfirm={setSaved} />}
				{platform && <InstallGuide platform={platform} prompt={prompt} onPromptUsed={onPromptUsed} />}

				<button type="button" className={`${primaryButton} mt-2`} onClick={onFinish} disabled={waiting} aria-describedby={waiting ? 'done-hint' : undefined}>
					{t`Los geht's`}{' '}<Icon name="arrow-right" className="h-[18px] w-[18px]" />
				</button>
				{waiting && (
					<p id="done-hint" className="m-0 -mt-1 text-center text-xs text-(--au-ink-3)">
						{t`Hake erst ab, dass du den Code notiert hast.`}
					</p>
				)}
			</div>
		</>
	);
}
