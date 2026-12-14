// markdown-it 15 ships its own types. The old @types/markdown-it subpath
// ('markdown-it/lib/token.mjs') does not resolve, so take Token from the package.
import { extname } from 'node:path';
import MarkdownIt, { type Token } from 'markdown-it';
import type { Block, BlockKind, Doc } from '@akapen/shared';
import hljs from 'highlight.js';
import { documentFileSrc } from './files.ts';

/**
 * html: false. HTML written directly in the markdown is escaped and shown as text.
 *
 * What akapen renders is markdown under review, and it does not always come from
 * you. With html: true the document goes straight into innerHTML, so opening a
 * file runs arbitrary JS on akapen's origin — which serves an unauthenticated
 * /api/comments and an /api/doc that returns the absolute path.
 *
 * Leaving a hole for non-markdown to slip into a markdown reader buys less than
 * closing it.
 *
 * A second thing rests on this now. `plainText` in packages/shared/src/inline-text.ts
 * takes the markup off a heading with a regex that ends a tag at the first `>`,
 * without tracking quotes. It is sound only because markdown-it never writes a raw
 * `>` inside an attribute — it emits `&gt;`, or `%3E` in a URL. Turn html on and one
 * gets through, and the tab title and the outline row both stop at it mid-heading.
 */
const md = new MarkdownIt({ html: false, linkify: true, typographer: false });

/**
 * A relative image points at the server's file route, which resolves it against the
 * document (#81). Left as written, the browser would resolve it against `/` and a `..`
 * in it would be normalised away before it ever reached the server.
 */
const renderImage = md.renderer.rules['image']!;
md.renderer.rules['image'] = (tokens, idx, options, env, self) => {
  const token = tokens[idx]!;
  const src = documentFileSrc(String(token.attrGet('src') ?? ''));
  if (src !== null) token.attrSet('src', src);
  return renderImage(tokens, idx, options, env, self);
};

/**
 * crit enables typographer, so "..." in frontmatter turns into “...”. We keep the
 * characters as written: what is under review is the source, not its typesetting.
 */

export type { Block, BlockKind, Doc };

const FM_FENCE = /^---\s*$/;

/** The frontmatter range, or null when there is none. */
function frontmatterRange(lines: string[]): { start: number; end: number } | null {
  if (lines.length === 0 || !FM_FENCE.test(lines[0]!)) return null;
  for (let i = 1; i < lines.length; i++) {
    if (FM_FENCE.test(lines[i]!)) return { start: 1, end: i + 1 }; // 1-based, delimiters included
  }
  return null;
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * Render frontmatter as one source line = one block.
 * crit passes it through as body text, so `key: value` merges into a paragraph and
 * you can no longer point at a single line. Not merging lines is the priority here
 * (even a line wrapped mid-value stays independently addressable).
 */
function frontmatterBlocks(lines: string[], range: { start: number; end: number }): Block[] {
  const out: Block[] = [];
  for (let ln = range.start; ln <= range.end; ln++) {
    const raw = lines[ln - 1] ?? '';
    const isFence = FM_FENCE.test(raw);
    let html: string;
    if (isFence) {
      html = `<div class="fm-fence"></div>`;
    } else {
      const m = /^(\s*)([A-Za-z0-9_.-]+):(\s*)(.*)$/.exec(raw);
      if (m) {
        const [, indent, key, , value] = m;
        html =
          `<div class="fm-row" style="--indent:${indent!.length}">` +
          `<span class="fm-key">${esc(key!)}</span>` +
          (value ? `<span class="fm-value">${esc(value)}</span>` : '') +
          `</div>`;
      } else {
        const item = /^(\s*)-\s+(.*)$/.exec(raw);
        html = item
          ? `<div class="fm-row fm-item" style="--indent:${item[1]!.length}"><span class="fm-value">${esc(item[2]!)}</span></div>`
          : `<div class="fm-row"><span class="fm-value">${esc(raw)}</span></div>`;
      }
    }
    out.push({
      startLine: ln,
      endLine: ln,
      kind: 'frontmatter',
      html,
      text: raw,
      depth: 0,
      quoted: false,
      flags: isFence ? ['fm-fence'] : [],
    });
  }
  return out;
}

/** Split highlighted HTML per line, reopening spans that straddle a line break. */
function splitHighlighted(html: string): string[] {
  const lines = html.split('\n');
  const out: string[] = [];
  const open: string[] = [];
  for (const line of lines) {
    const prefix = open.join('');
    const re = /<\/?span[^>]*>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(line))) {
      if (m[0].startsWith('</')) open.pop();
      else open.push(m[0]);
    }
    const suffix = '</span>'.repeat(open.length);
    out.push(prefix + line + suffix);
  }
  return out;
}

