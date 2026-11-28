import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

// Values with a meaning of their own are named once and referred to by name.
const DOMAIN_VALUES =
  '/^(asc|desc|queued|extracting|extracted|failed|superseded|pending|approved|corrected|carried_over|approve|correct|money|percent|refusal|end_turn|max_tokens|skipped|discarded)$/';
const USED_AS_A_VALUE =
  ':matches(BinaryExpression, Property, ArrayExpression, ConditionalExpression, ReturnStatement, LogicalExpression, AssignmentExpression, VariableDeclarator, SwitchCase)';

const SOURCE = ['apps/*/src/**/*.{ts,tsx}', 'packages/*/src/**/*.ts'];
// Tests keep literals on purpose: they check the actual values that are stored and sent.
const TESTS = ['**/*.test.ts', '**/testing.ts'];

export default defineConfig(
  globalIgnores(['**/dist/**', '**/.turbo/**']),
  js.configs.recommended,
  tseslint.configs.recommended,
  {
    files: SOURCE,
    ignores: TESTS,
    rules: {
      '@typescript-eslint/no-magic-numbers': ['error', { ignore: [0, 1], ignoreEnums: true, ignoreNumericLiteralTypes: true }],
    },
  },
  {
    files: SOURCE,
    // shared/src/index.ts is where the named values are defined.
    ignores: [...TESTS, 'packages/shared/src/index.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: `${USED_AS_A_VALUE} > Literal[value=${DOMAIN_VALUES}]`,
          message: 'Use a named constant (@lomi/shared, Prisma.SortOrder) instead of a raw value.',
        },
      ],
    },
  },
);
