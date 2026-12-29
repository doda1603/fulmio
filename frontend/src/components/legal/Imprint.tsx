import { CONTACT, operator } from '$lib/legal/operator';
import { PageLink } from '../ui/PageLink';
import { Address, Fill, LegalPage } from './LegalPage';

const mail = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;

export function Imprint() {
	return (
		<LegalPage title="Impressum">
			<h2>Angaben nach § 5 DDG</h2>
			<Address />

			<h2>Kontakt</h2>
			<p>
				E-Mail: {mail}
				{operator.phone && (
					<>
						<br />
						Telefon: <a href={`tel:${operator.phone.replace(/[^+\d]/g, '')}`}>{operator.phone}</a>
					</>
				)}
			</p>
			<p>Das ist auch die Kontaktstelle für Nutzer und Behörden nach Art. 11 und 12 des Digital Services Act, auf Deutsch oder Englisch.</p>

			<h2>Verantwortlich für den Inhalt</h2>
			<p>
				<Fill of="name" />, Anschrift wie oben
			</p>

			<h2>Rechtswidrige Inhalte melden</h2>
			<p>
				In der App geht das an jeder Nachricht, Person und Anfrage über „Melden“. Ohne Konto schreib an {mail}: worum es geht, wo es steht und warum es rechtswidrig ist. Wie danach entschieden wird, steht in den{' '}
				<PageLink href="/nutzungsbedingungen">Nutzungsbedingungen</PageLink>.
			</p>

			<h2>Streitbeilegung</h2>
			<p>Der Betreiber nimmt nicht an Streitbeilegungsverfahren vor einer Verbraucherschlichtungsstelle teil und ist dazu nicht verpflichtet.</p>
		</LegalPage>
	);
}