function highlight(code: string, lang: string): string {
  if (lang && hljs.getLanguage(lang)) {
    try {
      return hljs.highlight(code, { language: lang }).value;
    } catch {
      /* fall through */
    }
  }
  return esc(code);
}

/**
 * The lines inside a quote or a list item (1-based, inclusive), with the depth and quoted
 * state of what is there. For a quote that is every line it spans; a list item records
 * two, its marker line at its own depth and the lines after it one deeper. Kept so a
 * line no token covers can take its state from the container it sits in, as every
 * other line there does (#203).
 */
type Container = { start: number; end: number; depth: number; quoted: boolean };

/**
 * The last line (1-based) of a code block, a table or a list (`mark`), or of a list item,
 * which its list may go on after (`mark` false). Placed on rows once every row, the gap
 * rows included, is in (placeEnds).
 */
type End = { line: number; mark: boolean };

type Ctx = {
  lines: string[];
  out: Block[];
  depth: number;
  quoted: boolean;
  containers: Container[];
  ends: End[];
};

function rawRange(lines: string[], startLine: number, endLine: number): string {
  return lines.slice(startLine - 1, endLine).join('\n');
}

function push(ctx: Ctx, b: Omit<Block, 'text' | 'depth' | 'quoted'> & Partial<Pick<Block, 'text'>>): void {
  ctx.out.push({
    depth: ctx.depth,
    quoted: ctx.quoted,
    text: b.text ?? rawRange(ctx.lines, b.startLine, b.endLine),
    ...b,
  } as Block);
}

/** Record where `token` ends: a block to mark (`mark`), or an item to clear (see End). */
function endAt(ctx: Ctx, token: Token, mark: boolean): void {
  const [, e] = token.map ?? [0, 0];
  ctx.ends.push({ line: e, mark });
}

/**
 * The last row the page shows that starts at or before `line`, skipping a table's hidden
 * delimiter row and a quote's blank line (`>`). A list's and an item's lines run on over
 * every blank line after them, and in a quote each is a gap row: a paragraph of its own,
 * whose own margin already spaces it, so marking it left the block before it tight
 * against it (#242). The row found is inside the block that ends there, as no lower bound
 * checks, because the first line of every block and item recorded holds a row of its own
 * (its marker, fence, header or code).
 */
function lastShownBy(rows: Block[], line: number): Block | undefined {
  let lo = 0;
  let hi = rows.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (rows[mid]!.startLine <= line) lo = mid + 1;
    else hi = mid;
  }
  for (let i = lo - 1; i >= 0; i--) {
    const row = rows[i]!;
    const blankQuote = row.flags.includes('gap') && /^[\s>]*$/.test(row.text);
    if (!row.flags.includes('table-separator') && !blankQuote) return row;
  }
  return undefined;
}

/**
 * Mark the row a code block, a table or a list ends on with `block-end`, so the page can
 * leave a paragraph's space after it (#92, #227). The parser decides it rather than the
 * page reading row kinds: the kinds cannot tell a list's next item from a new list, and
 * the last row of a table can be its hidden delimiter row (#242). The mark goes on the last
 * row shown: for a list ending in an empty item that is the item's gap row, not the item
 * before it, which would leave the space inside the list.
 *
 * In recorded order, so what is inside comes first: every item takes the mark off the end
 * of what it holds, as the next item follows tightly, and the list then puts it back on
 * its own end. The document's last row has nothing after it to space from.
 */
function placeEnds(rows: Block[], ends: End[], lineCount: number): void {
  for (const { line, mark } of [...ends, { line: lineCount, mark: false }]) {
    const row = lastShownBy(rows, line);
    if (!row) continue;
    row.flags = row.flags.filter((f) => f !== 'block-end');
    if (mark) row.flags.push('block-end');
  }
}

