import { CONTACT, MIN_AGE } from '$lib/legal/operator';
import { PageLink } from '../ui/PageLink';
import { Address, Fill, LegalPage } from './LegalPage';
import s from './legal.module.css';

const mail = <a href={`mailto:${CONTACT}`}>{CONTACT}</a>;

/** Who gets something, what, and why. Whoever adds a service adds a line here. */
const RECEIVERS: readonly (readonly [string, string, string])[] = [
	['Render (USA)', 'Alles, was zwischen App und Server läuft, samt IP-Adresse', 'Betreibt den Server, davor steht Cloudflare'],
	['Backblaze (USA, Speicherort EU)', 'Bilder und Dateien aus Crew, verschlüsselt abgelegt', 'Dateispeicher'],
	['Cloudflare (USA)', 'IP-Adresse, Ton und Bild verschlüsselt', 'Vermittelt Gespräche in Crew, damit sich Teilnehmer nicht gegenseitig die IP-Adresse zeigen'],
	['OpenRouter (USA) und Anbieter der KI-Modelle', 'Nachrichten für Agenten in Crew', 'Nur mit deiner Einwilligung'],
	['Apple, Google, Mozilla, Microsoft', 'Verschlüsselte Push-Meldungen und die Kennung deines Geräts beim Push-Dienst', 'Je nach Browser, nur wenn du Meldungen einschaltest'],
	['Open-Meteo', 'IP-Adresse und Koordinaten des Orts', 'Wettervorhersage, direkt von deinem Gerät'],
	['OpenStreetMap (Nominatim)', 'IP-Adresse und Koordinaten', 'Findet den Ortsnamen zu deinem Standort'],
	['CARTO', 'IP-Adresse und Kartenausschnitt', 'Karte unter dem Regenradar'],
	['Amazon Web Services (USA)', 'IP-Adresse und Kartenausschnitt', 'Höhendaten für die Berge auf der Wetterseite']
];

