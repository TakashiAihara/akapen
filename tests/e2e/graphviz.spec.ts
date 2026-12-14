/**
 * Graphviz figures, drawn in the browser.
 *
 * Three things only a real browser answers. That the wasm engine reaches the page from
 * akapen itself and not from the network; that a graph a document made unrenderable
 * leaves its source on screen; and that what ends up in the DOM carries nothing
 * executable. The last is the reason this file is not a unit test — a string search over
 * generated markup matches entity-escaped text and reports the opposite of the truth,
 * which is a mistake that was actually made while designing this.
 */
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { expect, test } from './fixtures.ts';

const GRAPH = ['```dot', 'digraph { rankdir=LR; a -> b; b -> c }', '```'].join('\n');

/** Append a fence and cut a round, which is how new content reaches the screen. */
async function show(
  page: import('@playwright/test').Page,
  akapen: { url: string; append: (t: string) => void },
  body: string,
) {
  await page.goto(akapen.url);
  await expect(page.locator('.row').first()).toBeVisible();
  akapen.append(`\n${body}\n`);
  await page.locator('#nextRound').click();
  await expect(page.locator('#round')).toHaveText('R002');
}

test('draws a dot fence, without reaching the network for the engine', async ({ page, akapen }) => {
  const offSite: string[] = [];
  const engine: string[] = [];
  page.on('request', (r) => {
    if (new URL(r.url()).origin !== akapen.origin) offSite.push(r.url());
    if (new URL(r.url()).pathname === '/graphviz.js') engine.push(r.url());
  });

  await show(page, akapen, GRAPH);

  const svg = page.locator('.graphviz-block svg');
  await expect(svg).toBeVisible();
  // The nodes are in the picture, so this is the drawing rather than an empty frame. Read
  // from <text>: the svg's own text includes the <title> of every edge (`a->b`), which
  // would still name the nodes with every label gone.
  const labels = await page.locator('.graphviz-block svg text').allTextContents();
  expect(labels.toSorted()).toEqual(['a', 'b', 'c']);

  // Everything the page loaded came from akapen. The engine's own source calls fetch for
  // its wasm; bundling inlines it, and that is what this holds in place. The engine
  // request is the positive control: an empty list is only worth something when the
  // page did load something.
  expect(engine).toHaveLength(1);
  expect(offSite).toEqual([]);
});

test('keeps the source on screen when the graph does not compile', async ({ page, akapen }) => {
  await show(page, akapen, ['```dot', 'digraph { a -> }', '```'].join('\n'));

  // The message first. Drawing is asynchronous — the engine has to load before it can
  // fail — so asserting on the source before then finds the source that has not been
  // touched yet, and passes whatever the failure path goes on to do with it. That is not
  // a hypothetical: written the other way round, this test also passed against a build
  // that threw the source away.
  await expect(page.locator('.figure-error')).toBeVisible();

  // A broken graph is when a reviewer most needs to point at the line that broke it.
  await expect(page.locator('.graphviz-block pre.graphviz')).toHaveCount(1);
  await expect(page.locator('.graphviz-block pre.graphviz')).toContainText('digraph { a -> }');
  await expect(page.locator('.graphviz-block svg')).toHaveCount(0);
});

test('puts nothing executable in the document, and the check would notice if it did', async ({
  page,
  akapen,
}) => {
  // A label graphviz passes straight through, and a URL it turns into a link.
  await show(
    page,
    akapen,
    ['```dot', 'digraph { n [label="x", URL="javascript:alert(1)"]; m [label="y"]; n -> m }', '```'].join(
      '\n',
    ),
  );
  await expect(page.locator('.graphviz-block svg')).toBeVisible();

  const live = (selector: string) =>
    page.evaluate((sel) => {
      const root = document.querySelector(sel);
      if (!root) return ['no such element'];
      const found: string[] = [];
      for (const el of root.querySelectorAll('*')) {
        for (const attr of el.attributes) {
          if (/^on/i.test(attr.name)) found.push(`${el.tagName}@${attr.name}`);
          if (/^(href|xlink:href)$/i.test(attr.name) && /^\s*javascript:/i.test(attr.value)) {
            found.push(`${el.tagName}@${attr.name}=javascript:`);
          }
        }
        if (['script', 'foreignobject'].includes(el.tagName.toLowerCase())) found.push(el.tagName);
      }
      return found;
    }, selector);

  expect(await live('.graphviz-block')).toEqual([]);

  // The scan above only knows the shapes it was told to look for, so it would miss an
  // <iframe> or an <object> arriving by some route nobody predicted. What is on the page
  // is therefore also checked against the list of what may be there.
  const elements = await page.evaluate(() =>
    [
      ...new Set(
        [...document.querySelectorAll('.graphviz-block svg, .graphviz-block svg *')].map((e) => e.localName),
      ),
    ].toSorted(),
  );
  const allowed = new Set([
    'svg',
    'g',
    'title',
    'a',
    'path',
    'polygon',
    'polyline',
    'line',
    'rect',
    'circle',
    'ellipse',
    'text',
    'tspan',
    'defs',
    'linearGradient',
    'radialGradient',
    'stop',
  ]);
  expect(elements.filter((name) => !allowed.has(name))).toEqual([]);

  // The positive control. Without it, the empty result above is indistinguishable from a
  // check that walks nothing — which is the failure this whole test exists to avoid.
  await page.evaluate(() => {
    const probe = document.createElement('div');
    probe.id = 'sanitizer-probe';
    probe.innerHTML =
      '<svg xmlns="http://www.w3.org/2000/svg"><text onclick="void 0">t</text>' +
      '<a xlink:href="javascript:void 0">l</a></svg>';
    document.body.append(probe);
  });
  expect(await live('#sanitizer-probe')).toEqual(['text@onclick', 'a@xlink:href=javascript:']);
});

