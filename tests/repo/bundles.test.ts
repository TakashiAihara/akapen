import { existsSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/**
 * The browser bundles, and the one of them that can silently gain megabytes.
 *
 * `dbml.js` turns DBML into DOT with `@dbml/parse`, the official parser on its own. The
 * same project's `@dbml/core` wraps that parser with SQL importers and an antlr4 runtime,
 * and bundles to 15.7MB against about 485KB, for code this entry never calls. Nothing on
 * screen would change if an import reached for it, which is why it needs a test rather
 * than a comment.
 *
 * The numbers are ceilings with room to grow, not the measurements themselves. A bundle
 * drifting up by a few KB is ordinary; the failure being guarded against is an order of
 * magnitude.
 */
const CEILINGS: Record<string, number> = {
  'app.js': 200 * 1024,
  'dbml.js': 1024 * 1024,
  'graphviz.js': 1.5 * 1024 * 1024,
  'mermaid.js': 5 * 1024 * 1024,
};

const dist = fileURLToPath(new URL('../../packages/web/dist/', import.meta.url));

describe('browser bundles', () => {
  test.each(Object.entries(CEILINGS))('%s stays under its ceiling', (name, ceiling) => {
    const path = `${dist}${name}`;
    // Built by `bun run build:web`, which CI's unit job and the pre-push hook both run
    // ahead of the suite. Skipping when it is absent would turn a missing build into a
    // passing check, so this says so instead.
    expect(existsSync(path), `${name} is not built; run bun run build:web`).toBe(true);
    expect(statSync(path).size).toBeLessThan(ceiling);
  });
});
