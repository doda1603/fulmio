import { t } from '@lingui/core/macro';

/** Script for the iOS app Scriptable: shows the weather of the default place as a widget. */
export function buildWidgetScript(apiBaseUrl: string, token: string): string {
  return `// Fulmio weather widget for Scriptable
const request = new Request(${JSON.stringify(`${apiBaseUrl}/widget`)});
request.headers = { "X-Widget-Token": ${JSON.stringify(token)} };
const data = await request.loadJSON();

const widget = new ListWidget();
widget.backgroundColor = new Color("#0f172a");
widget.refreshAfterDate = new Date(Date.now() + 30 * 60 * 1000);

const place = widget.addText(data.place ?? ${JSON.stringify(t`Wetter`)});
place.font = Font.semiboldSystemFont(13);
place.textColor = Color.white();
place.lineLimit = 1;

const now = widget.addText(data.temperature == null ? "–" : Math.round(data.temperature) + "°");
now.font = Font.boldSystemFont(40);
now.textColor = Color.white();

const line = widget.addText(data.summary ?? data.error ?? "");
line.font = Font.systemFont(12);
line.textColor = new Color("#cbd5e1");
line.lineLimit = 2;

if (data.warning) {
  const warning = widget.addText("⚠️ " + data.warning);
  warning.font = Font.semiboldSystemFont(11);
  warning.textColor = new Color("#fbbf24");
  warning.lineLimit = 2;
}

Script.setWidget(widget);
if (!config.runsInWidget) await widget.presentSmall();
Script.complete();
`;
}