export function Privacy() {
	return (
		<LegalPage title="Datenschutzerklärung">
			<h2>Wer verantwortlich ist</h2>
			<Address />
			<p>E-Mail: {mail}</p>

			<h2>Das Wichtigste zuerst</h2>
			<ul>
				<li>Die App zeigt keine Werbung und verkauft keine Daten. Dienste, die dich über andere Seiten hinweg verfolgen, gibt es nicht.</li>
				<li>Ein Konto braucht nur einen Benutzernamen und ein Passwort, keine E-Mail-Adresse und keinen echten Namen.</li>
				<li>Dein Finanzplan ist Ende-zu-Ende verschlüsselt, der Betreiber kann ihn nicht lesen. Nachrichten in Crew sind das nicht.</li>
				<li>An eine KI geht von dir nur etwas, wenn du vorher zustimmst.</li>
				<li>
					Dein Konto löschst du jederzeit selbst, <PageLink href="/konto-loeschen">hier</PageLink>.
				</li>
			</ul>

			<h2>Wenn du die App öffnest</h2>
			<p>
				Der Server bekommt dabei deine IP-Adresse, die Uhrzeit und die aufgerufene Adresse, beim Wetter samt den Koordinaten des Orts. Ohne das käme keine Antwort bei dir an. Er steht bei Render, Standort <Fill of="region" />. Die Protokolle dort
				verschwinden nach höchstens 30 Tagen. Gegen Angriffe zählt der Server außerdem für kurze Zeit mit, wie oft von einer IP-Adresse Anmeldungen kommen. Rechtsgrundlage ist das berechtigte Interesse an
				einem sicheren Betrieb (Art. 6 Abs. 1 Buchst. f DSGVO).
			</p>

			<h2>Besucherstatistik</h2>
			<p>
				Der Betreiber sieht, wie viele Besucher die App am Tag hat und aus welchen Ländern, soweit Cloudflare das Land mitteilt. Damit niemand doppelt zählt, macht der Server aus deiner IP-Adresse eine Prüfsumme.
				Darin steckt ein Zufallswert, der nur an diesem Tag gilt und dann gelöscht wird. Danach lässt sie sich keiner Adresse mehr zuordnen, und niemand kann sehen, ob du an zwei Tagen da warst. Die IP-Adresse
				selbst wird dafür nicht gespeichert und geht an niemanden. Bei angemeldeten Konten zählt der Server außerdem, welches Modul an welchem Tag wie oft benutzt wurde. Beides verschwindet nach 90 Tagen.
				Rechtsgrundlage ist das berechtigte Interesse, die App zu verbessern (Art. 6 Abs. 1 Buchst. f DSGVO). Du kannst dem widersprechen, eine E-Mail genügt.
			</p>

			<h2>Dein Konto</h2>
			<p>
				Gespeichert werden dein Benutzername, dein Passwort und dein Wiederherstellungscode (beide nur als Hash, also nicht lesbar), deine Einstellungen, deine Module und wann du zuletzt aktiv warst. Das ist nötig,
				damit du die App nutzen kannst (Art. 6 Abs. 1 Buchst. b DSGVO). Es bleibt, bis du das Konto löschst.
			</p>

			<h2>Was auf deinem Gerät liegt</h2>
			<p>
				Die App selbst setzt keine Cookies. Sie legt im Speicher des Browsers ab, was sie braucht: deine Anmeldung (28 Tage gültig), Einstellungen und Kopien deiner Daten, damit sie auch ohne Netz funktioniert. Das ist
				für die App unbedingt nötig (§ 25 Abs. 2 Nr. 2 TDDDG). Beim Abmelden räumt sie deine Daten weg. Liegen bleiben Einstellungen und Änderungen, die noch nicht beim Server angekommen sind.
			</p>

			<h2>Die einzelnen Module</h2>
			<p>Hier entsteht nur etwas, wenn du ein Modul benutzt. Rechtsgrundlage ist die Nutzung der App (Art. 6 Abs. 1 Buchst. b DSGVO), beim Standort deine Einwilligung im Browser (Buchst. a).</p>
			<h3>Wetter</h3>
			<p>
				Gespeichert werden deine Orte mit Koordinaten. Deinen Standort fragt die App nur ab, wenn du es erlaubst, merken tut sie ihn sich nur auf deinem Gerät. Die Vorhersage holt dein Gerät direkt bei Open-Meteo,
				dabei gehen Koordinaten und IP-Adresse dorthin. Für Radar, Warnungen und Messwerte gehen die Koordinaten an den Server. Der fragt weitere Wetterdienste, ohne ihnen etwas über dich zu sagen. Open-Meteo löscht seine Protokolle nach eigenen Angaben nach 90 Tagen.
			</p>
			<h3>Einkaufsliste</h3>
			<p>
				Gespeichert werden Listen, Artikel, Vorlagen und wer wann was abgehakt hat, daraus entstehen Statistik und Vorschläge. Wer eine geteilte Liste mitbenutzt, sieht das auch.
				Den QR-Code zu einem Einladungslink zeichnet dein Gerät selbst.
			</p>
			<h3>Finanzplan</h3>
			<p>
				Dein Plan wird auf deinem Gerät verschlüsselt. Der Server kennt nur, wer ihn teilt und wann er gespeichert wurde. Frühere Stände bleiben 30 Tage, ebenfalls verschlüsselt. Auf Geräten, auf denen du
				angemeldet bist, liegt eine lesbare Kopie.
			</p>
			<h3>Verbrauchstracker, Kryptokurse und Währungsrechner</h3>
			<p>Gespeichert werden deine Zähler, Stände und Preise, deine ausgewählten Coins und Währungen. Die Kurse holt der Server, der Anbieter erfährt nichts über dich.</p>
			<h3>Crew</h3>
			<ul>
				<li>Gespeichert werden Nachrichten, Reaktionen, Bilder, Dateien und in welchen Kanälen du bist. Lesen können es die Mitglieder des Kanals.</li>
				<li>
					<strong>Der Betreiber sieht in der App nur, was jemand meldet:</strong> diese eine Nachricht samt Bildern und Dateien, solange die Meldung offen ist. Kanäle und Unterhaltungen anderer kann er dort nicht
					öffnen. Technisch liegen die Nachrichten aber lesbar in der Datenbank.
				</li>
				<li>
					Für Kosten und Grenzen der KI-Agenten sieht er, welche Konten, Server und offenen Kanäle sie nutzen, private Kanäle ohne Namen. Die Aufgabe eines selbst angelegten Agenten kann er lesen.
				</li>
				<li>Bilder und Dateien bleiben, bis jemand sie löscht oder die eingestellte Frist des Kanals abläuft.</li>
				<li>Ein Filter prüft Texte automatisch auf anstößige Wörter. Das passiert auf dem eigenen Server.</li>
				<li>Meldungen enthalten eine Kopie des gemeldeten Texts und verschwinden 90 Tage nach der Entscheidung.</li>
				<li>Gespräche gehen verschlüsselt über Cloudflare und werden nicht aufgezeichnet. Der Server weiß nur, wer gerade dabei ist.</li>
			</ul>
			<p>Fürs Moderieren gilt das berechtigte Interesse an einem sicheren Ort für alle (Art. 6 Abs. 1 Buchst. f DSGVO) und die Pflicht, Meldungen zu bearbeiten (Buchst. c in Verbindung mit dem Digital Services Act).</p>

			<h2>KI-Agenten in Crew</h2>
			<p>
				Agenten sind Sprachmodelle anderer Firmen. Deine Nachrichten bekommen sie nur, wenn du zustimmst (Art. 6 Abs. 1 Buchst. a DSGVO). Was genau wohin geht, steht unter{' '}
				<PageLink href="/ki">„KI und deine Daten“</PageLink>. Dort nimmst du die Zustimmung auch wieder zurück. Was bis dahin geschehen ist, bleibt rechtmäßig.
			</p>

			<h2>Push-Meldungen</h2>
			<p>
				Schaltest du sie ein, speichert der Server die Kennung deines Geräts beim Push-Dienst deines Browsers und schickt Meldungen darüber, verschlüsselt. Ausschalten kannst du sie jederzeit unter{' '}
				<PageLink href="/benachrichtigungen">Benachrichtigungen</PageLink>. Rechtsgrundlage ist deine Einwilligung (Art. 6 Abs. 1 Buchst. a DSGVO).
			</p>

			<h2>Wer Daten bekommt</h2>
			<div className={s.table}>
				<table>
					<thead>
						<tr>
							<th scope="col">Wer</th>
							<th scope="col">Was</th>
							<th scope="col">Wofür</th>
						</tr>
					</thead>
					<tbody>
						<tr>
							<th scope="row">
								<Fill of="database" />
							</th>
							<td>Alles, was die App für dich speichert</td>
							<td>Datenbank</td>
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
			<p>
				Einige dieser Firmen sitzen in den USA. Grundlage dafür ist der Angemessenheitsbeschluss der EU-Kommission (EU-US Data Privacy Framework), soweit die Firma danach zertifiziert ist, sonst sind es
				Standardvertragsklauseln. An Behörden gehen Daten nur, wenn ein Gesetz es verlangt.
			</p>

			<h2>Wie lange etwas bleibt</h2>
			<p>
				Bis du es löschst oder dein Konto löschst. Dann verschwindet alles sofort, was dir gehört, auch deine Nachrichten bei anderen. In den Sicherungen der Datenbank steht es noch, bis sie überschrieben sind:{' '}
				<Fill of="backups" />.
			</p>

			<h2>Deine Rechte</h2>
			<p>
				Du kannst Auskunft über deine Daten verlangen, sie berichtigen, löschen, einschränken oder dir herausgeben lassen (Art. 15 bis 20 DSGVO). Was auf berechtigtem Interesse beruht, dem kannst du widersprechen
				(Art. 21 DSGVO). Einwilligungen kannst du jederzeit zurücknehmen. Schreib dafür an {mail}. Du kannst dich auch bei einer Datenschutzbehörde beschweren, zum Beispiel an deinem Wohnort (Art. 77 DSGVO).
			</p>
			<p>Entscheidungen mit rechtlichen Folgen trifft hier keine Maschine. Du musst nichts angeben, ohne Benutzername und Passwort gibt es aber kein Konto.</p>

			<h2>Alter</h2>
			<p>{`Ein Konto ist ab ${MIN_AGE} Jahren gedacht. Erfährt der Betreiber von einem Konto jüngerer Kinder, löscht er es.`}</p>
		</LegalPage>
	);
}
