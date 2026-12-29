// Linter, `npm run lint`: the rules of React, what the React Compiler leaves alone, and
// accessibility, about which React says nothing by itself. Types are up to `npm run check`.
import a11y from 'eslint-plugin-jsx-a11y';
import hooks from 'eslint-plugin-react-hooks';
import ts from 'typescript-eslint';

const reactFiles = ['src/**/*.tsx', 'src/components/**/*.ts', 'src/lib/react/**/*.ts'];

export default [
	{
		files: reactFiles,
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
	}
];
