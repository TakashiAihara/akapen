/**
 * DBML in, DOT out. Its own entry, for the reason mermaid and graphviz have one: the
 * parser is fetched only when a document actually holds a schema.
 *
 * The layout is graphviz's, so this file ends at DOT. No colour is set anywhere: the
 * page repaints graphviz's black-and-white default for its theme, and an explicit
 * colour would survive that.
 */
import { Compiler, DEFAULT_ENTRY, MemoryProjectLayout } from '@dbml/parse';
import type { Column, ColumnType, Table } from '@dbml/parse';

/**
 * The markup characters a label's text cannot carry. `&` goes first so the escapes it
 * introduces are not themselves escaped. A `"` is plain text there: DBML text never goes
 * into an attribute, since ids and ports are generated.
 */
const escapeLabel = (text: string): string =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/** The parser reports the default schema as null; anything else qualifies the name. */
const displayName = (schemaName: string | null, name: string): string =>
  schemaName === null ? name : `${schemaName}.${name}`;

const typeText = (type: ColumnType): string =>
  type.schemaName === null ? type.type_name : `${type.schemaName}.${type.type_name}`;

const cell = (text: string, port?: string): string =>
  `<TD${port === undefined ? '' : ` PORT="${port}"`}>${escapeLabel(text)}</TD>`;

/** A title row, then one row per entry: two cells for a column, one for an enum value. */
function nodeLabel(title: string, columnCount: number, rows: string[]): string {
  return `<TABLE BORDER="0" CELLBORDER="1" CELLSPACING="0">\n<TR><TD COLSPAN="${columnCount}">${escapeLabel(title)}</TD></TR>\n${rows.join('\n')}\n</TABLE>`;
}

/**
 * The columns a table shows: its own fields with each partial's fields spliced in where
 * the `~partial` line sits. `order` counts columns and injections together, so the own
 * fields take the slots the injections leave, in order. A partial column named like one
 * of the table's own is not drawn — the table's own wins.
 */
function drawnColumns(table: Table, partials: ReadonlyMap<string, readonly Column[]>): Column[] {
  const seen = new Set(table.fields.map((field) => field.name));
  const injectedAt = new Map(
    table.partials.map((injection): [number, string] => [injection.order, injection.name]),
  );
  const drawn: Column[] = [];
  let own = 0;
  for (let pos = 0; pos < table.fields.length + table.partials.length; pos++) {
    const partial = injectedAt.get(pos);
    if (partial !== undefined) {
      for (const column of partials.get(partial)!) {
        if (seen.has(column.name)) continue;
        seen.add(column.name);
        drawn.push(column);
      }
    } else if (own < table.fields.length) {
      drawn.push(table.fields[own]!);
      own += 1;
    }
  }
  return drawn;
}

/** The port of the row a ref lands on: the endpoint's first field name. */
const portOf = (columns: readonly Column[], field: string | undefined): string => {
  if (field === undefined) return '';
  const index = columns.findIndex((column) => column.name === field);
  return index === -1 ? '' : `:c${index}`;
};

/** Whether a relationship end is a many side: the parser gives `*` or `0..*` for one. */
const many = (relation: string): boolean => relation.endsWith('*');

/** Names can hold dots when quoted, so a table is keyed by the (schema, name) pair. */
const tableKey = (schemaName: string | null, name: string): string => JSON.stringify([schemaName, name]);

/** Throws with the parser's diagnostic and line, or resolves to the DOT digraph. */
export default async function dbmlToDot(source: string): Promise<string> {
  const layout = new MemoryProjectLayout();
  layout.setSource(DEFAULT_ENTRY, source);
  const compiler = new Compiler(layout);

  const error = compiler.parse.errors(DEFAULT_ENTRY)[0];
  if (error !== undefined) {
    const { line, column } = error.nodeOrToken.startPos;
    throw new Error(`line ${line + 1}:${column + 1} ${error.diagnostic}`);
  }

  const db = compiler.parse.rawDb(DEFAULT_ENTRY);
  if (db === undefined) throw new Error('the DBML compiler produced no database');

  const partials = new Map<string, Column[]>(
    db.tablePartials.map((partial): [string, Column[]] => [partial.name, partial.fields]),
  );

  const lines = ['digraph {', '  rankdir=LR;'];
  const tableNodes = new Map<string, { id: string; columns: Column[] }>();

  for (const [index, table] of db.tables.entries()) {
    const id = `t${index}`;
    const columns = drawnColumns(table, partials);
    tableNodes.set(tableKey(table.schemaName, table.name), { id, columns });
    const rows = columns.map(
      (column, rowIndex) => `<TR>${cell(column.name, `c${rowIndex}`)}${cell(typeText(column.type))}</TR>`,
    );
    lines.push(
      `  ${id} [shape=plaintext, label=<${nodeLabel(displayName(table.schemaName, table.name), 2, rows)}>];`,
    );
  }

  for (const [index, enumeration] of db.enums.entries()) {
    const id = `e${index}`;
    const rows = enumeration.values.map((value) => `<TR>${cell(value.name)}</TR>`);
    lines.push(
      `  ${id} [shape=plaintext, label=<${nodeLabel(displayName(enumeration.schemaName, enumeration.name), 1, rows)}>];`,
    );
  }

  for (const ref of db.refs) {
    // The parser lists a standalone `Ref` in the order it is written, and an inline
    // `ref:` as the referenced column first, so the list order is not the direction.
    // Each endpoint's `relation` (`1`, `*`, `0..1`, `0..*`) does not depend on the form:
    // the edge runs from the many side to the other, and has no arrowhead when neither
    // or both ends are many.
    const [first, second] = ref.endpoints;

    const [from, to] = many(second.relation) ? [second, first] : [first, second];
    const fromNode = tableNodes.get(tableKey(from.schemaName, from.tableName));
    const toNode = tableNodes.get(tableKey(to.schemaName, to.tableName));
    if (fromNode === undefined || toNode === undefined) continue;
    const arrow = many(from.relation) === many(to.relation) ? ', dir=none' : '';
    lines.push(
      `  ${fromNode.id}${portOf(fromNode.columns, from.fieldNames[0])} -> ${toNode.id}${portOf(toNode.columns, to.fieldNames[0])} [taillabel="${from.relation}", headlabel="${to.relation}"${arrow}];`,
    );
  }

  lines.push('}');
  return lines.join('\n');
}