function findClose(tokens: Token[], openIdx: number): number {
  const type = tokens[openIdx]!.type;
  const closeType = type.replace(/_open$/, '_close');
  let level = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.type === type) level++;
    else if (t.type === closeType) {
      level--;
      if (level === 0) return i;
    }
  }
  return tokens.length - 1;
}

function renderInline(token: Token | undefined): string {
  if (!token) return '';
  return md.renderer.renderInline(token.children ?? [], md.options, {});
}

/**
 * Fences drawn as a figure instead of split into lines.
 *
 * One table rather than a branch per notation, so adding one is a row here rather than
 * another arm of this function. It is not free elsewhere: a notation still needs a kind
 * in the contract, its own bundle entry, and the browser code that drives its engine.
 * What the table buys is that the block a notation produces has the same shape as every
 * other notation's, so rounds, storage and the rail never learn about any of them.
 *
 * A figure is one block over the whole fence. That is the cost of drawing it — a comment
 * lands on the figure, not on the line that draws a particular edge (#82).
 */
const FIGURE_FENCES: Record<string, { kind: BlockKind; cls: string }> = Object.assign(
  // Null-prototype, for the reason `ASSETS` in the server is: this is looked up with a
  // name taken straight from the document. An object literal inherits from
  // Object.prototype, so ```constructor and ```__proto__ find something truthy there and
  // become a figure whose `kind` is undefined — which is not a kind the contract has.
  Object.create(null) as Record<string, { kind: BlockKind; cls: string }>,
  {
    mermaid: { kind: 'mermaid', cls: 'mermaid' },
    // Both spellings: `dot` is the language everyone writes and what GitHub highlights,
    // `graphviz` is the engine, and people reach for either.
    dot: { kind: 'dot', cls: 'graphviz' },
    graphviz: { kind: 'dot', cls: 'graphviz' },
  },
);

/** Split a fence into one block per line, keeping line numbers while the code still looks like one unit. */
function walkFence(token: Token, ctx: Ctx): void {
  const [start, end] = token.map ?? [0, 0];
  const startLine = start + 1;
  const endLine = end; // the fence includes its opening and closing lines
  // The first word only, lowercased. Markdown treats a language name as case-insensitive
  // — ```Mermaid is the same fence as ```mermaid to anyone writing it — and comparing the
  // raw string made a capitalised one render as an ordinary code block with nothing said
  // about why. hljs.getLanguage already folds case, so this only has to hold here.
  const info = ((token.info || '').trim().split(/\s+/)[0] ?? '').toLowerCase();

  const figure = FIGURE_FENCES[info];
  if (figure) {
    push(ctx, {
      startLine,
      endLine,
      kind: figure.kind,
      html: `<div class="${figure.cls}-block"><pre class="${figure.cls}">${esc(token.content.replace(/\n$/, ''))}</pre></div>`,
      flags: [],
    });
    return;
  }

  // An empty fence has no lines. Splitting '' gives one, which took the closing fence's
  // line as content and left the block without its last row (#262) — or, unclosed at the
  // end of the file, made a row for a line that does not exist.
  const sourceLines = token.content === '' ? [] : token.content.replace(/\n$/, '').split('\n');
  // Highlighting keeps every newline, so its lines match the source lines one for one.
  const codeLines = splitHighlighted(highlight(sourceLines.join('\n'), info));
  // opening fence line
  push(ctx, {
    startLine,
    endLine: startLine,
    kind: 'code',
    html: `<div class="code-line code-fence">${esc(ctx.lines[startLine - 1] ?? '')}</div>`,
    flags: ['code-first'],
  });
  // Empty is decided from the source: in the highlighted HTML an empty line inside a
  // multi-line token is the token's span with nothing in it, which drew a row with no
  // height. The copy button reads the marks (#243): the non-breaking space an empty row
  // is drawn with is also what a line holding only that character looks like.
  sourceLines.forEach((line, i) => {
    const ln = startLine + 1 + i;
    const empty = line === '';
    push(ctx, {
      startLine: ln,
      endLine: ln,
      kind: 'code',
      html: `<div class="code-line"><code>${empty ? '&nbsp;' : codeLines[i]}</code></div>`,
      flags: empty ? ['code-content', 'code-empty'] : ['code-content'],
    });
  });
  const lastLine = endLine;
  if (lastLine > startLine + sourceLines.length) {
    push(ctx, {
      startLine: lastLine,
      endLine: lastLine,
      kind: 'code',
      html: `<div class="code-line code-fence">${esc(ctx.lines[lastLine - 1] ?? '')}</div>`,
      flags: ['code-last'],
    });
  }
  // A figure block (mermaid or dot), returned above, is not marked as a block: it keeps a margin of its own.
  endAt(ctx, token, true);
}

