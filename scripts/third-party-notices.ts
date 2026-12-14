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
 * is exactly what was bundled: transitive packages included, dev-only ones left out. The
 * Bun runtime that `--compile` wraps around them is in no metafile, so its own LICENSE.md
 * (it statically links LGPL-2 JavaScriptCore) is fetched for the version .tool-versions
 * pins and added as one more entry.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import type { Dirent } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// import.meta.url rather than import.meta.dir: the tests import this under vitest on node.
const HERE = fileURLToPath(new URL('.', import.meta.url));
const ROOT = join(HERE, '..');
const OVERRIDES = join(HERE, 'licenses');
const NOTICE_FILE = /^(licen[cs]e|copying|notice|third-party-notices)([-.][\w.-]*)?$/i;
const SCRIPT_FILE = /\.([cm]?[jt]s|json|map)$/i;

type Pkg = { name: string; version: string; license: string; texts: string[] };
type Manifest = { name: string; version: string; license?: unknown };
const key = (p: Pkg): string => `${p.name}\0${p.version}`;

/** The package directory that owns a bundled file: the nearest package.json with a name. */
function owner(file: string): string {
  for (let d = dirname(file); d !== dirname(d); d = dirname(d)) {
    const manifest = join(d, 'package.json');
    if (existsSync(manifest) && (JSON.parse(readFileSync(manifest, 'utf8')) as Partial<Manifest>).name)
      return d;
  }
  throw new Error(`no package.json above ${file}`);
}

/** Regular files only, in code-point order so the output is the same on every filesystem. */
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e: Dirent) => e.isFile())
    .map((e) => e.name)
    .toSorted();
}

/** The text under a README's "License" heading, for packages that ship no licence file. */
function readmeLicence(dir: string): string | undefined {
  const readme = files(dir).find((n) => /^readme(\.md)?$/i.test(n));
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
    const before = dirs.size;
    for (const input of Object.keys(inputs)) {
      if (input.includes('node_modules/')) dirs.add(owner(resolve(cwd, input)));
    }
    // Every bundle here pulls in third-party code, so none means the list went wrong.
    if (dirs.size === before) throw new Error(`${path} bundled no third-party package`);
  }
  const pkgs: Pkg[] = [];
  const missing: string[] = [];
  for (const dir of dirs) {
    const m = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as Manifest;
    const shipped = files(dir)
      .filter((n) => NOTICE_FILE.test(n) && !SCRIPT_FILE.test(n))
      .map((n) => readFileSync(join(dir, n), 'utf8').trim())
      .filter(Boolean);
    // The override is checked by hand, so it wins over a guess from the README.
    const override = join(OVERRIDES, `${m.name.replace('/', '__')}.txt`);
    const texts = shipped.length
      ? shipped
      : [existsSync(override) ? readFileSync(override, 'utf8').trim() : readmeLicence(dir)].filter(
          (t): t is string => Boolean(t),
        );
    if (texts.length === 0) missing.push(`${m.name}@${m.version}`);
    const license = typeof m.license === 'string' ? m.license : 'see text';
    pkgs.push({ name: m.name, version: m.version, license, texts });
  }
  if (missing.length) {
    throw new Error(
      `no licence text for ${missing.join(', ')}: add the upstream licence as scripts/licenses/<name, / as __>.txt`,
    );
  }
  // Code-point order, not localeCompare: the release hashes this file, so the locale must not matter.
  return pkgs.toSorted((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
}

export function render(pkgs: Pkg[]): string {
  const head =
    'akapen bundles the third-party software listed below. Each entry reproduces the\n' +
    'notices that package ships.\n';
  return [
    head,
    ...pkgs.map(
      (p) => `${'='.repeat(78)}\n${p.name} ${p.version} — ${p.license}\n\n${p.texts.join('\n\n')}\n`,
    ),
  ].join('\n');
}

/**
 * Build the browser side, then compile the CLI, as release.yml does, keeping the metafiles.
 * The browser side goes first because the CLI embeds its output; this rewrites
 * packages/web/dist exactly as `bun run build:web` does.
 */
function metafiles(dir: string): Metafile[] {
  const run = (args: string[]) => {
    const r = Bun.spawnSync(args, { cwd: ROOT, stderr: 'pipe' });
    if (r.exitCode !== 0) throw new Error(`${args.join(' ')} failed\n${r.stderr.toString()}`);
  };
  const cli = join(dir, 'cli.json');
  const web = join(dir, 'web.json');
  run(['bun', 'run', '--cwd', 'packages/web', 'build', `--metafile=${web}`]);
  run([
    'bun',
    'build',
    '--compile',
    'packages/cli/src/cli.ts',
    '--outfile',
    join(dir, 'akapen'),
    `--metafile=${cli}`,
  ]);
  return [
    { path: cli, cwd: ROOT },
    { path: web, cwd: join(ROOT, 'packages', 'web') },
  ];
}

/** Bun's LICENSE.md at the version .tool-versions pins, the runtime release.yml compiles with. */
async function bunRuntime(): Promise<Pkg> {
  const version = /^bun\s+(\S+)$/m.exec(readFileSync(join(ROOT, '.tool-versions'), 'utf8'))?.[1];
  if (!version) throw new Error('.tool-versions pins no bun version');
  const url = `https://raw.githubusercontent.com/oven-sh/bun/bun-v${version}/LICENSE.md`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const text = (await res.text()).trim();
  return { name: 'bun (runtime)', version, license: 'MIT, links LGPL-2 JavaScriptCore', texts: [text] };
}

if (import.meta.main) {
  const dir = mkdtempSync(join(tmpdir(), 'akapen-notices-'));
  try {
    process.stdout.write(render([...collect(metafiles(dir)), await bunRuntime()]));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
