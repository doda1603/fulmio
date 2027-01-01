// Linter, `npm run lint`: the rules of React, what the React Compiler leaves alone, and
// accessibility, about which React says nothing by itself. Types are up to `npm run check`.
import a11y from 'eslint-plugin-jsx-a11y';
import lingui from 'eslint-plugin-lingui';
import hooks from 'eslint-plugin-react-hooks';
import ts from 'typescript-eslint';

/**
 * The React Compiler does not know tagged templates with a value in them (t`Noch ${days} Tage`). In the
 * build Lingui has replaced them before it runs, the linter reads the plain file: it would pass over the
 * whole component. So it gets t(`…`) to see, the lines stay where they are.
 */
const texts = {
	meta: { name: 'texts', version: '1' },
	preprocess(text) {
		if (!text.includes('@lingui/core/macro')) return [text];
		const spots = [];
		const visit = (node) => {
			if (!node || typeof node !== 'object') return;
			if (Array.isArray(node)) return node.forEach(visit);
			if (node.type === 'TaggedTemplateExpression' && node.tag.name === 't') spots.push([node.quasi.range[0], '('], [node.quasi.range[1], ')']);
			for (const key in node) if (key !== 'parent') visit(node[key]);
		};
		visit(ts.parser.parseForESLint(text, { range: true, ecmaFeatures: { jsx: true } }).ast.body);
		for (const [at, sign] of spots.sort((a, b) => b[0] - a[0])) text = text.slice(0, at) + sign + text.slice(at);
		return [text];
	},
	postprocess: ([messages]) => messages
};

const reactFiles = ['src/**/*.tsx', 'src/components/**/*.ts', 'src/lib/react/**/*.ts'];

/** What is translated. A module joins in when all of its texts are, from then on a forgotten one is an error. */
const translated = [
	'src/components/*.tsx',
	'src/components/{account,auth,consent,consumption,crew,dashboard,getApp,modules,navbar,push,settings,shopping,ui}/**/*.{ts,tsx}',
	'src/{components,lib}/legal/*.{ts,tsx}',
	'src/routes/*.tsx',
	'src/lib/{accountDeletion,aiConsent,authForm,authService,dashboardInsights,dashboardService,moduleCatalog,moduleSaver,moduleSelection,navItems,pushService}.ts',
	'src/lib/{consumption,shopping,solar}*.ts',
	'src/lib/{account,crew,i18n,push,react}/*.ts',
	'src/{components,lib}/{financePlan,weather}/**/*.{ts,tsx}',
	'src/components/{admin,courses,forex}/**/*.{ts,tsx}',
	'src/lib/{adminInsights,adminService,coursesService,currencies,forexService,financePlanPush,financePlanService}.ts',
	'src/lib/{bathymetry,consensusWeights,dwdPollen,favorites,geocoding,geolocation,marine,weather}Service.ts'
];

/** Not texts, although they look like it */
const later = [
	// Names of regions and code for the graphics card
	'src/lib/weather/{consensusTerrain,widgetScript}.ts',
	'src/lib/weather/world/{renderer,shaders,showRenderer,shows/*}.ts',
	'src/lib/weather/__tests__/*.ts',
	'src/lib/financePlan/__tests__/*.ts',
	// Words to understand what is typed, one set per language
	'src/lib/shoppingAmounts.ts',
	'src/**/testData.ts',
	'src/**/*.test.{ts,tsx}'
];

// A string counts as a text if it has an umlaut, a German quote, a common German word or starts like a
// sentence. Everything else is class names, addresses and keys. Names are the same in every language.
const NAMES = 'Deutsch|English|Crew|Fulmio|Dashboard|System|Online|Offline|Phosphor|Mona Sans|Made with|Chrome|Safari|Firefox|Edge|Browser|Google Chrome|Microsoft Edge|Samsung Internet|Service Worker|Open Source|GitHub|Authorization|Content-Disposition|Failed to fetch|DWD|Point|Files|Offer|Web|Bearer|Minor|Moderate|Severe|Extreme';
const WORDS = 'der|die|das|und|nicht|ein|eine|ist|für|mit|von|zu|auf|im|bei|noch|kein|keine|wird|du|dein|deine|hier|alle|oder|nur|mehr|am|ab|bis|aus|heute|jetzt|Uhr';
const NOT_A_TEXT = `^(?![\\s\\S]*[äöüßÄÖÜ„])(?![\\s\\S]*(?:^|[\\s(])(?:${WORDS})(?:[\\s.,:!?)…]|$))(?!\\W*[A-Z][a-z]{2,}(?:[\\s.!?:…-]|$))`;