// The OS and the reader each choose dark on their own, and the second is the one a
// colour-scheme media query would miss.
/** Every way a colour reaches a graphviz drawing: defaults, filled nodes, labels on each part. */
const PAINTED = [
  '```dot',
  'digraph { label="G"; a -> b [label="e"]; a -> f;',
  '  f [style=filled fillcolor=lightblue]; w [shape=box style=filled fillcolor=white];',
  '  k [style=filled fillcolor=black fontcolor=white]; r [fontcolor=red];',
  '  subgraph cluster_x { label="C"; c } }',
  '```',
].join('\n');

/** Computed paint of the parts the dark rules are about, read off `root`. */
function paintOf(page: import('@playwright/test').Page, root: string) {
  return page.evaluate((sel) => {
    const svg = document.querySelector(sel);
    if (!svg) return { missing: sel };
    const node = (name: string) =>
      [...svg.querySelectorAll('g.node')].find((g) => g.querySelector('title')?.textContent === name);
    // Inside the callback because it runs in the page, where nothing outside it exists.
    // oxlint-disable-next-line unicorn/consistent-function-scoping
    const read = (el: Element | null | undefined, prop: 'fill' | 'stroke') =>
      el ? getComputedStyle(el)[prop] : 'no such element';
    const fill = (el: Element | null | undefined) => read(el, 'fill');
    const stroke = (el: Element | null | undefined) => read(el, 'stroke');
    return {
      sheet: fill(svg.querySelector(':scope > g.graph > polygon')),
      graphLabel: fill(svg.querySelector(':scope > g.graph > text')),
      edgeLine: stroke(svg.querySelector('g.edge path')),
      arrowhead: fill(svg.querySelector('g.edge polygon')),
      edgeLabel: fill(svg.querySelector('g.edge text')),
      clusterLabel: fill(svg.querySelector('g.cluster text')),
      plainOutline: stroke(node('a')?.querySelector('ellipse')),
      plainLabel: fill(node('a')?.querySelector('text')),
      pastelFill: fill(node('f')?.querySelector('ellipse')),
      pastelLabel: fill(node('f')?.querySelector('text')),
      whiteFill: fill(node('w')?.querySelector('polygon')),
      whiteLabel: fill(node('w')?.querySelector('text')),
      blackFill: fill(node('k')?.querySelector('ellipse')),
      blackLabel: fill(node('k')?.querySelector('text')),
      namedLabel: fill(node('r')?.querySelector('text')),
    };
  }, root);
}

const INK = 'oklch(0.92 0.008 250)'; // --ak-fg, dark
const PAPER = 'oklch(0.18 0.01 250)'; // --ak-bg, dark
const BLACK = 'rgb(0, 0, 0)';
const WHITE = 'rgb(255, 255, 255)';

/**
 * Graphviz's defaults follow the page; what the author painted stays. A filled node keeps
 * its fill, so its label keeps graphviz's black: turned to the page's ink, it would be
 * pale on pale.
 */
const DARK = {
  sheet: PAPER,
  graphLabel: INK,
  edgeLine: INK,
  arrowhead: INK,
  edgeLabel: INK,
  clusterLabel: INK,
  plainOutline: INK,
  plainLabel: INK,
  pastelFill: 'rgb(173, 216, 230)',
  pastelLabel: BLACK,
  whiteFill: WHITE,
  whiteLabel: BLACK,
  blackFill: BLACK,
  blackLabel: WHITE,
  namedLabel: 'rgb(255, 0, 0)',
};

// The OS and the reader each choose dark on their own, and the second is the one a
// colour-scheme media query would miss.
for (const [how, os, chosen] of [
  ['the OS', 'dark', null],
  ['the reader, on a light OS', 'light', 'dark'],
] as const) {
  test(`repaints graphviz's defaults, and only those, on a page made dark by ${how}`, async ({
    page,
    akapen,
  }) => {
    await page.emulateMedia({ colorScheme: os });
    await show(page, akapen, PAINTED);
    if (chosen) await page.evaluate((t) => document.documentElement.setAttribute('data-theme', t), chosen);
    await expect(page.locator('.graphviz-block svg')).toBeVisible();

    // One comparison over every part, so a failure names each one that moved.
    expect(await paintOf(page, '.graphviz-block svg')).toEqual(DARK);
  });
}

