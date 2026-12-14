/**
 * Line-mapping invariants.
 *
 * Break them and you get the worst failure there is: the line you want to point at
 * is not on the screen. This is what akapen stands on, so it comes before looks.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildDoc } from '../src/blocks.ts';

// The repository's own sample, not a copy: it is the file the README tells you to open,
// so a split that breaks on it breaks the first thing anyone sees.
const FIXTURE = join(import.meta.dirname, '..', '..', '..', 'examples', 'sample.md');
const source = readFileSync(FIXTURE, 'utf8');
const lines = source.split('\n');
const doc = buildDoc(FIXTURE, source);

describe('frontmatter', () => {
  const fm = doc.blocks.filter((b) => b.kind === 'frontmatter');

  it('splits into one block per source line', () => {
    expect(fm.length).toBeGreaterThan(0);
    expect(fm.every((b) => b.startLine === b.endLine)).toBe(true);
  });

  it('lets a single key: value line be addressed', () => {
    expect(fm.find((b) => b.text.startsWith('title:'))).toBeDefined();
    expect(fm.find((b) => b.text.trim().startsWith('status:'))).toBeDefined();
  });

  it('leaves the source untouched (typographer does not mangle quotes)', () => {
    const title = fm.find((b) => b.text.startsWith('title:'))!;
    expect(title.text).toBe(lines[title.startLine - 1]);
  });
});

describe('line coverage', () => {
  const coverage = new Map<number, number>();
  for (const b of doc.blocks) {
    for (let ln = b.startLine; ln <= b.endLine; ln++) coverage.set(ln, (coverage.get(ln) ?? 0) + 1);
  }

  it('never puts one line in two blocks', () => {
    expect([...coverage.entries()].filter(([, n]) => n > 1).map(([ln]) => ln)).toEqual([]);
  });

  it('puts every non-blank line in some block', () => {
    const missing: number[] = [];
    for (let ln = 1; ln <= lines.length; ln++) {
      if (!lines[ln - 1]!.trim()) continue; // blank lines get no row, by design
      if (!coverage.has(ln)) missing.push(ln);
    }
    expect(missing).toEqual([]);
  });

  it('keeps blocks in line order', () => {
    expect(doc.blocks.filter((b, i) => i > 0 && b.startLine < doc.blocks[i - 1]!.startLine)).toEqual([]);
  });

  it('keeps each block text equal to its source lines', () => {
    const mismatched = doc.blocks.filter(
      (b) => b.kind !== 'frontmatter' && b.text !== lines.slice(b.startLine - 1, b.endLine).join('\n'),
    );
    expect(mismatched.map((b) => b.startLine)).toEqual([]);
  });
});

describe('structure', () => {
  it('splits table rows without dropping columns', () => {
    const rows = doc.blocks.filter((b) => b.kind === 'table-row' && !b.flags.includes('table-separator'));
    expect(rows.length).toBeGreaterThan(0);
    const counts = new Set(rows.map((b) => (b.html.match(/<t[dh][ >]/g) ?? []).length));
    expect(counts.has(0)).toBe(false);
  });

  it('splits nested list items with their depth', () => {
    expect(doc.blocks.filter((b) => b.kind === 'list-item' && b.depth > 0).length).toBeGreaterThan(0);
  });
});

const kindsOf = (md: string) => [...new Set(buildDoc('t.md', md).blocks.map((b) => b.kind))];

/** A fenced block with the given info string, holding something mermaid can draw. */
const fence = (info: string) => `\`\`\`${info}\ngraph TD\n  A-->B\n\`\`\``;