// The rule above cannot tell one small word from a key. Here its place gives it away: shown as it is,
// said by a screen reader, or behind a value (`${name} speichern`).
const SHOWN = [
	`JSXElement > JSXExpressionContainer > :matches(ConditionalExpression, LogicalExpression) > Literal[value=/[a-zäöü]{3}/i]:not([value=/^(?:${NAMES}|kWh)$/])`,
	`JSXAttribute[name.name=/^(?:placeholder|title|alt|label|aria-label)$/] > Literal[value=/[a-zäöü]{3}|z\\.B/i]:not([value=/^(?:${NAMES}|FULMIO-[X-]+)$/])`,
	'TemplateLiteral:not(CallExpression[callee.name=/^(?:t|plural)$/] *):not(TaggedTemplateExpression > *):not(JSXAttribute[name.name=/class/i] *):not(Property[key.name=/class/i] *) > TemplateElement[value.raw=/^(?!.*(?:[a-z]-[a-z0-9(]|:\\/|^[a-z]+:?$|^[\\s±°]*(?:kWh?|[KMG]B|ms|min|ct|W\\/m²|[kcm]?m(?:\\/h)?|°?C|hPa|Bearer|all|px[, ]*\\S*)[\\s·]*$|(?:scale|rotate|inset)\\(|base64|HTTP |deg[),]|px round|Failed to)).*(?:^|[\\s(])[A-Za-zÄÖÜäöüß]{2,}(?:[\\s.,!?…:)]|$)/]'
];

export default [
	{
		files: reactFiles,
		processor: texts,
		languageOptions: { parser: ts.parser },
		linterOptions: { reportUnusedDisableDirectives: 'error' }
	},
	{
		// The rules of React, checked by the React Compiler itself
		files: reactFiles,
		plugins: { 'react-hooks': hooks },
		rules: {
			...hooks.configs['recommended-latest'].rules,
			'react-hooks/exhaustive-deps': 'error',
			// Not in the recommended set: code the compiler does not understand and leaves
			// alone without a word. It still runs, but nothing in it is memoized.
			'react-hooks/invariant': 'error',
			'react-hooks/syntax': 'error',
			'react-hooks/todo': 'error',
			'react-hooks/unsupported-syntax': 'error'
		}
	},
	{
		files: reactFiles,
		plugins: { 'jsx-a11y': a11y },
		rules: {
			...a11y.flatConfigs.recommended.rules,
			// Our labels hold a title and a line below it, so the text sits deeper
			'jsx-a11y/label-has-associated-control': ['error', { depth: 4 }]
		}
	},
	{
		// Texts nobody would find in src/locales, see lingui.config.ts
		files: translated,
		ignores: later,
		languageOptions: { parser: ts.parser },
		plugins: { lingui },
		rules: {
			'lingui/no-unlocalized-strings': [
				'error',
				{ ignore: [NOT_A_TEXT, `^\\W*(?:${NAMES})\\W*(?:\\| Fulmio)?$`], ignoreNames: [{ regex: { pattern: 'class', flags: 'i' } }, 'type', 'id', 'key', 'FONT', 'feld', 'kategorie', 'konto', 'app'], ignoreFunctions: ['t', 'plural', 'console.*', 'DOMException'] }
			],
			'no-restricted-syntax': ['error', ...SHOWN.map((selector) => ({ selector, message: 'A text nobody translates, write it with t`…`' }))]
		}
	}
];
