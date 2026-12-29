import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import golden from './__tests__/golden.json';
import { FIXED_NOW, fixtureCases } from './__tests__/fixtures';
import { axisEur, eur, eurC, fmtInput, idxToYm, monthLong, monthShort, niceTicks, nowIdx, parseNum, pct, ymToIdx } from './format';
import { beispielDaten, normalize } from './model';
import { evalEtappen, renteEtappe, renteFruehestens, renteRechnen, simulate } from './simulate';
import { rlJahr, ruecklagenRechnen, topfName } from './ruecklagen';

/*
 * The reference values in __tests__/golden.json were computed by the original Finanzplan.html
 * (standalone app, as of December 15, 2026), with the same data sets as here. The calculation core
 * was ported to TypeScript unchanged: every deviation is a bug in the port, not
 * new behavior. Whoever changes the calculation on purpose regenerates the values and says why in the commit.
 *
 * One deliberate change since the original: "heutiges Geld" (pension, purchasing power, reserve) refers
 * to the current month, in the original to the start of the plan. For the comparison, `simulate` sets the
 * reference to the start of the plan here, otherwise it calculates exactly as in the app. The new reference is
 * checked by simulate.test.ts.
 *
 * Second deliberate change: the original took at most four scenarios, the app takes eight
 * (model.test.ts). For the comparison `normalize` therefore only gets the first four, and a
 * color from 4 on counts as invalid, as in the original.
 */

type Roh = { farbe?: unknown } | null;
const wieImOriginal = (s: Roh) => (s && typeof s.farbe === 'number' && s.farbe >= 4 ? { ...s, farbe: undefined } : s);

const api = {
	normalize: (d: Parameters<typeof normalize>[0]) =>
		normalize(Array.isArray(d?.szenarien) ? { ...d, szenarien: d.szenarien.slice(0, 4).map(wieImOriginal) } : d),
	beispielDaten,
	simulate: (...[sz, ist, buchungen, rg, opts]: Parameters<typeof simulate>) => simulate(sz, ist, buchungen, rg, { heute: ymToIdx(sz.grund.startmonat), ...opts }),
	evalEtappen,
	renteRechnen,
	renteFruehestens,
	renteEtappe,
	ruecklagenRechnen,
	rlJahr,
	topfName,
	eur,
	eurC,
	pct,
	axisEur,
	parseNum,
	fmtInput,
	niceTicks,
	monthLong,
	monthShort,
	idxToYm,
	ymToIdx,
	nowIdx,
	setApp: () => {},
};

describe('Finanzplan: Rechenkern wie in der ursprünglichen App', () => {
	let out: Record<string, unknown>;
	beforeAll(() => {
		vi.useFakeTimers();
		vi.setSystemTime(FIXED_NOW);
		// as when the reference was generated: via JSON, so that NaN, undefined and Float64Array look the same
		out = JSON.parse(JSON.stringify(fixtureCases(api)));
	});
	afterAll(() => vi.useRealTimers());

	it.each(Object.keys(golden))('%s', (key) => {
		expect(out[key]).toEqual((golden as Record<string, unknown>)[key]);
	});
});
