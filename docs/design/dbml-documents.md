# DBML documents

`akapen add schema.dbml` opens a DBML file and shows the entity-relationship diagram it describes.

This is one row in the table #139 defines, and it is written down separately only because DBML brings two things the other notations there do not: a parser of its own, and a rendering path that goes through the engine #83 introduces rather than straight to a renderer.

## What this depends on

| | What it provides | What is left here |
|---|---|---|
| #139 | Opening a file as a diagram: the extension-to-kind table, the whole file as one block, and the requirement that the block is built over the untouched source rather than a synthesised fence | Adding `.dbml` to the table |
| #83 | Graphviz as wasm in the browser, on its own bundle entry, loaded on demand | Producing DOT for it to lay out |

**#83 lands first.** DBML is drawn by graphviz, so building it before #83 means choosing a graphviz, and #83 then arrives to find one already there. Two wasm builds of the same engine in one binary is not a trade worth making for ordering.

## What DBML adds

A DBML parser, and a step that turns its output into DOT. Everything after the DOT string is #83's.

```mermaid
flowchart LR
  A["schema.dbml"] --> B["DBML parser"]
  B --> C["DOT"]
  C --> D["graphviz wasm (#83)"]
  D --> E["SVG"]
  E --> F["one block, the whole file"]
```

### The parser

`@dbml/parse`, the parser of the DBML project itself (holistics/dbml, Apache-2.0). It reads a document into a model of tables, columns, partials, enums and relationships, and puts its errors at a line and column. It does not produce DOT, so `packages/web/src/dbml.ts` builds the DOT from the model:

- a node per table, holding its name (with its schema when not the default) and a row per column with its type. Partial columns are spliced in where the table injects them, because the parser lists them beside the table, not in it
- a node per enum, with a row per value
- an edge per relationship, wherever it is declared (inline, standalone, named, composite), from the row of one endpoint's first column to the other's, labelled at each end with its cardinality (`1`, `*`, `0..1`, `0..*`). When exactly one end is many, the edge points from the many side to the other however the relationship is written (inline or standalone, `>` or `<`); a one-to-one or many-to-many relationship has no arrowhead
- ids and ports generated, never taken from the DBML text, so text only reaches label content, where it is escaped
- no colour at all, `headercolor` included. The page recolours graphviz's default black and white for its theme, and an explicit colour would survive that
- notes, indexes, checks, records and table groups are read and not drawn

Measured on 2026-12-14 against 22 constructs the DBML documentation shows, and as browser bundles built by `bun build --minify`:

| Parser | Constructs read | `dbml.js` |
|---|---|---|
| `@dbml/parse` 13.1.1 | 22 of 22 | 485 KB |
| `@dbml/core` 13.1.1 | 22 of 22 (it calls `@dbml/parse`) | 15.7 MB |
| `@softwaretechnik/dbml-renderer` 1.0.31 | 17 of 22 | 100 KB |
| `@egomobile/dbml-renderer` 3.0.1 | 12 of 22 | 97 KB |

## Rejected parsers

- `@egomobile/dbml-renderer`: the one the first build used.
    - It does not read `decimal(10,2)`, an unquoted non-ASCII name, a named `Ref`, a schema-qualified enum, a top-level `Note`, `TablePartial`, `checks` or `records`.
    - Its repository is archived (last push 2023-11-30).
    - It pulled a second graphviz in through `@viz-js/viz`, which had to be stubbed out at build time.
- `@softwaretechnik/dbml-renderer`: the project egomobile forked. It reads more, and still misses a named `Ref`, unquoted non-ASCII names, `TablePartial`, `checks` and `records`.
- `@dbml/core`: reads everything, because it is `@dbml/parse` plus SQL importers and an antlr4 runtime. 15.7 MB for code this never calls.
- Kroki: renders DBML natively over HTTP, and sends the schema under review to a third party.
- Converting to mermaid `erDiagram`: renders on GitHub for free, and drops the enums, notes and composite indexes that a schema review is about.

## Putting the SVG on the page

The engine that produces the SVG is #83's, so this is #83's problem too. It is recorded here because the measurements were made against DBML input, and because DBML gives the input an unusual shape: table names and notes are free text that ends up inside graphviz's HTML-like labels.

markdown-it runs with `html: false`, so HTML in a document is shown rather than run. That is not a formatting choice. akapen's page holds an authenticated session and shares an origin with `/api/comments` and with `/api/doc`, which returns the file's absolute path. Script on that page can read the document, its path and its comments, and can write. An SVG is XML, not a picture: it can carry `<script>`, event handlers and `javascript:` links. Rendering one from attacker-controlled text and putting it on the page is the same hole through a different door.

### What keeps text from becoming markup

Table and column names are free text, and they reach graphviz's HTML-like labels. `dbml.ts` escapes `&`, `<` and `>` in everything it puts into a label, and puts DBML text nowhere else: node ids and ports are generated. A test draws a table named `a<b&c"d` and reads the name back from the SVG as text.

Before that, against the first parser's renderer, four injected shapes were put through a real browser and checked for live handlers and `javascript:` links, with a positive control; none was live. Those are the reason the sanitizer below exists rather than the proof that it is enough.

### Sanitize from an allowlist

Removing `<script>` and `on*` removes what is already known to be dangerous. Graphviz's output vocabulary is small and fixed, so listing what may stay is shorter and stays closed against elements nobody has considered.

`<foreignObject>` is why the distinction matters: it puts HTML inside an SVG, and it is the element a denylist forgets. An allowlist drops it by not naming it.

Worth naming as considered: `<script>`, `<foreignObject>`, every `on*` attribute, `href` and `xlink:href` beginning `javascript:`, and external references from `<use>`.

### The test keeps its positive control

The check above becomes the test, positive control included. Without one, no findings cannot be told apart from a test that looks at nothing.

An earlier pass of this investigation searched the SVG as a string for `onclick`, matched the entity-escaped text, and concluded the opposite of the truth. A string search over generated markup does not answer this; parsing it into a DOM and reading attributes does.

## DBML that does not parse

The parser's message, with its line and column, above the source, which stays on screen. A schema is reviewed where it is, and a broken one still has text a comment can point at. #82 is what makes the source the place to comment line by line.

## Words

To be added to `docs/glossary.md` with the implementation, so each entry still points at something that exists.

| Word | What it is | Where it exists |
|---|---|---|
| document kind | what akapen reads a file as. Decided by extension; only parser selection reads it | the extension-to-kind table (#139) |
| markdown document, dbml document | a document named by its kind. Bare "document" is whichever is open | — |
| figure | a block drawn as a picture: a `mermaid` or `dot` fence, or a whole dbml document | `Block.kind` |

## Accepted limits

- **A DBML document cannot be commented line by line.** The whole file is one block, so it is worth one comment. #82 is what changes that, and #85 is the version worth having.
- **A round's frozen copy is still `rounds/NNN/content.md`,** and the review directory for `schema.dbml` is `schema.dbml-<hash>`. The name stops being true for a document that is not markdown. Left alone here: changing it means a second read path for reviews already on disk. Tracked in #145.
- **Only `.dbml`.** Another extension is a row in #139's table, but none is claimed to work.

## Not in scope

- **A `dbml` fence inside markdown.** What is wanted is a preview of a file that is opened directly. A fence is a different feature and nobody has asked for it.
- **Pulling a DBML file into a markdown document.** Not part of markdown, and akapen does not define a dialect.
