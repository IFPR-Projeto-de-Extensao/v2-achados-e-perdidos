/**
 * Vitest Configuration — LOCALIZA+ v1.10.13
 *
 * Separação explícita de escopos de teste:
 * A. Suítes convencionais Vitest (src/**\/*.{test,spec}.{ts,tsx}) -> executadas por `npm test` / `npx vitest run`.
 * B. Scripts independentes de auditoria (scripts/audit/**\/*.test.mjs) -> usam `node:test`, excluídos aqui
 *    e preservados para execução dedicada via `npm run test:audit` (ou scripts individuais `test:audit:*`).
 * C. Testes do Cloud Firestore Emulator (src/**\/*.emulator.test.ts e claimsRulesHomologation.test.ts) ->
 *    continuam descobertos pelo Vitest (ficam SKIPPED sem JDK 17/21 e Emulator ativo; nunca contabilizados como aprovados)
 *    e também possuem atalho dedicado `npm run test:emulator`.
 */

import { defineConfig, configDefaults } from 'vitest/config';
import path from 'path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, '.'),
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'src/**/*.spec.{ts,tsx}'],
    exclude: [
      ...configDefaults.exclude,
      'scripts/audit/**/*.mjs',
      'scripts/audit/**/*.test.mjs',
    ],
  },
});
