/**
 * Print the licence notices of every third-party package that ends up in the binary.
 *
 * The binary embeds minified bundles, so the notices their packages ship are gone from
 * what we distribute; some of them (Graphviz inside @hpcc-js/wasm-graphviz is EPL-2.0)
 * ask for the notice to travel with the object code. release.yml attaches this output
 * to every release next to the binaries, and ci runs it so a new dependency with no
 * licence text fails before it is merged rather than when main is released.
 *
 * The package list comes from the bundler's own metafiles, not from package.json, so it
 * is exactly what was bundled: transitive packages included, dev-only ones left out.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// import.meta.url rather than import.meta.dir: the tests import this under vitest on node.
const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..');
const OVERRIDES = join(HERE, 'licenses');
const NOTICE_FILE = /^(licen[cs]e|copying|notice|third-party-notices)([-.][\w.-]*)?$/i;
const SCRIPT_FILE = /\.(m?js|cjs|ts)$/;

type Pkg = { name: string; version: string; license: string; texts: string[] };
type Manifest = { name: string; version: string; license?: string };

/** The package directory that owns a bundled file: the nearest package.json with a name. */
function owner(file: string): string {
  for (let d = dirname(file); d !== dirname(d); d = dirname(d)) {
    const manifest = join(d, 'package.json');
    if (existsSync(manifest) && (JSON.parse(readFileSync(manifest, 'utf8')) as Partial<Manifest>).name)
      return d;
  }
  throw new Error(`no package.json above ${file}`);
}

/** The text under a README's "License" heading, for packages that ship no licence file. */
function readmeLicence(dir: string): string | undefined {
  const readme = readdirSync(dir).find((n) => /^readme(\.md)?$/i.test(n));
  if (!readme) return undefined;
  const section = /^#+\s*licen[cs]e\s*$([\s\S]*?)(?=^#+\s|(?![\s\S]))/im.exec(
    readFileSync(join(dir, readme), 'utf8'),
  );
  const body = section?.[1]?.trim();
  // A bare "MIT" names the licence but carries no copyright line to reproduce.
  return body && /copyright/i.test(body) ? body : undefined;
}

/** A bundler metafile and the directory its input paths are relative to (where it ran). */
export type Metafile = { path: string; cwd: string };

export function collect(metas: Metafile[]): Pkg[] {
  const dirs = new Set<string>();
  for (const { path, cwd } of metas) {
    const { inputs } = JSON.parse(readFileSync(path, 'utf8')) as { inputs: Record<string, unknown> };
    for (const input of Object.keys(inputs)) {
      if (input.includes('node_modules/')) dirs.add(owner(resolve(cwd, input)));
    }
  }
  const pkgs: Pkg[] = [];
  const missing: string[] = [];
  for (const dir of dirs) {
    const m = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;
    const files = readdirSync(dir).filter((n) => NOTICE_FILE.test(n) && !SCRIPT_FILE.test(n));
    const override = join(OVERRIDES, `${m.name.replace('/', '__')}.txt`);
    const texts = files.length
      ? files.map((n) => readFileSync(join(dir, n), 'utf8').trim())
      : [readmeLicence(dir) ?? (existsSync(override) ? readFileSync(override, 'utf8').trim() : '')].filter(
          Boolean,
        );
    if (texts.length === 0) missing.push(`${m.name}@${m.version}`);
    pkgs.push({ name: m.name, version: m.version, license: m.license ?? 'see text', texts });
  }
  if (missing.length) {
    throw new Error(
      `no licence text for ${missing.join(', ')}: add the upstream licence as scripts/licenses/<name, / as __>.txt`,
    );
  }
  return pkgs.toSorted((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));
}

export function render(pkgs: Pkg[]): string {
  const head =
    'akapen bundles the third-party software listed below. Each entry reproduces the\n' +
    'notices that package ships.\n';
  return [
    head,
    ...pkgs.map(
      (p) => `${'='.repeat(78)}\n${p.name} ${p.version} (${p.license})\n\n${p.texts.join('\n\n')}\n`,
    ),
  ].join('\n');
}

/** Bundle the CLI and the browser side the way release.yml does, keeping only the metafiles. */
function metafiles(dir: string): Metafile[] {
  const run = (args: string[]) => {
    const r = Bun.spawnSync(args, { cwd: ROOT, stderr: 'pipe' });
    if (r.exitCode !== 0) throw new Error(`${args.join(' ')} failed\n${r.stderr.toString()}`);
  };
  const cli = join(dir, 'cli.json');
  const web = join(dir, 'web.json');
  run([
    'bun',
    'build',
    'packages/cli/src/cli.ts',
    '--target',
    'bun',
    '--outdir',
    join(dir, 'cli'),
    `--metafile=${cli}`,
  ]);
  run(['bun', 'run', '--cwd', 'packages/web', 'build', `--metafile=${web}`]);
  return [
    { path: cli, cwd: ROOT },
    { path: web, cwd: join(ROOT, 'packages', 'web') },
  ];
}

if (import.meta.main) {
  const dir = mkdtempSync(join(tmpdir(), 'akapen-notices-'));
  try {
    process.stdout.write(render(collect(metafiles(dir))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
