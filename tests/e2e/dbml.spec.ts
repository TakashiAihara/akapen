/**
 * A DBML file opened on its own.
 *
 * The premise of the feature: a schema is reviewed where it lives, not pasted into a
 * scratch document first. What a browser has to answer is that the figure is drawn from
 * the file's own text, that the text is not rewritten on the way, and that a schema
 * which does not parse still leaves something to point at.
 */
import { expect, test, TOKEN, startServed } from './fixtures.ts';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// What real schemas write, and what the parser before @dbml/parse could not read: a
// decimal with a scale, a table named in Japanese, a named Ref block.
const SCHEMA = [
  'Table users {',
  '  id integer [pk]',
  '  status varchar [note: "__pending__ or shipped"]',
  '  balance decimal(10,2)',
  '  team_id integer [ref: > teams.id]',
  '}',
  '',
  'Table 注文 {',
  '  user_id integer',
  '}',
  '',
  'Ref placed_by {',
  '  注文.user_id > users.id',
  '}',
  '',
  'Table teams {',
  '  id integer [pk]',
  '}',
].join('\n');

/**
 * A server for one file of our choosing, since the shared fixture is markdown.
 *
 * `before` runs with the URL in hand and the page still on about:blank, which is the only
 * place a request listener can be attached and see the opening navigation. Attached after
 * `goto` returns, it watches an already-loaded page and reports nothing — which looks
 * exactly like a page that asked for nothing.
 */
async function open(
  page: import('@playwright/test').Page,
  name: string,
  content: string,
  before?: (origin: string) => void,
) {
  const dir = mkdtempSync(join(tmpdir(), 'akapen-e2e-dbml-'));
  const file = join(dir, name);
  writeFileSync(file, content);
  const served = await startServed(join(dir, 'home'), file);
  // From here the process exists, so a failure has to stop it. Otherwise a navigation
  // that throws leaves a bun process holding the port for the rest of the run.
  try {
    await page.context().addCookies([{ name: 'akapen_token', value: TOKEN, url: served.origin }]);
    before?.(served.origin);
    await page.goto(served.url);
  } catch (err) {
    await served.stop();
    throw err;
  }
  return { url: served.url, stop: served.stop };
}

test('draws the schema, from a file akapen was pointed straight at', async ({ page }) => {
  const offSite: string[] = [];
  const { stop } = await open(page, 'schema.dbml', SCHEMA, (origin) => {
    page.on('request', (r) => {
      if (new URL(r.url()).origin !== origin) offSite.push(r.url());
    });
  });
  try {
    await expect(page.locator('.dbml-block svg')).toBeVisible();
    const labels = await page.locator('.dbml-block svg text').allTextContents();
    expect(labels.map((t) => t.trim())).toEqual(
      expect.arrayContaining(['users', 'teams', '注文', 'decimal(10,2)']),
    );

    // One figure over the whole file, so there is one thing to comment on (#82 is what
    // makes it a line).
    await expect(page.locator('.row')).toHaveCount(1);

    // Neither engine came from anywhere but akapen.
    expect(offSite).toEqual([]);
  } finally {
    await stop();
  }
});

test('shows the schema as written, not as markdown would rewrite it', async ({ page }) => {
  const { url, stop } = await open(page, 'schema.dbml', SCHEMA);
  try {
    await expect(page.locator('.dbml-block svg')).toBeVisible();
    // Read as markdown, `__pending__` arrives as <strong>pending</strong> and the
    // document under review stops being the document on disk. This is the whole reason
    // a file of this kind does not go through markdown-it.
    await expect(page.locator('.dbml-block strong')).toHaveCount(0);
    // The figure does not draw column notes, so the source itself is what has to be
    // checked — as the browser received it, rather than as the parser produced it.
    const html = await page.evaluate(async (doc) => {
      const payload = (await (await fetch(`${doc}/api/doc`)).json()) as {
        doc: { blocks: { html: string }[] };
      };
      return payload.doc.blocks.map((b) => b.html).join('');
    }, url);
    expect(html).not.toContain('<strong>');
    expect(html).toContain('__pending__');
  } finally {
    await stop();
  }
});

test('leaves something to point at when the schema does not parse', async ({ page }) => {
  const { stop } = await open(page, 'broken.dbml', 'Table users {\n  id integer [pk\n');
  try {
    // The parser's own message, not merely some message. Any failure at all — a missing
    // asset, a bundle that did not load — puts a box on the screen too, and asserting
    // only that one appeared would pass without the parser ever having run.
    await expect(page.locator('.figure-error')).toContainText(/line \d+/);

    await expect(page.locator('.dbml-block pre.dbml')).toContainText('Table users {');
    await expect(page.locator('.dbml-block svg')).toHaveCount(0);
  } finally {
    await stop();
  }
});

test('names the line of the file, even when the file starts with a blank line', async ({ page }) => {
  // The parser reads the shown source, so a <pre> that dropped the first newline would
  // move every reported line up by one against the file.
  const { stop } = await open(page, 'blank.dbml', '\nTable users {\n  id integer [pk\n}\n');
  try {
    await expect(page.locator('.figure-error')).toContainText(/^line 4:\d+ /);
  } finally {
    await stop();
  }
});
