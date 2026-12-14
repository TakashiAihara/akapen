import { Graphviz } from '@hpcc-js/wasm-graphviz';
import { beforeAll, describe, expect, it } from 'vitest';
import dbmlToDot from '../src/dbml.ts';

/**
 * DBML in, DOT out, and the DOT laid out by the same graphviz the page uses.
 *
 * The cases are the constructs of the DBML documentation that a real schema uses. Each
 * one is laid out for real, because DOT that graphviz rejects is a broken figure on
 * screen however plausible the string looks.
 */
const CASES: Record<string, string> = {
  basic: 'Table users {\n  id integer [pk]\n  name varchar\n}',
  decimal: 'Table t {\n  price decimal(10,2)\n}',
  settings: 'Table t {\n  name varchar(255) [not null, unique, default: "x", note: \'n\']\n}',
  inlineRef: 'Table a {\n  id int [pk]\n}\nTable b {\n  a_id int [ref: > a.id]\n}',
  namedRef: 'Table a {\n  id int\n}\nTable b {\n  a_id int\n}\nRef x {\n  b.a_id > a.id\n}',
  compositeRef: 'Table a {\n  x int\n  y int\n}\nTable b {\n  x int\n  y int\n}\nRef: b.(x, y) > a.(x, y)',
  refSettings: 'Table a {\n  id int\n}\nTable b {\n  a_id int\n}\nRef: b.a_id > a.id [delete: cascade]',
  japaneseBare: 'Table 注文 {\n  id int\n}',
  japaneseQuoted: 'Table "注文" {\n  "番号" int\n}',
  schemaTable: 'Table core.users {\n  id int\n}',
  schemaEnum: 'Enum core.status {\n  active\n  inactive\n}\nTable core.u {\n  s core.status\n}',
  enumNote: "Enum status {\n  active [note: 'on']\n}\nTable t {\n  s status\n}",
  indexes: "Table t {\n  a int\n  b int\n  indexes {\n    (a, b) [unique]\n    a [name: 'ix']\n  }\n}",
  topNote: "Note doc {\n  'hello'\n}\nTable t {\n  id int\n}",
  tableNote: "Table t {\n  id int\n  Note: '''\n  multi\n  line\n  '''\n}",
  project: "Project p {\n  database_type: 'PostgreSQL'\n}\nTable t {\n  id int\n}",
  tableGroup: 'Table a {\n  id int\n}\nTableGroup g {\n  a\n}',
  alias: 'Table users as U {\n  id int\n}\nTable p {\n  uid int [ref: > U.id]\n}',
  headercolor: 'Table t [headercolor: #3498DB] {\n  id int\n}',
  tablePartial: 'TablePartial base {\n  id int [pk]\n}\nTable t {\n  ~base\n  name varchar\n}',
  checks: 'Table t {\n  price int\n  checks {\n    `price > 0`\n  }\n}',
  records: 'Table t {\n  id int\n}\nrecords t(id) {\n  1\n  2\n}',
};

let graphviz: Awaited<ReturnType<typeof Graphviz.load>>;
beforeAll(async () => {
  graphviz = await Graphviz.load();
});

/** Lay out the DOT the way the page does, and count what graphviz drew. */
async function draw(source: string) {
  const dot = await dbmlToDot(source);
  const svg = graphviz.dot(dot);
  return {
    dot,
    svg,
    nodes: svg.match(/<g id="[^"]*" class="node">/g)?.length ?? 0,
    edges: svg.match(/<g id="[^"]*" class="edge">/g)?.length ?? 0,
  };
}

/** The visible text graphviz wrote, entities decoded, in drawing order. */
function texts(svg: string): string[] {
  return [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) =>
    (m[1] ?? '')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&quot;', '"')
      .replaceAll('&#39;', "'")
      .replaceAll('&amp;', '&'),
  );
}

// `one` is declared first, so the node order is not the direction either.
const TWO = 'Table one {\n  id int\n}\nTable many {\n  one_id int\n}\n';
const inline = (op: string) => `Table one {\n  id int\n}\nTable many {\n  one_id int [ref: ${op} one.id]\n}`;

/** The one edge in the DOT: its two ends, each with the label at that end, and its attributes. */
function edgeOf(dot: string) {
  const m = /^\s*(t\d+):c0 -> (t\d+):c0 \[taillabel="([^"]*)", headlabel="([^"]*)"(.*)\];$/m.exec(dot);
  expect(m).not.toBeNull();
  const [, tail, head, tailLabel, headLabel, rest] = m ?? [];
  return { tail, head, labels: { [tail ?? '']: tailLabel, [head ?? '']: headLabel }, rest };
}