describe('fence info strings', () => {
  it.each([['mermaid'], ['Mermaid'], ['MERMAID'], ['mermaid title="x"'], ['Mermaid  title="x"']])(
    'renders ```%s as a diagram',
    (info) => {
      // A language name is case-insensitive to anyone writing markdown. Comparing the raw
      // string made a capitalised fence come out as an ordinary code block, with nothing
      // said about why — it just was not a diagram.
      expect(kindsOf(fence(info))).toEqual(['mermaid']);
    },
  );

  it.each([['dot'], ['DOT'], ['graphviz'], ['Graphviz'], ['dot rankdir=LR']])(
    'renders ```%s as a graphviz figure',
    (info) => {
      expect(kindsOf(fence(info))).toEqual(['dot']);
    },
  );

  it.each([['constructor'], ['toString'], ['valueOf'], ['hasOwnProperty'], ['__proto__']])(
    'leaves ```%s as code, rather than finding it on Object.prototype',
    (info) => {
      // The lookup is by a name taken straight from the document. Against an object
      // literal, `constructor` and its siblings are found on the prototype: the fence
      // becomes a figure whose kind is undefined, which is not a kind the contract has.
      expect(kindsOf(fence(info))).toEqual(['code']);
    },
  );

  it.each([['ts'], ['TypeScript'], [''], ['mermaidjs'], ['not-mermaid'], ['dotenv'], ['graphviz-dot']])(
    'leaves ```%s as code',
    (info) => {
      // Only the whole first word counts. A fence that merely starts with the letters
      // must not be swallowed.
      expect(kindsOf(fence(info))).toEqual(['code']);
    },
  );

  it('highlights a language whatever case it is written in', () => {
    // hljs.getLanguage folds case itself, so this is a guard rather than a fix.
    const upper = buildDoc('t.md', '```TypeScript\nconst a: number = 1;\n```');
    const lower = buildDoc('t.md', '```typescript\nconst a: number = 1;\n```');
    expect(upper.blocks.some((b) => b.html.includes('hljs-'))).toBe(true);
    expect(upper.blocks.map((b) => b.html.replace(/TypeScript/g, 'typescript'))).toEqual(
      lower.blocks.map((b) => b.html),
    );
  });
});

/**
 * `plainText` (packages/shared/src/inline-text.ts) ends a tag at the first `>` without
 * tracking quotes, so a raw one inside an attribute would cut a tab title and an
 * outline row off mid-heading. Nothing on the browser side checks for that. What
 * rules it out is `html: false` here, which nothing else was holding in place.
 */