test('keeps a colour the author named on the graph label and an edge label', async ({ page, akapen }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await show(
    page,
    akapen,
    ['```dot', 'digraph { label="G" fontcolor=red; a -> b [label="e" fontcolor=blue] }', '```'].join('\n'),
  );
  await expect(page.locator('.graphviz-block svg')).toBeVisible();
  const paint = await paintOf(page, '.graphviz-block svg');
  expect([paint.graphLabel, paint.edgeLabel]).toEqual(['rgb(255, 0, 0)', 'rgb(0, 0, 255)']);
});

test('enlarges a graphviz figure, painted the same as on the sheet', async ({ page, akapen }) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await show(page, akapen, PAINTED);
  await page.locator('.graphviz-block svg').click();
  await expect(page.locator('#zoom svg')).toBeVisible();
  // The copy is outside the block, which is why the rules key on the svg's own class.
  expect(await paintOf(page, '#zoom svg')).toEqual(DARK);
});

test('says why on the figure when the engine does not load', async ({ page, akapen }) => {
  await page.route('**/graphviz.js', (route) => route.fulfill({ status: 500, body: 'no' }));
  await show(page, akapen, GRAPH);
  await expect(page.locator('.graphviz-block .figure-error')).toBeVisible();
  await expect(page.locator('.graphviz-block pre.graphviz')).toContainText('digraph');
});

/**
 * `sanitizeSvg` on markup graphviz would never write. Graphviz escapes what a document
 * gives it, so driving the sanitizer through DOT alone exercises almost none of it: with
 * the allowlists removed, the end-to-end test above still passes. This puts the module
 * itself in a real browser and hands it the shapes it exists to stop.
 */
test('strips from an svg everything that is not plain graphviz drawing', async ({ page, akapen }) => {
  // Bundled the way the page gets it, by the bun every run of this suite already has.
  const svgModule = fileURLToPath(new URL('../../packages/web/src/svg.ts', import.meta.url));
  const js = execFileSync('bun', ['build', svgModule, '--target', 'browser'], { encoding: 'utf8' });
  const exported = /export\s*\{\s*sanitizeSvg\s*\};?\s*$/;
  expect(js).toMatch(exported);
  await page.goto(akapen.url);
  await page.addScriptTag({
    content: `${js.replace(exported, '')}\nwindow.sanitizeSvg = sanitizeSvg;`,
  });

  const run = (markup: string) =>
    page.evaluate((m) => {
      const sanitize = (window as unknown as { sanitizeSvg: (s: string) => SVGSVGElement | null })
        .sanitizeSvg;
      const root = sanitize(m);
      if (!root) return null;
      return [root, ...root.querySelectorAll('*')].map(
        (el) =>
          `${el.namespaceURI === 'http://www.w3.org/2000/svg' ? '' : 'foreign:'}${el.localName}` +
          [...el.attributes]
            .map((a) => ` ${a.name}=${a.value}`)
            .toSorted()
            .join(''),
      );
    }, markup);

  const NS = 'xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"';
  const out = await run(
    `<svg ${NS}>` +
      '<script>alert(1)</script>' +
      '<style>*{background:url(https://x.test/a)}</style>' +
      '<foreignObject><iframe xmlns="http://www.w3.org/1999/xhtml" src="https://x.test"/></foreignObject>' +
      '<image href="https://x.test/i.png"/>' +
      '<g xmlns="http://www.w3.org/1999/xhtml"><b>xhtml</b></g>' +
      '<text onclick="alert(1)" style="fill:red">t</text>' +
      '<a xlink:href="&#9;JaVaScRiPt:alert(1)">j</a>' +
      '<a href="https://x.test/ok">h</a>' +
      '<a href="http://x.test/ok">p</a>' +
      '<a href="mailto:x@x.test">m</a>' +
      '<a href="guide.html">r</a>' +
      '<linearGradient id="g" href="https://x.test/g"><set attributeName="href" to="javascript:alert(1)"/></linearGradient>' +
      '<rect fill="url(https://x.test/f)" stroke="url(#g)" width="1"/>' +
      '<g id="doc" class="node row">n</g>' +
      '<g class="row">r</g>' +
      '</svg>',
  );
  expect(out).toEqual([
    'svg xmlns:xlink=http://www.w3.org/1999/xlink xmlns=http://www.w3.org/2000/svg',
    'text',
    'a',
    'a href=https://x.test/ok rel=noopener noreferrer target=_blank',
    'a href=http://x.test/ok rel=noopener noreferrer target=_blank',
    'a href=mailto:x@x.test rel=noopener noreferrer target=_blank',
    'a href=guide.html rel=noopener noreferrer target=_blank',
    'linearGradient',
    'rect width=1',
    'g class=node',
    'g',
  ]);

  expect(await run(`<svg ${NS}><g></svg>`)).toBeNull();
  expect(await run('<div>not svg</div>')).toBeNull();
  // Named svg, in another namespace: XHTML, where its children are not drawing.
  expect(await run('<svg xmlns="http://www.w3.org/1999/xhtml"><g/></svg>')).toBeNull();
});
