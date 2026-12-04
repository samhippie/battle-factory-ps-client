// @ts-check

import { configs, configure, globals } from './eslint-ps-standard.mjs';

export default configure([
	{
		ignores: [
			'caches/',
			'play.pokemonshowdown.com/src/battle-log-misc.js',
			'play.pokemonshowdown.com/js/',
		],
	},
	{
		name: "JavaScript for Node",
		files: [
			'*.mjs', // look mom I'm linting myself!
			'build-tools/*.js',
			'build-tools/update',
			'build-tools/deploy',
			'build-tools/build-*',
			'test/run',
		],
		extends: [configs.js],
		languageOptions: {
			globals: {
				...globals.builtin,
				...globals.node,
			},
		},
		rules: {
		},
	},
	{
		name: "TypeScript",
		files: [
			'play.pokemonshowdown.com/src/*.ts',
			'play.pokemonshowdown.com/src/*.tsx',
		],
		extends: [configs.es3ts],
		languageOptions: {
			parserOptions: {
				projectService: true,
				tsconfigRootDir: import.meta.dirname,
			},
		},
		rules: {
			// temporary
			"prefer-const": "off",
			// we use these for grouping
			"@stylistic/padded-blocks": "off",
			// too many of these on client
			"@typescript-eslint/no-floating-promises": "off",
			// we use these for animations
			"@typescript-eslint/unbound-method": "off",
			"@typescript-eslint/restrict-template-expressions": ["error", {
				allow: [
					{ name: ['Error', 'URL', 'URLSearchParams'], from: 'lib' },
					{ name: ['ModifiableValue'], from: 'file' },
				],
				allowBoolean: false, allowNever: false, allowNullish: false, allowRegExp: false,
			}],
		},
	},
]);