/** Split a table into one block per row. `table-layout: fixed` keeps columns aligned across rows. */
function walkTable(tokens: Token[], openIdx: number, ctx: Ctx): number {
  const closeIdx = findClose(tokens, openIdx);
  let colCount = 0;
  for (let i = openIdx; i <= closeIdx; i++) {
    const t = tokens[i]!;
    if (t.type === 'tr_open') {
      const trClose = findClose(tokens, i);
      const cells: { html: string; tag: 'th' | 'td'; align: string }[] = [];
      for (let j = i + 1; j < trClose; j++) {
        const c = tokens[j]!;
        if (c.type === 'th_open' || c.type === 'td_open') {
          // markdown-it 15 attrs can hold numbers (align is a string, but the type is string | number).
          const style = String(c.attrGet('style') ?? '');
          cells.push({
            tag: c.type === 'th_open' ? 'th' : 'td',
            html: renderInline(tokens[j + 1]),
            align: style,
          });
        }
      }
      colCount = Math.max(colCount, cells.length);
      const [s, e] = t.map ?? [0, 0];
      const isHeader = cells[0]?.tag === 'th';
      const cellsHtml = cells
        .map((c) => `<${c.tag}${c.align ? ` style="${c.align}"` : ''}>${c.html}</${c.tag}>`)
        .join('');
      push(ctx, {
        startLine: s + 1,
        endLine: e,
        kind: 'table-row',
        html: `<table class="split-table"><tbody><tr>${cellsHtml}</tr></tbody></table>`,
        flags: isHeader ? ['table-header'] : [],
      });
      // The separator row (|---|---|) produces no token, so add it explicitly after the header
      if (isHeader) {
        // markdown-it makes a table only when the delimiter row follows the header, so the
        // next line is it. Not read back from the source: its quote markers (`>`, and nested
        // ones spaced apart) made a pattern miss it, and it was filled in as a gap line (#222).
        push(ctx, {
          startLine: e + 1,
          endLine: e + 1,
          kind: 'table-row',
          html: '<div class="table-separator"></div>',
          flags: ['table-separator'],
        });
      }
      i = trClose;
    }
  }
  endAt(ctx, tokens[openIdx]!, true);
  return closeIdx;
}

function walkList(tokens: Token[], openIdx: number, ctx: Ctx): number {
  const open = tokens[openIdx]!;
  const closeIdx = findClose(tokens, openIdx);
  const ordered = open.type === 'ordered_list_open';
  let index = Number(open.attrGet('start') ?? 1);

  for (let i = openIdx + 1; i < closeIdx; i++) {
    const t = tokens[i]!;
    if (t.type !== 'list_item_open') continue;
    const itemClose = findClose(tokens, i);

    // The item's own first line (the inline of its first paragraph) becomes a block
    let restStart = i + 1;
    for (let j = i + 1; j < itemClose; j++) {
      const c = tokens[j]!;
      if (c.type === 'inline' && tokens[j - 1]?.type === 'paragraph_open') {
        const [s, e] = c.map ?? [0, 0];
        const marker = ordered ? `${index}.` : '•';
        push(ctx, {
          startLine: s + 1,
          endLine: e,
          kind: 'list-item',
          html:
            `<div class="li" style="--depth:${ctx.depth}">` +
            `<span class="li-marker">${esc(marker)}</span>` +
            `<span class="li-body">${renderInline(c)}</span></div>`,
          flags: [],
        });
        restStart = j + 2; // just past paragraph_close
        break;
      }
      if (c.type !== 'paragraph_open') break; // the item starts with a list, table or fence
    }

    // Send the remaining children (nested lists, tables, fences, quotes, continuation
    // paragraphs) through the same walk. Enumerating kinds always misses something —
    // it broke on a real note that had a table inside a list.
    // Two containers: the marker line at the item's own depth, the lines after it one
    // deeper. Anything opened on the marker line (a nested item, a quote) is recorded
    // after these, so it wins on that line.
    if (t.map) {
      const line = t.map[0] + 1;
      ctx.containers.push({ start: line, end: line, depth: ctx.depth, quoted: ctx.quoted });
      ctx.containers.push({ start: line + 1, end: t.map[1], depth: ctx.depth + 1, quoted: ctx.quoted });
    }
    ctx.depth++;
    walk(tokens.slice(restStart, itemClose), ctx);
    ctx.depth--;

    // A block that ends an item ends the item, not the list: no space is asked for before
    // the next item. The last item's end is the list's, marked below.
    endAt(ctx, t, false);

    index++;
    i = itemClose;
  }

  // Whatever kind the list's last row is (an item, or code or a table inside one), so the
  // page spaces the way out of the list as it spaces the way in (#92). A list that follows
  // it is another list, not more of this one, and is spaced from it too (#242).
  endAt(ctx, open, true);
  return closeIdx;
}

