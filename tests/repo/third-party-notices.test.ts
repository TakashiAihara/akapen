import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { collect, render } from '../../scripts/third-party-notices.ts';

/**
 * Which text each bundled package contributes to THIRD-PARTY-NOTICES.txt (#365), against
 * a fake node_modules so the cases do not move when a real dependency changes.
 */
const dir = mkdtempSync(join(tmpdir(), 'akapen-notices-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function pkg(name: string, files: Record<string, string>, license: unknown = 'MIT'): string {
  const root = join(dir, 'node_modules', name);
  mkdirSync(join(root, 'dist'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name, version: '1.2.3', license }));
  for (const [f, body] of Object.entries(files)) {
    if (body === '<dir>') mkdirSync(join(root, f), { recursive: true });
    else writeFileSync(join(root, f), body);
  }
  return `node_modules/${name}/dist/index.js`;
}

let metas = 0;
function meta(inputs: string[]): { path: string; cwd: string } {
  const path = join(dir, `meta-${metas++}.json`);
  writeFileSync(
    path,
    JSON.stringify({ inputs: Object.fromEntries([...inputs, 'src/own.ts'].map((i) => [i, {}])) }),
  );
  return { path, cwd: dir };
}

describe('third-party notices', () => {
  const withFiles = pkg('with-files', {
    LICENSE: 'licence text of with-files',
    'THIRD-PARTY-NOTICES.txt': 'Graphviz under EPL',
    'license-update.mjs': 'export const notALicence = 1',
    'LICENSE.JSON': '{"notALicence": 2}',
    NOTICE: '   \n',
    COPYING: '<dir>',
  });
  const readmeOnly = pkg('@scope/readme-only', {
    'README.md':
      '# x\n\n## License\n\nCopyright (c) 2016 Someone\n\nPermission is granted\n\n## Other\n\nnot this\n',
  });

  test('every licence and notice file is carried; scripts, data, empty files and directories named like one are not', () => {
    const out = render(collect([meta([withFiles, withFiles])]));
    expect(out).toContain('with-files 1.2.3 — MIT\n\nlicence text of with-files\n\nGraphviz under EPL\n');
    expect(out).not.toContain('notALicence');
    expect(out.match(/^with-files /gm)).toHaveLength(1);
  });

  test('a package with no licence file contributes its README licence section and nothing after it', () => {
    const out = render(collect([meta([readmeOnly])]));
    expect(out).toContain('Copyright (c) 2016 Someone\n\nPermission is granted');
    expect(out).not.toContain('not this');
  });

  test('a package with no licence text anywhere fails, naming it', () => {
    const bare = pkg('bare', { 'README.md': '## License\n\nMIT\n' });
    expect(() => collect([meta([withFiles, bare])])).toThrow('no licence text for bare@1.2.3');
  });

  test('a package with no text of its own uses the file kept in scripts/licenses, even over its README', () => {
    // @hono/valibot-validator ships no licence file and only "MIT" in its README.
    const hono = pkg('@hono/valibot-validator', {
      'README.md': '## License\n\nCopyright (c) the README guess\n',
    });
    const out = render(collect([meta([hono])]));
    expect(out).toContain('Yusuke Wada');
    expect(out).not.toContain('the README guess');
  });

  test('a bundle that contributed no third-party package fails, naming its metafile', () => {
    const empty = meta([]);
    expect(() => collect([meta([withFiles]), empty])).toThrow(`${empty.path} bundled no third-party package`);
  });

  test('packages come out in code-point order, by name and then version', () => {
    const names = ['b-pkg', 'B-pkg', 'a-pkg'].map((n) => pkg(n, { LICENSE: `licence of ${n}` }));
    const out = render(collect([meta(names)]));
    const order = [...out.matchAll(/^(\S+) 1\.2\.3 — /gm)].map((m) => m[1]);
    expect(order).toEqual(['B-pkg', 'a-pkg', 'b-pkg']);
  });

  test('a licence given as an object in package.json is not printed as one', () => {
    const old = pkg('old-style', { LICENSE: 'old licence' }, { type: 'MIT', url: 'x' });
    expect(render(collect([meta([old])]))).toContain('old-style 1.2.3 — see text\n');
  });
});