describe('attribute values', () => {
  const CASES = [
    '# a <span data-x="a>b">c</span> d',
    '# ![a > b](x.png)',
    '# [t](https://x.test "a > b")',
    '# See [it](https://x.test/a>b)',
    '# a > b',
  ];

  it.each(CASES)('leaves no raw > inside an attribute of %s', (src) => {
    const html = buildDoc('t.md', src)
      .blocks.map((b) => b.html)
      .join('');
    const tags = html.match(/<[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(0);
    for (const tag of tags) {
      // A `>` inside a quoted value ends the match early, leaving the opening quote of
      // that value without its partner. Counting them is how the truncation is seen.
      expect((tag.match(/"/g) ?? []).length % 2, `unbalanced quotes in ${tag}`).toBe(0);
    }
  });
});

/**
 * Lines no token covers take depth and quoted from the quote or list item they sit in
 * (#203), the way every other line there does.
 */
function gaps(text: string): [number, number, boolean][] {
  return buildDoc('/x.md', text)
    .blocks.filter((b) => b.flags.includes('gap'))
    .map((b) => [b.startLine, b.depth, b.quoted]);
}

describe('gap lines', () => {
  it('sit at the depth of the list item they are in', () => {
    expect(gaps('- a\n\n  [x]: http://y\n')).toEqual([[3, 1, false]]);
    expect(gaps('- a\n  - b\n\n    [x]: http://y\n')).toEqual([[4, 2, false]]);
  });

  it('sit at the depth of their siblings when the line is a list marker with nothing after it', () => {
    // The marker line is the item's own line, so it is at the item's depth, not inside it.
    expect(gaps('- a\n-\n- c\n')).toEqual([[2, 0, false]]);
    expect(gaps('- [x]: http://y\n- b\n')).toEqual([[1, 0, false]]);
    expect(gaps('- a\n  - b\n  -\n')).toEqual([[3, 1, false]]);
  });

  it('are quoted when the quote opens after a list marker, which a leading > does not show', () => {
    // The one change the page draws: the line gains the quote bar.
    expect(gaps('- >\n')).toEqual([[1, 1, true]]);
  });

  it('take the innermost of items opened on the same line', () => {
    // `- -` opens two items; the line and what follows belong to the inner one.
    expect(gaps('- - a\n\n    [x]: http://y\n')).toEqual([[3, 2, false]]);
    expect(gaps('- - a\n- -\n')).toEqual([[2, 1, false]]);
  });

  it('are quoted inside a quote opened on the list marker line', () => {
    // The quote starts before the item's own container does, and is still inside it.
    expect(gaps('- > a\n  >\n  > b\n')).toEqual([[2, 1, true]]);
  });

  it('are quoted inside a quote in a list, at the depth of the quote', () => {
    expect(gaps('- a\n\n  > q\n  >\n  > r\n')).toEqual([[4, 1, true]]);
  });

  it('are quoted inside a list inside a quote, at the depth of the list item', () => {
    expect(gaps('> - a\n>\n>   [x]: http://y\n')).toEqual([
      [2, 1, true],
      [3, 1, true],
    ]);
  });

  it('stay at the top level, unquoted, outside every container', () => {
    expect(gaps('[x]: http://y\n')).toEqual([[1, 0, false]]);
    expect(gaps('> a\n>\n> b\n')).toEqual([[2, 0, true]]);
  });

  it('agree with the sibling items beside an empty marker', () => {
    const d = buildDoc('/x.md', '> - a\n> -\n> - c\n');
    const gap = d.blocks.find((b) => b.flags.includes('gap'))!;
    const c = d.blocks.find((b) => b.text.includes('- c'))!;
    expect([gap.depth, gap.quoted]).toEqual([c.depth, c.quoted]);
  });
});

describe('quoted', () => {
  it('stays set after a nested quote closes inside the outer one', () => {
    const d = buildDoc('/x.md', '> > inner\n>\n> # Outer\n\nAfter\n');
    const text = (s: string) => d.blocks.find((b) => b.text.includes(s))!;
    expect(text('# Outer').quoted).toBe(true);
    expect(text('After').quoted).toBe(false);
  });
});

/** Where a table ends is pinned under `block-end`; here only what each row is. */
const tableFlags = (b: { flags: string[] }) => b.flags.filter((f) => f !== 'block-end');

describe('a table inside a quote', () => {
  // Every way the delimiter row can be prefixed: one quote, nested quotes with and without
  // spaces between the markers, and a list inside a quote.
  it.each([
    ['> | a | b |\n> |---|---|\n> | 1 | 2 |\n', 1],
    ['> > | a | b |\n> > |---|---|\n> > | 1 | 2 |\n', 1],
    ['>>| a | b |\n>>|---|---|\n>>| 1 | 2 |\n', 1],
    ['> > | a | b |\n>  > |---|---|\n> > | 1 | 2 |\n', 1],
    ['> - x\n>\n>   | a | b |\n>   |---|---|\n>   | 1 | 2 |\n', 3],
  ])('keeps its delimiter row as a table separator, not a gap line (#222): %j', (md, header) => {
    const rows = buildDoc('/x.md', md).blocks.filter((b) => b.startLine >= header);

    expect(rows.map((b) => [b.startLine, b.kind, tableFlags(b)])).toEqual([
      [header, 'table-row', ['table-header']],
      [header + 1, 'table-row', ['table-separator']],
      [header + 2, 'table-row', []],
    ]);
    expect(rows.every((b) => b.quoted)).toBe(true);
  });
});

function endsOf(text: string): number[] {
  return buildDoc('/x.md', text)
    .blocks.filter((b) => b.flags.includes('block-end'))
    .map((b) => b.startLine);
}

describe('block-end', () => {
  it('marks the last row of a list, whatever kind of block it is', () => {
    expect(endsOf('- a\n- b\n\nAfter.\n')).toEqual([2]);
    expect(endsOf('- a\n\n  ```\n  x\n  ```\n\nAfter.\n')).toEqual([5]);
  });

  it("marks a nested list followed by more of its item, not by its outer list's next item", () => {
    expect(endsOf('- a\n  - b\n- c\n\nAfter.\n')).toEqual([3]);
    expect(endsOf('- a\n  - b\n\n  more of a\n- c\n\nAfter.\n')).toEqual([2, 5]);
    // The last row of both a nested list and its outer one is marked once.
    const once = buildDoc('/x.md', '- a\n  - b\n\nAfter.\n').blocks[1]!;
    expect(once.flags.filter((f) => f === 'block-end')).toHaveLength(1);
  });

  it('marks a list followed by another list, of another kind or the same (#242)', () => {
    expect(endsOf('- a\n\n1. b\n')).toEqual([1]);
    expect(endsOf('- a\n- b\n\n1. c\n2. d\n')).toEqual([2]);
    expect(endsOf('1. a\n\n- b\n')).toEqual([1]);
    // Another bullet character starts another list of the same kind.
    expect(endsOf('- a\n\n* b\n')).toEqual([1]);
  });

  it('marks a list that ends in an empty item on that item, its gap row', () => {
    expect(endsOf('- a\n-\n\n1. x\n')).toEqual([2]);
    expect(endsOf('> - a\n> -\n>\n> 1. x\n')).toEqual([2]);
  });

  it('marks a list in a quote on its last item, not on the blank quote line after it', () => {
    expect(endsOf('> - a\n>\n> After.\n')).toEqual([1]);
    expect(endsOf('> > - a\n> >\n> > After.\n')).toEqual([1]);
    expect(endsOf('> - a\n>\n>\n> After.\n')).toEqual([1]);
    // Nor on an item's: a fence that ends one is followed by the next item tightly.
    expect(endsOf('> - a\n>   ```\n>   x\n>   ```\n>\n> - b\n\nAfter.\n')).toEqual([6]);
    expect(endsOf('> Before.\n>\n> - a\n> - b\n>\n> After.\n')).toEqual([4]);
  });

  it('marks the last row of a code block or a table, whatever list follows (#227, #242)', () => {
    expect(endsOf('```sh\nmake\n```\n\n- b\n')).toEqual([3]);
    expect(endsOf('| a |\n|---|\n| 1 |\n\n- b\n')).toEqual([3]);
    expect(endsOf('    make\n    install\n\n- b\n')).toEqual([2]);
    expect(endsOf('    make\n\nAfter.\n')).toEqual([1]);
    expect(endsOf('```sh\n```\n\nAfter.\n')).toEqual([2]);
  });

  it('marks a fence left unclosed on its last line of code (#262)', () => {
    expect(endsOf('> ```sh\n> make\n> run\n\nAfter.\n')).toEqual([3]);
    // Inside an item it runs to the item's end, its blank line drawn as a row.
    expect(endsOf('- a\n\n  ```sh\n  make\n\nAfter.\n')).toEqual([5]);
  });

  it('marks the header of a table that has only one, not its hidden delimiter row (#242)', () => {
    expect(endsOf('| a |\n|---|\n\nAfter.\n')).toEqual([1]);
    expect(endsOf('- item\n\n  | a |\n  |---|\n\n1. next\n')).toEqual([3]);
  });

  it('leaves a block that ends an item unmarked when the next item of its list follows', () => {
    expect(endsOf('- item\n\n  ```sh\n  make\n  ```\n- next\n\nAfter.\n')).toEqual([6]);
    expect(endsOf('- item\n\n  | a |\n  |---|\n- next\n\nAfter.\n')).toEqual([5]);
    expect(endsOf('- item\n\n      make\n- next\n\nAfter.\n')).toEqual([4]);
    expect(endsOf('- a\n-\n- c\n\nAfter.\n')).toEqual([3]);
  });

  it('marks nothing on the last row of the document, nor outside these blocks', () => {
    expect(endsOf('- a\n- b\n')).toEqual([]);
    expect(endsOf('| a |\n|---|\n')).toEqual([]);
    expect(endsOf('Para.\n\n# Head\n\n---\n\nMore.\n')).toEqual([]);
  });
});

describe('an empty fence (#262)', () => {
  it('is its two fence rows, the closing one marked as the end of the block', () => {
    const blocks = buildDoc('e.md', '```sh\n```\n\nAfter.\n').blocks.filter((b) => b.kind === 'code');
    expect(blocks.map((b) => [b.startLine, b.flags])).toEqual([
      [1, ['code-first']],
      [2, ['code-last', 'block-end']],
    ]);
  });

  it('is its opening row alone when it is never closed, with no row past the end', () => {
    const blocks = buildDoc('e.md', 'Before.\n\n```sh').blocks;
    expect(blocks.filter((b) => b.kind === 'code').map((b) => [b.startLine, b.flags])).toEqual([
      [3, ['code-first']],
    ]);
    expect(Math.max(...blocks.map((b) => b.endLine))).toBe(3);
  });

  // Pins the mark the stylesheet keys on; the missing space itself is caught by the
  // quoted case in tests/e2e/typography.spec.ts.
  it('is its opening row alone when the end of a quote cuts it off, the next block its own (#280)', () => {
    const blocks = buildDoc('e.md', '> ```sh\n\nAfter.\n').blocks;
    expect(blocks.map((b) => [b.startLine, b.kind, b.flags])).toEqual([
      [1, 'code', ['code-first', 'block-end']],
      [3, 'paragraph', []],
    ]);
  });
});

const codeFlags = (markdown: string) =>
  buildDoc('c.md', markdown)
    .blocks.filter((b) => b.kind === 'code')
    .map((b) => [b.startLine, b.flags]);

describe('fence content marks (#243)', () => {
  it('marks every content row, and the empty ones apart from a line of only a non-breaking space', () => {
    expect(codeFlags('```\na\n\n\u00a0\n```\n')).toEqual([
      [1, ['code-first']],
      [2, ['code-content']],
      [3, ['code-content', 'code-empty']],
      [4, ['code-content']],
      [5, ['code-last']],
    ]);
  });

  it('marks an empty line inside a multi-line highlighted string as empty, and draws it as one', () => {
    const markdown = '```js\nconst s = `a\n\nb`;\n```\n';
    expect(codeFlags(markdown)).toEqual([
      [1, ['code-first']],
      [2, ['code-content']],
      [3, ['code-content', 'code-empty']],
      [4, ['code-content']],
      [5, ['code-last']],
    ]);
    const row = buildDoc('c.md', markdown).blocks.find((b) => b.startLine === 3)!;
    expect(row.html).toBe('<div class="code-line"><code>&nbsp;</code></div>');
  });

  it.each([
    ['CRLF line endings', '```\r\na\r\n\r\nb\r\n```\r\n', [3]],
    ['a fence in a quote, emptied by a bare >', '> ```\n> a\n>\n> b\n> ```\n', [3]],
    [
      'a fence in a list, with a line indented short of the item',
      '- item\n\n  ```\n  a\n \n  b\n  ```\n',
      [5],
    ],
    ['a fence left open, ending in empty lines', '```\na\n\n\n', [3, 4]],
  ])('marks the empty lines of %s', (_, markdown, empty) => {
    const rows = buildDoc('c.md', markdown).blocks.filter((b) => b.flags.includes('code-empty'));
    expect(rows.map((b) => b.startLine)).toEqual(empty);
  });

  it('leaves an indented block right after a quoted fence left open unmarked', () => {
    expect(codeFlags('> ```sh\n> echo q\n    indented\n')).toEqual([
      [1, ['code-first']],
      [2, ['code-content', 'block-end']],
      [3, []],
    ]);
  });
});

describe('a document that is not markdown', () => {
  const SCHEMA = ['Table users {', '  id integer [pk]', '  note varchar [note: "__pending__"]', '}'].join(
    '\n',
  );

  it('opens a .dbml file as one figure over the whole file', () => {
    const built = buildDoc('/tmp/schema.dbml', SCHEMA);
    expect(built.blocks).toHaveLength(1);
    expect(built.blocks[0]?.kind).toBe('dbml');
    // Lines 1..N of the file as it is on disk. Built over a synthesised fence instead,
    // the opening fence would take line 1 and every comment would be off by one against
    // the file its writer is editing.
    expect([built.blocks[0]?.startLine, built.blocks[0]?.endLine]).toEqual([1, 4]);
    expect(built.lineCount).toBe(4);
  });

  it('ends the figure on the last line of a file that ends in a newline, as markdown ends its last block', () => {
    const built = buildDoc('/tmp/schema.dbml', `${SCHEMA}\n`);
    expect([built.blocks[0]?.startLine, built.blocks[0]?.endLine]).toEqual([1, 4]);
    // lineCount counts the empty tail the same way for both kinds.
    expect(built.lineCount).toBe(buildDoc('/tmp/schema.md', `${SCHEMA}\n`).lineCount);
    expect(built.blocks[0]?.text).toBe(SCHEMA);
  });

  it('keeps a leading blank line through the <pre> the source is shown in', () => {
    // HTML drops one newline right after <pre>, so the html carries one of its own ahead
    // of the file's: the file's blank first line is the second newline here.
    const html = buildDoc('/tmp/schema.dbml', `\n${SCHEMA}`).blocks[0]?.html ?? '';
    expect(html).toContain('<pre class="dbml">\n\nTable users {');
  });

  it('escapes the source it puts in the page', () => {
    const html = buildDoc('/tmp/schema.dbml', 'Table "a<b&c" {\n  id int\n}').blocks[0]?.html ?? '';
    expect(html).toContain('Table &quot;a&lt;b&amp;c&quot; {');
  });

  it('does not let markdown rewrite the source on the way to the screen', () => {
    // `__pending__` in a note is the document's text, not emphasis. Read as markdown it
    // arrives as <strong>pending</strong>, and what is under review is no longer what is
    // on disk.
    const html = buildDoc('/tmp/schema.dbml', SCHEMA).blocks[0]?.html ?? '';
    expect(html).not.toContain('<strong>');
    expect(html).toContain('__pending__');
  });

  it.each([['/tmp/schema.DBML'], ['/tmp/a.b.dbml']])('recognises %s by its extension', (path) => {
    expect(buildDoc(path, SCHEMA).blocks.map((b) => b.kind)).toEqual(['dbml']);
  });

  /**
   * What markdown makes of the same text, which is what every path below has to produce.
   *
   * `every(kind !== 'dbml')` was the assertion here first, and it pinned nothing: a
   * lookup that finds something without a `kind` produces one block whose kind is
   * `undefined`, and `undefined !== 'dbml'` passes while the document has been replaced
   * by a single corrupted figure. Comparing against markdown's own output is what makes
   * these fail when the branch is wrong.
   */
  const asMarkdown = buildDoc('/tmp/note.md', SCHEMA).blocks.map((b) => b.kind);

  it.each([['/tmp/schema.dbml.md'], ['/tmp/dbml'], ['/tmp/schema.dbmlx'], ['/tmp/schema.dbm']])(
    'still reads %s as markdown',
    (path) => {
      // The extension is the whole of it. A name that merely contains the letters is a
      // markdown file, and reading it as a schema would show one unaddressable figure
      // where a document belongs.
      expect(buildDoc(path, SCHEMA).blocks.map((b) => b.kind)).toEqual(asMarkdown);
    },
  );

  it.each([['/tmp/constructor'], ['/tmp/x.constructor'], ['/tmp/x.__proto__'], ['/tmp/x.toString']])(
    'reads %s as markdown, whatever the name resembles',
    (path) => {
      // Named for what it checks. It was written as a prototype-pollution test, by
      // analogy with the fence table where ```constructor really does find something on
      // Object.prototype — and then a negative control showed it pinning nothing either
      // way, because `extname` returns '' or '.something' and no prototype key has that
      // shape. The paths are worth keeping; the claim was not.
      expect(buildDoc(path, SCHEMA).blocks.map((b) => b.kind)).toEqual(asMarkdown);
    },
  );
});
