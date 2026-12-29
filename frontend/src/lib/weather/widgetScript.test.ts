import { describe, expect, it } from 'vitest';
import { buildWidgetScript } from './widgetScript';

describe('buildWidgetScript', () => {
  it('setzt Adresse und Zugang ein', () => {
    const script = buildWidgetScript('https://example.test/api', 'abc123');
    expect(script).toContain('new Request("https://example.test/api/widget")');
    expect(script).toContain('"X-Widget-Token": "abc123"');
  });

  it('maskiert Anführungszeichen', () => {
    expect(buildWidgetScript('https://example.test/api', 'a"b')).toContain('"a\\"b"');
  });
});