/** Split paragraphs into one block per source line. Merged lines can only be addressed at that coarser grain. */
function walkParagraph(inline: Token, ctx: Ctx): void {
  const [s, e] = inline.map ?? [0, 0];
  for (let ln = s + 1; ln <= e; ln++) {
    const raw = ctx.lines[ln - 1] ?? '';
    if (!raw.trim()) continue;
    push(ctx, {
      startLine: ln,
      endLine: ln,
      kind: 'paragraph',
      html: `<p>${md.renderInline(raw)}</p>`,
      flags: [],
    });
  }
}

function walk(tokens: Token[], ctx: Ctx): void {
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    switch (t.type) {
      case 'heading_open': {
        const inline = tokens[i + 1];
        const [s, e] = t.map ?? [0, 0];
        push(ctx, {
          startLine: s + 1,
          endLine: e,
          kind: 'heading',
          html: `<${t.tag}>${renderInline(inline)}</${t.tag}>`,
          flags: [t.tag],
        });
        i = findClose(tokens, i);
        break;
      }
      case 'paragraph_open': {
        const inline = tokens[i + 1];
        if (inline?.type === 'inline') walkParagraph(inline, ctx);
        i = findClose(tokens, i);
        break;
      }
      case 'bullet_list_open':
      case 'ordered_list_open':
        i = walkList(tokens, i, ctx);
        break;
      case 'table_open':
        i = walkTable(tokens, i, ctx);
        break;
      case 'blockquote_open': {
        const closeIdx = findClose(tokens, i);
        // Restore rather than clear: leaving `> > inner` is still inside the outer quote (#197).
        const outer = ctx.quoted;
        ctx.quoted = true;
        if (t.map)
          ctx.containers.push({ start: t.map[0] + 1, end: t.map[1], depth: ctx.depth, quoted: true });
        walk(tokens.slice(i + 1, closeIdx), ctx);
        ctx.quoted = outer;
        i = closeIdx;
        break;
      }
      case 'fence':
        walkFence(t, ctx);
        break;
      case 'code_block': {
        const [s, e] = t.map ?? [0, 0];
        for (let ln = s + 1; ln <= e; ln++) {
          push(ctx, {
            startLine: ln,
            endLine: ln,
            kind: 'code',
            html: `<div class="code-line"><code>${esc(ctx.lines[ln - 1] ?? '')}</code></div>`,
            flags: [],
          });
        }
        endAt(ctx, t, true);
        break;
      }
      case 'hr': {
        const [s, e] = t.map ?? [0, 0];
        push(ctx, { startLine: s + 1, endLine: e, kind: 'hr', html: '<hr>', flags: [] });
        break;
      }
      default:
        break;
    }
  }
}

/**
 * Extensions opened as a figure rather than read as markdown.
 *
 * A file of one of these kinds is not markdown and must not be parsed as if it were:
 * markdown-it rewrites what it finds, so `__pending__` in a DBML note reaches the screen
 * as bold text and the document under review is no longer the document on disk.
 *
 * Null-prototype to match `FIGURE_FENCES`, though not for the same reason. There the
 * key is a fence's info string, so ```constructor really does find something on
 * Object.prototype. Here the key comes from `extname`, which returns either an empty
 * string or one beginning with a dot, and no prototype key looks like that — measured,
 * after a test written to pin it turned out to pin nothing. It stays because a lookup
 * keyed by a name somebody else chose should not depend on that argument holding.
 */
