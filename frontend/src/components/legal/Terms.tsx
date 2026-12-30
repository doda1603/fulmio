import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { CONTACT, MIN_AGE } from '$lib/legal/operator';
import { PageLink } from '../ui/PageLink';
import { Fill, LegalPage } from './LegalPage';

const mail = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;

export function Terms() {
	return (
		<LegalPage href="/nutzungsbedingungen" title={t`Nutzungsbedingungen`}>
			<h2>{t`Worum es geht`}</h2>
			<p>
				<Trans>
					Fulmio ist ein kostenloses Angebot von <Fill of="name" />, die Anschrift steht im <PageLink href="/impressum">Impressum</PageLink>. Mit deinem Konto stimmst du diesen Bedingungen zu.
				</Trans>
			</p>

			<h2>{t`Dein Konto`}</h2>
			<ul>
				<li>{t`Du bist mindestens ${MIN_AGE} Jahre alt.`}</li>
				<li>{t`Das Konto ist für dich, gib dein Passwort nicht weiter.`}</li>
				<li>{t`Heb deinen Wiederherstellungscode gut auf. Ohne ihn und ohne Passwort kommst du nicht mehr hinein, denn die App kennt keine E-Mail-Adresse von dir.`}</li>
				<li>{t`Dein Passwort und dein Code öffnen auch deinen Finanzplan und deine verschlüsselten Nachrichten. Gehen beide verloren und ist kein Gerät mehr angemeldet, das sie öffnen kann, kommt niemand mehr daran, auch wir nicht.`}</li>
			</ul>

			<h2>{t`Was in Crew nicht geht`}</h2>
			<p>
				<Trans>
					<strong>Für anstößige Inhalte und für Leute, die andere belästigen, gibt es hier keine Toleranz.</strong> Verboten sind insbesondere:
				</Trans>
			</p>
			<ul>
				<li>{t`Beleidigungen, Belästigung, Drohungen und Hass`}</li>
				<li>{t`Sexuelle Inhalte ohne Einverständnis, auch mit KI erzeugte Bilder echter Menschen`}</li>
				<li>{t`Alles, was Kinder gefährdet oder sexualisiert`}</li>
				<li>{t`Aufrufe zu Gewalt oder Selbstverletzung`}</li>
				<li>{t`Spam, Betrug und Schadprogramme`}</li>
				<li>{t`Inhalte, an denen du keine Rechte hast, und alles andere, was gegen Gesetze verstößt`}</li>
				<li>{t`Versuche, die App zu stören, Grenzen zu umgehen oder fremde Konten zu öffnen`}</li>
			</ul>

			<h2>{t`Wie moderiert wird`}</h2>
			<ul>
				<li>
					<Trans>
						<strong>Filter:</strong> Er verdeckt anstößige Texte automatisch anhand einer Wortliste. Namen und erste Nachrichten an Fremde lehnt er ab, auf Wunsch des Besitzers auch Nachrichten auf einem Server.
					</Trans>
				</li>
				<li>
					<Trans>
						<strong>Melden:</strong> Jede Nachricht, Person und Anfrage lässt sich in der App melden. Darüber entscheidet ein Mensch, in der Regel innerhalb von 24 Stunden.
					</Trans>
				</li>
				<li>
					<Trans>
						<strong>Folgen:</strong> Der Betreiber kann Nachrichten, Kanäle und Server löschen und Leute aus Crew ausschließen, in schweren Fällen das Konto löschen. Maßgeblich ist, wie schwer der Verstoß ist und ob
						es schon andere gab.
					</Trans>
				</li>
				<li>
					<Trans>
						<strong>Begründung und Einspruch:</strong> Wen es trifft, der erfährt den Grund in der App. Hältst du eine Entscheidung für falsch, schreib innerhalb von sechs Monaten an {mail}. Sie wird dann noch einmal
						geprüft.
					</Trans>
				</li>
				<li>{t`Besitzer und Moderatoren eines Servers können dort selbst Nachrichten löschen und Leute entfernen.`}</li>
			</ul>

			<h2>{t`Deine Inhalte`}</h2>
			<p>{t`Was du schreibst und hochlädst, gehört dir. Du erlaubst dem Betreiber nur, es zu speichern, zu übertragen und denen zu zeigen, für die du es bestimmt hast, soweit die App das braucht. Mit dem Löschen endet das.`}</p>

			<h2>{t`Worauf du dich nicht verlassen darfst`}</h2>
			<ul>
				<li>
					<Trans>
						<strong>Wetter:</strong> Vorhersagen, Warnungen, Gezeiten und Wassertiefen können falsch sein oder zu spät kommen. Verlass dich bei Gefahr auf amtliche Stellen und nutze sie nicht zum Navigieren.
					</Trans>
				</li>
				<li>
					<Trans>
						<strong>Finanzplan, Kryptokurse und Währungen:</strong> Das sind Rechnungen und Anzeigen, keine Anlage-, Steuer- oder Rechtsberatung.
					</Trans>
				</li>
				<li>
					<Trans>
						<strong>KI-Agenten:</strong> Sie irren sich und erfinden manchmal etwas. Prüf nach, was dir wichtig ist.
					</Trans>
				</li>
			</ul>

			<h2>{t`Verfügbarkeit und Ende`}</h2>
			<p>
				<Trans>
					Die App kann ausfallen, sich ändern oder eingestellt werden, ein Anspruch auf bestimmte Funktionen besteht nicht. Vor dem Ende sagt der Betreiber in der App mindestens 30 Tage vorher Bescheid, damit du deine
					Daten sichern kannst. Du kannst jederzeit aufhören und <PageLink href="/konto-loeschen">dein Konto löschen</PageLink>. Der Betreiber kann ein Konto mit 14 Tagen Frist kündigen, bei schweren Verstößen sofort.
				</Trans>
			</p>

			<h2>{t`Haftung`}</h2>
			<p>{t`Der Betreiber haftet unbeschränkt bei Vorsatz und grober Fahrlässigkeit, bei Schäden an Leben, Körper und Gesundheit und nach dem Produkthaftungsgesetz. Bei leichter Fahrlässigkeit haftet er nur, wenn er eine Pflicht verletzt, ohne die der Vertrag keinen Sinn hätte, und nur für den Schaden, der dabei typisch und vorhersehbar ist. Sonst haftet er nicht. Das gilt auch, wenn Daten verloren gehen.`}</p>

			<h2>{t`Wenn sich etwas ändert`}</h2>
			<p>{t`Ändern sich diese Bedingungen wesentlich, erfährst du das vorher in der App. Bist du nicht einverstanden, kannst du dein Konto löschen.`}</p>

			<h2>{t`Recht`}</h2>
			<p>{t`Es gilt deutsches Recht. Wohnst du in einem anderen Land, bleiben dir die Rechte, die dort zum Schutz von Verbrauchern zwingend gelten.`}</p>
		</LegalPage>
	);
}
