import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { CONTACT, MIN_AGE } from '$lib/legal/operator';
import { PageLink } from '../ui/PageLink';
import { Address, Fill, LegalPage } from './LegalPage';
import s from './legal.module.css';

const mail = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;

/* eslint-disable lingui/no-unlocalized-strings -- the names of the companies are the same in every language */
/** Who gets something, what, and why. Whoever adds a service adds a line here. */
const RECEIVERS: readonly (readonly [string, string, string])[] = [
	['Render (USA)', t`Alles, was zwischen App und Server läuft, samt IP-Adresse`, t`Betreibt den Server, davor steht Cloudflare`],
	[t`Backblaze (USA, Speicherort EU)`, t`Bilder, Dateien und Sprachnachrichten aus Crew, verschlüsselt abgelegt`, t`Dateispeicher`],
	['Cloudflare (USA)', t`IP-Adresse, Ton und Bild verschlüsselt`, t`Vermittelt Gespräche in Crew, damit sich Teilnehmer nicht gegenseitig die IP-Adresse zeigen`],
	[t`OpenRouter (USA) und Anbieter der KI-Modelle`, t`Nachrichten für Agenten in Crew`, t`Nur mit deiner Einwilligung`],
	['Apple, Google, Mozilla, Microsoft', t`Verschlüsselte Push-Meldungen und die Kennung deines Geräts beim Push-Dienst`, t`Je nach Browser, in den Apps Google (Firebase) oder Apple, nur wenn du Meldungen einschaltest`],
	['Open-Meteo', t`IP-Adresse und Koordinaten des Orts`, t`Wettervorhersage, direkt von deinem Gerät`],
	['CARTO', t`IP-Adresse und Kartenausschnitt`, t`Karte unter dem Regenradar`],
	['Amazon Web Services (USA)', t`IP-Adresse und Kartenausschnitt`, t`Höhendaten für die Berge auf der Wetterseite`]
];
/* eslint-enable lingui/no-unlocalized-strings */