describe('dbmlToDot', () => {
  it.each(Object.entries(CASES))('turns %s into DOT graphviz lays out', async (_, source) => {
    const { dot, svg } = await draw(source);
    expect(dot).toMatch(/^\s*digraph\b/);
    expect(svg).toContain('<svg');
  });

  it('draws a table as one node naming its columns and their types', async () => {
    const { nodes, svg } = await draw(
      'Table orders {\n  id integer [pk]\n  price decimal(10,2) [not null]\n  status varchar(255)\n}',
    );
    expect(nodes).toBe(1);
    const shown = texts(svg);
    for (const word of ['orders', 'id', 'integer', 'price', 'decimal(10,2)', 'status', 'varchar(255)']) {
      expect(shown).toContain(word);
    }
  });

  it('names a table outside the default schema with its schema', async () => {
    const { svg } = await draw('Table core.users {\n  id int\n}');
    expect(texts(svg)).toContain('core.users');
  });

  it('keeps a table name that is not ASCII', async () => {
    const { svg } = await draw('Table 注文 {\n  番号 int\n}');
    expect(texts(svg)).toEqual(expect.arrayContaining(['注文', '番号']));
  });

  it('draws one edge per relationship, wherever it is declared', async () => {
    // One inline, one standalone, one named, one composite: four relationships, five tables.
    const { nodes, edges } = await draw(
      [
        'Table a {\n  id int [pk]\n  x int\n  y int\n}',
        'Table b {\n  a_id int [ref: > a.id]\n}',
        'Table c {\n  a_id int\n}',
        'Table d {\n  a_id int\n}',
        'Table e {\n  x int\n  y int\n}',
        'Ref: c.a_id > a.id',
        'Ref named {\n  d.a_id > a.id\n}',
        'Ref: e.(x, y) > a.(x, y)',
      ].join('\n'),
    );
    expect([nodes, edges]).toEqual([5, 4]);
  });

  it('draws the columns a table takes from a partial, in the place it takes them', async () => {
    // The parser lists a partial beside the table rather than inside it, so a drawing
    // that reads only the table's own columns loses `id` here.
    const { svg } = await draw(
      'TablePartial base {\n  id int [pk]\n}\nTable t {\n  first varchar\n  ~base\n  last varchar\n}',
    );
    const shown = texts(svg);
    expect(shown.filter((t) => ['first', 'id', 'last'].includes(t))).toEqual(['first', 'id', 'last']);
  });

  it('shows an enum column typed with its schema', async () => {
    // The enum's own node is also called core.state, so the type is read from the row.
    const { dot } = await draw('Enum core.state {\n  a\n}\nTable t {\n  s core.state\n}');
    expect(dot).toMatch(/>s<\/TD>\s*<TD[^>]*>core\.state<\/TD>/);
  });

  it('draws a column the table and a partial both name once, as the table has it', async () => {
    const { svg } = await draw(
      'TablePartial base {\n  id bigint\n  at int\n}\nTable t {\n  id uuid\n  ~base\n}',
    );
    const shown = texts(svg);
    expect(shown.filter((t) => t === 'id')).toHaveLength(1);
    expect(shown).toContain('uuid');
    expect(shown).not.toContain('bigint');
  });

  it('attaches an edge to the rows the relationship names', async () => {
    // `x` is not the first column on either side, so an edge that lands on the first row
    // or on the node as a whole is told apart from one that lands on the right row.
    const { dot } = await draw(
      'Table a {\n  id int\n  x int\n}\nTable b {\n  id int\n  y int\n  a_x int [ref: > a.x]\n}',
    );
    const edge = /(\w+):(\w+)\s*->\s*(\w+):(\w+)/.exec(dot);
    expect(edge).not.toBeNull();
    const [, fromNode, fromPort, toNode, toPort] = edge ?? [];
    const cellAt = (node: string | undefined, port: string | undefined) => {
      const label = new RegExp(`^\\s*${node} \\[[\\s\\S]*?>\\];`, 'm').exec(dot)?.[0] ?? '';
      return new RegExp(`PORT="${port}">([^<]*)<`).exec(label)?.[1];
    };
    expect([cellAt(fromNode, fromPort), cellAt(toNode, toPort)]).toEqual(['a_x', 'x']);
  });

  it.each([
    ['inline >', inline('>'), '*', '1'],
    ['inline <', 'Table one {\n  id int [ref: < many.one_id]\n}\nTable many {\n  one_id int\n}', '*', '1'],
    ['standalone >', `${TWO}Ref: many.one_id > one.id`, '*', '1'],
    ['standalone <', `${TWO}Ref: one.id < many.one_id`, '*', '1'],
    ['named', `${TWO}Ref r {\n  many.one_id > one.id\n}`, '*', '1'],
    ['inline ?>', inline('?>'), '0..*', '1'],
    ['standalone ?>', `${TWO}Ref: many.one_id ?> one.id`, '0..*', '1'],
    ['inline >?', inline('>?'), '*', '0..1'],
    ['standalone <?', `${TWO}Ref: one.id <? many.one_id`, '0..*', '1'],
    ['standalone ?>?', `${TWO}Ref: many.one_id ?>? one.id`, '0..*', '0..1'],
  ])(
    'draws a one-to-many relationship written %s from the many side to the one',
    async (_, source, manyEnd, oneEnd) => {
      const { dot } = await draw(source);
      expect(edgeOf(dot)).toEqual({ tail: 't1', head: 't0', labels: { t1: manyEnd, t0: oneEnd }, rest: '' });
    },
  );

  it.each([
    ['inline', 'Table many {\n  one_id int [ref: > one.id]\n}\nTable one {\n  id int\n}'],
    ['standalone', 'Table many {\n  one_id int\n}\nTable one {\n  id int\n}\nRef: many.one_id > one.id'],
  ])(
    'draws a one-to-many relationship written %s from the many side when the many table comes first',
    async (_, source) => {
      const { dot } = await draw(source);
      expect(edgeOf(dot)).toMatchObject({ tail: 't0', head: 't1', labels: { t0: '*', t1: '1' } });
    },
  );

  it.each([
    ['inline -', inline('-'), '1', '1'],
    ['standalone -', `${TWO}Ref: many.one_id - one.id`, '1', '1'],
    ['inline <>', inline('<>'), '*', '*'],
    ['standalone <>', `${TWO}Ref: one.id <> many.one_id`, '*', '*'],
    ['inline -?', inline('-?'), '1', '0..1'],
    ['standalone ?-', `${TWO}Ref: one.id ?- many.one_id`, '1', '0..1'],
    ['standalone ?<>', `${TWO}Ref: many.one_id ?<> one.id`, '0..*', '*'],
  ])(
    'draws a %s relationship, which has no many side or two, without an arrowhead',
    async (_, source, manyEnd, oneEnd) => {
      const { dot, svg } = await draw(source);
      const edge = edgeOf(dot);
      expect(edge.rest).toBe(', dir=none');
      expect(edge.labels).toEqual({ t1: manyEnd, t0: oneEnd });
      expect(texts(svg).filter((text) => text === manyEnd || text === oneEnd)).toHaveLength(2);
    },
  );

  it('draws an enum as a node of its own, with its values', async () => {
    const { nodes, svg } = await draw('Enum state {\n  draft\n  shipped\n}\nTable t {\n  s state\n}');
    expect(nodes).toBe(2);
    expect(texts(svg)).toEqual(expect.arrayContaining(['state', 'draft', 'shipped']));
  });

  it('escapes names, so a name is text in the figure and not markup in the label', async () => {
    const { svg } = await draw('Table "a<b&c\\"d" {\n  "x>y" int\n}');
    expect(texts(svg)).toEqual(expect.arrayContaining(['a<b&c"d', 'x>y']));
  });

  it('sets no colour, so the page paints the figure in either theme', async () => {
    // headercolor is the one colour DBML carries. Painting a cell makes graphviz keep
    // black text in that node on a dark page, so it is left out (and README says so).
    const { dot } = await draw('Table t [headercolor: #3498DB] {\n  id int\n}');
    expect(dot).not.toMatch(/\b(?:bgcolor|fillcolor|fontcolor|color)\s*=/i);
  });
});

describe('a schema that does not parse', () => {
  it.each([
    ['an unclosed setting', 'Table users {\n  id integer [pk\n}\n', 3],
    ['a ref to a table that is not there', 'Table a {\n  id int\n}\nRef: a.id > missing.id\n', 4],
    ['a table with no columns', 'Table t {\n}\n', 1],
  ])('names the line for %s', async (_, source, line) => {
    await expect(dbmlToDot(source)).rejects.toThrow(new RegExp(`^line ${line}:\\d+ \\S`));
  });
});
