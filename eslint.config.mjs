import { fixupConfigRules } from '@eslint/compat';
import nextPlugin from '@next/eslint-plugin-next';
import nextBase from 'eslint-config-next';
import nextTypescript from 'eslint-config-next/typescript';

const config = [
  {
    ignores: [
      '.next/**',
      '.next-dev-admin/**',
      '.next-d1/**',
      '.next-demo/**',
      '.wrangler/**',
      '.open-next/**',
      'spikes/**',
      'node_modules/**',
      'next-env.d.ts',
      '.env*/**',
      'coverage/**',
      'playwright-report/**',
      'test-results/**',
      'Nicomaru/**',
      'Nicomaru-1/**',
      // ローカル専用の作業フォルダ（worktree・調査用コピー）。リポジトリには含まれない。
      '.claude/worktrees/**',
      '.codex-work/**',
      '.work/**',
      '.isolated/**',
      '_isolated/**',
      '_sessions/**',
      '.local-review/**',
      '.local-archive/**',
      '.spike-qr/**',
    ],
  },
  // Next 16 exports flat configs, but the pinned Next 14 plugin's vitals config is legacy.
  // The base config already registers that plugin; apply only its vitals rules here,
  // limited to the same files so other extensions (e.g. .cjs) never see unregistered rules.
  ...fixupConfigRules([
    ...nextBase,
    {
      files: nextBase.find((entry) => entry.plugins?.['@next/next']).files,
      rules: nextPlugin.configs['core-web-vitals'].rules,
    },
    ...nextTypescript,
  ]),
  // リンクは先読みを止めた共通部品を使う（#898）。
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/components/Link.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'next/link',
              message: "先読みを止めた '@/components/Link' を使う（#898）。",
            },
          ],
        },
      ],
    },
  },
];

export default config;
