import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { CONTACT, operator } from '$lib/legal/operator';
import { PageLink } from '../ui/PageLink';
import { Address, Fill, LegalPage } from './LegalPage';

const mail = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;

export function Imprint() {
	return (
		<LegalPage href="/impressum" title={t`Impressum`}>
			<h2>{t`Angaben nach § 5 DDG`}</h2>
			<Address />

			<h2>{t`Kontakt`}</h2>
			<p>
				<Trans>
					E-Mail: {mail}
					{operator.phone && (
						<>
							<br />
							Telefon: <a href={`tel:${operator.phone.replace(/[^+\d]/g, '')}`}>{operator.phone}</a>
						</>
					)}
				</Trans>
			</p>
			<p>{t`Das ist auch die Kontaktstelle für Nutzer und Behörden nach Art. 11 und 12 des Digital Services Act, auf Deutsch oder Englisch.`}</p>

			<h2>{t`Verantwortlich für den Inhalt`}</h2>
			<p>
				<Trans>
					<Fill of="name" />, Anschrift wie oben
				</Trans>
			</p>

			<h2>{t`Rechtswidrige Inhalte melden`}</h2>
			<p>
				<Trans>
					In der App geht das an jeder Nachricht, Person und Anfrage über „Melden“. Ohne Konto schreib an {mail}: worum es geht, wo es steht und warum es rechtswidrig ist. Wie danach entschieden wird, steht in den{' '}
					<PageLink href="/nutzungsbedingungen">Nutzungsbedingungen</PageLink>.
				</Trans>
			</p>

			<h2>{t`Streitbeilegung`}</h2>
			<p>{t`Der Betreiber nimmt nicht an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teil und ist dazu nicht verpflichtet.`}</p>
		</LegalPage>
	);
}