const DOCUMENT_FIGURES: Record<string, { kind: BlockKind; cls: string }> = Object.assign(
  Object.create(null) as Record<string, { kind: BlockKind; cls: string }>,
  {
    '.dbml': { kind: 'dbml', cls: 'dbml' },
  },
);

/**
 * A whole file as one figure.
 *
 * One block over lines 1..N of the source as it is on disk. Not a synthesised fence
 * handed to `buildDoc`: an opening fence would take line 1 and every line of the file
 * would then report one higher than it sits, so a comment's anchor would be off by one
 * against the file the writer is editing.
 *
 * One block means one comment, on the figure rather than on the line that draws a
 * particular table. That is what #82 changes.
 */
function figureDoc(path: string, source: string, figure: { kind: BlockKind; cls: string }): Doc {
  const lines = source.split('\n');
  // A file ending in a newline has no line after it, as a markdown document's last block
  // does not: the split's empty tail is counted in lineCount, as buildDoc counts it, and
  // not in the block.
  const body = source.replace(/\n$/, '');
  return {
    path,
    lineCount: lines.length,
    blocks: [
      {
        startLine: 1,
        endLine: body.split('\n').length,
        kind: figure.kind,
        // The newline after <pre> is one the HTML parser drops, so a file that starts with
        // a blank line keeps it and the source shown matches the lines the parser reports.
        html: `<div class="${figure.cls}-block"><pre class="${figure.cls}">\n${esc(body)}</pre></div>`,
        text: body,
        depth: 0,
        quoted: false,
        flags: [],
      },
    ],
  };
}

export function buildDoc(path: string, source: string): Doc {
  const figure = DOCUMENT_FIGURES[extname(path).toLowerCase()];
  if (figure) return figureDoc(path, source, figure);

  const lines = source.split('\n');
  const fm = frontmatterRange(lines);
  const out: Block[] = [];

  let body = source;
  if (fm) {
    out.push(...frontmatterBlocks(lines, fm));
    // Blank out the frontmatter before parsing so line numbers stay intact
    const blanked = lines.slice();
    for (let ln = fm.start; ln <= fm.end; ln++) blanked[ln - 1] = '';
    body = blanked.join('\n');
  }

  const ctx: Ctx = { lines, out, depth: 0, quoted: false, containers: [], ends: [] };
  walk(md.parse(body, {}), ctx);

  // Pick up lines that produce no token (a bare "> " inside a quote, for example).
  // The invariant is that every non-blank line belongs to exactly one block.
  // Break it and you get the worst failure there is: the line you want to point at
  // is not on the screen.
  const covered = new Set<number>();
  for (const b of out) for (let ln = b.startLine; ln <= b.endLine; ln++) covered.add(ln);
  // The innermost container holding a line is the last one recorded that holds it: the
  // walk records a container before what is inside it. Not the one that starts last — a
  // list item's starts after its marker line, so a quote opened on that line starts
  // first and is still inside it. Filled once in recorded order rather than searched per
  // line, which on a note of many empty items was quadratic. Outside every container:
  // top level, unquoted.
  const innermost: (Container | undefined)[] = [];
  for (const c of ctx.containers) for (let ln = c.start; ln <= c.end; ln++) innermost[ln] = c;
  for (let ln = 1; ln <= lines.length; ln++) {
    const raw = lines[ln - 1]!;
    if (!raw.trim() || covered.has(ln)) continue;
    const inside = innermost[ln];
    const stripped = raw.replace(/^\s*>+\s?/, '');
    out.push({
      startLine: ln,
      endLine: ln,
      kind: 'paragraph',
      html: stripped.trim() ? `<p>${md.renderInline(stripped)}</p>` : '<p class="gap-line"></p>',
      text: raw,
      depth: inside?.depth ?? 0,
      quoted: inside?.quoted ?? false,
      flags: ['gap'],
    });
  }

  out.sort((a, b) => a.startLine - b.startLine || a.endLine - b.endLine);
  placeEnds(out, ctx.ends, lines.length);
  return { path, blocks: out, lineCount: lines.length };
}