export function Privacy() {
	return (
		<LegalPage href="/datenschutz" title={t`Datenschutzerklärung`}>
			<h2>{t`Wer verantwortlich ist`}</h2>
			<Address />
			<p><Trans>E-Mail: {mail}</Trans></p>

			<h2>{t`Das Wichtigste zuerst`}</h2>
			<ul>
				<li>{t`Die App zeigt keine Werbung und verkauft keine Daten. Dienste, die dich über andere Seiten hinweg verfolgen, gibt es nicht.`}</li>
				<li>{t`Ein Konto braucht nur einen Benutzernamen und ein Passwort, keine E-Mail-Adresse und keinen echten Namen.`}</li>
				<li>{t`Dein Finanzplan ist Ende-zu-Ende verschlüsselt, der Betreiber kann ihn nicht lesen. Nachrichten in Crew sind das nicht, außer in Unterhaltungen zu zweit, sobald beide ihre Schlüssel haben.`}</li>
				<li>{t`An eine KI geht von dir nur etwas, wenn du vorher zustimmst.`}</li>
				<li>
					<Trans>
						Dein Konto löschst du jederzeit selbst, <PageLink href="/konto-loeschen">hier</PageLink>.
					</Trans>
				</li>
			</ul>

			<h2>{t`Wenn du die App öffnest`}</h2>
			<p>
				<Trans>
					Der Server bekommt dabei deine IP-Adresse, die Uhrzeit und die aufgerufene Adresse, beim Wetter samt den Koordinaten des Orts. Ohne das käme keine Antwort bei dir an. Er steht bei Render, Standort <Fill of="region" />. Die Protokolle dort
					verschwinden nach höchstens 30 Tagen. Gegen Angriffe zählt der Server außerdem für kurze Zeit mit, wie oft von einer IP-Adresse Anmeldungen kommen. Rechtsgrundlage ist das berechtigte Interesse an
					einem sicheren Betrieb (Art. 6 Abs. 1 Buchst. f DSGVO).
				</Trans>
			</p>

			<p>{t`In den Apps für Handys fragt dein Gerät außerdem ab und zu, ob es eine neue Fassung gibt. Welche du hast, sagt es dabei nicht. Die App für Android von unserer eigenen Seite lädt neue Fassungen auch von diesem Server.`}</p>

			<h2>{t`Besucherstatistik`}</h2>
			<p>{t`Der Betreiber sieht, wie viele Besucher die App am Tag hat und aus welchen Ländern, soweit Cloudflare das Land mitteilt. Damit niemand doppelt zählt, macht der Server aus deiner IP-Adresse eine Prüfsumme. Darin steckt ein Zufallswert, der nur an diesem Tag gilt und dann gelöscht wird. Danach lässt sie sich keiner Adresse mehr zuordnen, und niemand kann sehen, ob du an zwei Tagen da warst. Die IP-Adresse selbst wird dafür nicht gespeichert und geht an niemanden. Bei angemeldeten Konten zählt der Server außerdem, welches Modul an welchem Tag wie oft benutzt wurde. Beides verschwindet nach 90 Tagen. Rechtsgrundlage ist das berechtigte Interesse, die App zu verbessern (Art. 6 Abs. 1 Buchst. f DSGVO). Du kannst dem widersprechen, eine E-Mail genügt.`}</p>

			<h2>{t`Dein Konto`}</h2>
			<p>{t`Dein Passwort und dein Recovery-Code verlassen dein Gerät nicht, außer einem alten Code, der mit SUPER beginnt. Der Server bekommt nur Werte, die dein Gerät daraus ausrechnet, und hebt davon einen Hash auf. Gespeichert werden außerdem dein Benutzername, deine Einstellungen, deine Module und wann du zuletzt aktiv warst. Das ist nötig, damit du die App nutzen kannst (Art. 6 Abs. 1 Buchst. b DSGVO). Es bleibt, bis du das Konto löschst.`}</p>

			<h2>{t`Was auf deinem Gerät liegt`}</h2>
			<p>{t`Die App selbst setzt keine Cookies. Sie legt im Speicher des Browsers ab, was sie braucht: deine Anmeldung (28 Tage gültig), Einstellungen und Kopien deiner Daten, damit sie auch ohne Netz funktioniert. Das ist für die App unbedingt nötig (§ 25 Abs. 2 Nr. 2 TDDDG). Beim Abmelden räumt sie deine Daten weg. Liegen bleiben Einstellungen, Änderungen, die noch nicht beim Server angekommen sind, und ein Vermerk ohne Namen, dass hier schon jemand angemeldet war.`}</p>

			<h2>{t`Die einzelnen Module`}</h2>
			<p>{t`Hier entsteht nur etwas, wenn du ein Modul benutzt. Rechtsgrundlage ist die Nutzung der App (Art. 6 Abs. 1 Buchst. b DSGVO), beim Standort deine Einwilligung im Browser (Buchst. a).`}</p>
			<h3>{t`Wetter`}</h3>
			<p>{t`Gespeichert werden deine Orte mit Koordinaten. Deinen Standort fragt die App nur ab, wenn du es erlaubst, merken tut sie ihn sich nur auf deinem Gerät. Die Vorhersage holt dein Gerät direkt bei Open-Meteo, dabei gehen Koordinaten und IP-Adresse dorthin. Für Radar, Warnungen, Messwerte und den Namen zu deinem Standort gehen die Koordinaten an den Server. Den Namen findet er in einer eigenen Liste. Sonst fragt er weitere Wetterdienste, ohne ihnen etwas über dich zu sagen. Für Warnungen außerhalb Deutschlands braucht er den Namen der Region und fragt dafür OpenStreetMap, mit Koordinaten, die auf rund zehn Kilometer gerundet sind. Open-Meteo löscht seine Protokolle nach eigenen Angaben nach 90 Tagen.`}</p>
			<h3>{t`Einkaufsliste`}</h3>
			<p>{t`Gespeichert werden Listen, Artikel, Vorlagen und wer wann was abgehakt hat, daraus entstehen Statistik und Vorschläge. Wer eine geteilte Liste mitbenutzt, sieht das auch. Den QR-Code zu einem Einladungslink zeichnet dein Gerät selbst.`}</p>
			<h3>{t`Finanzplan`}</h3>
			<p>{t`Dein Plan wird auf deinem Gerät verschlüsselt. Den Schlüssel dafür speichert der Server für jeden, der den Plan teilt, so verpackt, dass ihn nur das eigene Passwort oder der eigene Recovery-Code öffnet. Er kennt sonst nur, wer den Plan teilt und wann er gespeichert wurde. Frühere Stände bleiben 30 Tage, ebenfalls verschlüsselt. Auf Geräten, auf denen du angemeldet bist, liegt eine lesbare Kopie.`}</p>
			<h3>{t`Verbrauchstracker, Kryptokurse und Währungsrechner`}</h3>
			<p>{t`Gespeichert werden deine Zähler, Stände und Preise, deine ausgewählten Coins und Währungen. Die Kurse holt der Server, der Anbieter erfährt nichts über dich.`}</p>
			<h3>{t`Crew`}</h3>
			<ul>
				<li>{t`Gespeichert werden Nachrichten, Reaktionen, Bilder, Dateien, Sprachnachrichten und in welchen Kanälen du bist. Lesen können es die Mitglieder des Kanals.`}</li>
				<li>
					<Trans>
						<strong>Der Betreiber sieht in der App nur, was jemand meldet:</strong> diese eine Nachricht samt Bildern, Dateien und Sprachnachrichten, solange die Meldung offen ist. Kanäle und Unterhaltungen anderer kann er dort nicht
						öffnen. Technisch liegen unverschlüsselte Nachrichten aber lesbar in der Datenbank.
					</Trans>
				</li>
				<li>{t`Für Kosten und Grenzen der KI-Agenten sieht er, welche Konten, Server und offenen Kanäle sie nutzen, private Kanäle ohne Namen. Die Aufgabe eines selbst angelegten Agenten kann er lesen.`}</li>
				<li>{t`Während du schreibst oder eine Sprachnachricht aufnimmst, sehen die anderen „tippt…“ oder „nimmt auf…“. Gespeichert wird das nicht, und du kannst es in Crew unter „Du“ abschalten.`}</li>
				<li>{t`In Unterhaltungen zu zweit seht ihr an zwei Häkchen, bis wohin die andere Person gelesen hat. Dafür speichert der Server je Unterhaltung die letzte Nachricht, die ihr sehen dürft. Abschalten kannst du es in Crew unter „Du“, dann siehst du es auch bei anderen nicht mehr. Was du in dieser Zeit liest, gilt erst als gelesen, wenn du später wieder etwas Neues liest.`}</li>
				<li>{t`Bilder, Dateien und Sprachnachrichten bleiben, bis jemand sie löscht oder die eingestellte Frist des Kanals abläuft.`}</li>
				<li>{t`Ein Filter prüft Texte automatisch auf anstößige Wörter. Das passiert auf dem eigenen Server, bei verschlüsselten Texten auf deinem Gerät. Sprachnachrichten werden nicht ausgewertet und nicht mitgeschrieben.`}</li>
				<li>{t`Das Mikrofon ist nur an, solange du aufnimmst oder in einem Gespräch bist.`}</li>
				<li>{t`Haben in einer Unterhaltung zu zweit beide Geräte ihre Schlüssel, ist alles Neue darin Ende-zu-Ende verschlüsselt: Texte, Reaktionen, Bilder, Dateien und Sprachnachrichten. Das ist noch im Aufbau und nicht für alle Konten freigeschaltet. Der Server sieht dann, wer wem wann schreibt, welche Nachricht eine andere beantwortet und wie groß etwas ist, aber nicht was.`}</li>
				<li>{t`Von deinen Schlüsseln speichert der Server die öffentlichen und eine Fassung der privaten, die nur dein Passwort oder dein Recovery-Code öffnet. Beides kennt er nicht. Ein Passwort, das leicht zu erraten ist, schützt sie aber schlecht. Löschst du dein Konto, bleiben nur die öffentlichen, solange die andere Person sie für ihren Teil des Verlaufs braucht.`}</li>
				<li>{t`Meldest du eine verschlüsselte Nachricht, gibt dein Gerät ihren Text dafür frei, dazu die Schlüssel ihrer Anhänge. Die werden mit der Entscheidung gelöscht.`}</li>
				<li>{t`Meldungen enthalten eine Kopie des gemeldeten Texts und verschwinden 90 Tage nach der Entscheidung.`}</li>
				<li>{t`Gespräche gehen verschlüsselt über Cloudflare und werden nicht aufgezeichnet. Der Server speichert zu jedem, wer dabei war, wann es begann und wie lange es gedauert hat. Das steht danach im Verlauf, auch ein verpasster Anruf. Löschst du dein Konto, verschwindet dein Name dort.`}</li>
			</ul>
			<p>{t`Fürs Moderieren gilt das berechtigte Interesse an einem sicheren Ort für alle (Art. 6 Abs. 1 Buchst. f DSGVO) und die Pflicht, Meldungen zu bearbeiten (Buchst. c in Verbindung mit dem Digital Services Act).`}</p>

			<h2>{t`KI-Agenten in Crew`}</h2>
			<p>
				<Trans>
					Agenten sind Sprachmodelle anderer Firmen. Deine Nachrichten bekommen sie nur, wenn du zustimmst (Art. 6 Abs. 1 Buchst. a DSGVO). Was genau wohin geht, steht unter{' '}
					<PageLink href="/ki">„KI und deine Daten“</PageLink>. Dort nimmst du die Zustimmung auch wieder zurück. Was bis dahin geschehen ist, bleibt rechtmäßig.
				</Trans>
			</p>

			<h2>{t`Push-Meldungen`}</h2>
			<p>
				<Trans>
					Schaltest du sie ein, speichert der Server die Kennung deines Geräts beim Push-Dienst deines Browsers und schickt Meldungen darüber, verschlüsselt. In der App für Android ist dieser Dienst Firebase von Google, in der für iPhone und iPad der von Apple. Lesen können beide sie nicht, und sie erfahren erst von deinem Gerät, wenn du sie einschaltest. Ausschalten kannst du sie jederzeit unter{' '}
					<PageLink href="/benachrichtigungen">Benachrichtigungen</PageLink>. Rechtsgrundlage ist deine Einwilligung (Art. 6 Abs. 1 Buchst. a DSGVO).
				</Trans>
			</p>

			<h2>{t`Wer Daten bekommt`}</h2>
			<div className={s.table}>
				<table>
					<thead>
						<tr>
							<th scope="col">{t`Wer`}</th>
							<th scope="col">{t`Was`}</th>
							<th scope="col">{t`Wofür`}</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<th scope="row">
								<Fill of="database" />
							</th>
							<td>{t`Alles, was die App für dich speichert`}</td>
							<td>{t`Datenbank`}</td>
						</tr>
						{RECEIVERS.map(([who, what, why]) => (
							<tr key={who}>
								<th scope="row">{who}</th>
								<td>{what}</td>
								<td>{why}</td>
							</tr>
						))}
					</tbody>
				</table>
			</div>
			<p>{t`Einige dieser Firmen sitzen in den USA. Grundlage dafür ist der Angemessenheitsbeschluss der EU-Kommission (EU-US Data Privacy Framework), soweit die Firma danach zertifiziert ist, sonst sind es Standardvertragsklauseln. An Behörden gehen Daten nur, wenn ein Gesetz es verlangt.`}</p>

			<h2>{t`Wie lange etwas bleibt`}</h2>
			<p>
				<Trans>
					Bis du es löschst oder dein Konto löschst. Dann verschwindet alles sofort, was dir gehört, auch deine Nachrichten bei anderen. In den Sicherungen der Datenbank steht es noch, bis sie überschrieben sind:{' '}
					<Fill of="backups" />.
				</Trans>
			</p>

			<h2>{t`Deine Rechte`}</h2>
			<p>
				<Trans>
					Du kannst Auskunft über deine Daten verlangen, sie berichtigen, löschen, einschränken oder dir herausgeben lassen (Art. 15 bis 20 DSGVO). Was auf berechtigtem Interesse beruht, dem kannst du widersprechen
					(Art. 21 DSGVO). Einwilligungen kannst du jederzeit zurücknehmen. Schreib dafür an {mail}. Du kannst dich auch bei einer Datenschutzbehörde beschweren, zum Beispiel an deinem Wohnort (Art. 77 DSGVO).
				</Trans>
			</p>
			<p>{t`Entscheidungen mit rechtlichen Folgen trifft hier keine Maschine. Du musst nichts angeben, ohne Benutzername und Passwort gibt es aber kein Konto.`}</p>

			<h2>{t`Alter`}</h2>
			<p>{t`Ein Konto ist ab ${MIN_AGE} Jahren gedacht. Erfährt der Betreiber von einem Konto jüngerer Kinder, löscht er es.`}</p>
		</LegalPage>
	);
}
