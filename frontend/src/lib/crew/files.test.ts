import { describe, expect, it } from 'vitest';
import { amountOf, attachedTo, titleOf } from './attached';
import { iconOf, isRisky, shownAs, sizeLabel, splitName } from './files';

const file = (name: string, mime = 'application/octet-stream') => ({ name, mime });

describe('Dateien', () => {
	it('trennt die Endung ab, damit sie immer zu lesen ist', () => {
		expect(splitName('Rechnung März.2027.pdf')).toEqual({ base: 'Rechnung März.2027', ending: '.pdf' });
		expect(splitName('.env')).toEqual({ base: '.env', ending: '' });
		expect(splitName('README')).toEqual({ base: 'README', ending: '' });
		expect(splitName('Satz. mit einem Punkt mitten drin')).toEqual({ base: 'Satz. mit einem Punkt mitten drin', ending: '' });
	});

	it('nennt Größen, wie man sie sagt', () => {
		expect([1, 1536, 800_000, 2_516_582, 26_214_400].map(sizeLabel)).toEqual(['1 KB', '2 KB', '781 KB', '2,4 MB', '25 MB']);
	});

	it('glaubt nur dem Server, dass etwas ein PDF ist', () => {
		expect(shownAs(file('plan.pdf', 'application/pdf')).kind).toBe('pdf');
		expect(shownAs(file('plan.pdf'))).toEqual({ kind: 'other', type: 'application/octet-stream' });
	});

	it('gibt nichts einen Typ, mit dem es als Seite laufen könnte', () => {
		for (const name of ['a.html', 'a.svg', 'a.xhtml', 'a.js', 'a.xml', 'a']) expect(shownAs(file(name)).type).toBe('application/octet-stream');
	});

	it('spielt Videos und Töne ab', () => {
		expect(shownAs(file('IMG_1.MOV'))).toEqual({ kind: 'video', type: 'video/quicktime' });
		expect(shownAs(file('memo.m4a')).kind).toBe('audio');
	});

	it('wählt ein passendes Symbol', () => {
		expect([file('a.zip'), file('a.XLSX'), file('a.docx'), file('a.mp4'), file('a.pdf', 'application/pdf'), file('a.xyz')].map(iconOf)).toEqual(['file-zip', 'file-xls', 'file-text', 'file-video', 'file-pdf', 'file']);
	});

	it('erkennt eine Sprachnachricht an ihrer Länge, nicht am Namen', () => {
		const spoken = { name: 'Sprachnachricht 2026-12-30 14.05.webm', mime: 'application/octet-stream', size: 340_000, length_ms: 42_300, wave: '' };
		expect(shownAs(spoken)).toEqual({ kind: 'audio', type: 'audio/webm' });
		expect(shownAs({ ...spoken, name: 'a.m4a' }).type).toBe('audio/mp4');
		expect([titleOf(spoken), amountOf(spoken), iconOf(spoken)]).toEqual(['Sprachnachricht', '0:42 · 332 KB', 'microphone']);
		expect([titleOf(file('plan.pdf')), amountOf({ size: 340_000 }), shownAs(file('film.webm')).kind]).toEqual(['plan.pdf', '332 KB', 'video']);
	});

	it('sagt in einem Zitat, was es war', () => {
		expect([attachedTo({ has_images: true, has_files: true }), attachedTo({ has_images: false, has_files: true, has_voice: true }), attachedTo({ has_images: false, has_files: true }), attachedTo({ has_images: false })]).toEqual(['Bild', 'Sprachnachricht', 'Datei', '']);
	});

	it('nennt große Mengen in GB', () => {
		expect([sizeLabel(900), sizeLabel(1.5 * 1024 * 1024), sizeLabel(1024 ** 3), sizeLabel(1.234 * 1024 ** 3)]).toEqual(['1 KB', '1,5 MB', '1 GB', '1,23 GB']);
	});

	it('warnt vor dem, was beim Öffnen etwas tut', () => {
		expect(['setup.EXE', 'Rechnung.pdf.scr', 'seite.html', 'makro.xlsm'].every(isRisky)).toBe(true);
		expect(['plan.pdf', 'foto.jpg', 'liste.xlsx', 'README'].some(isRisky)).toBe(false);
	});
});
