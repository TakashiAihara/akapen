/**
 * Turn generated SVG markup into a node that is safe to put on the page.
 *
 * An SVG is XML, not a picture. It can carry `<script>`, event handlers and
 * `javascript:` links, and the text a figure is drawn from is written by whoever wrote
 * the document — which akapen does not assume is the reader. markdown-it runs with
 * `html: false` for that reason, and a figure must not be the way back in: this page
 * holds an authenticated session and shares an origin with `/api/comments` and with
 * `/api/doc`, which returns the file's absolute path.
 *
 * The list says what may stay rather than what must go. Graphviz emits a small fixed
 * vocabulary — nine elements over five kinds of graph — so enumerating it is both
 * shorter than the alternative and closed against whatever a future version, or another
 * renderer, decides to emit. `<foreignObject>` is the case that makes the difference:
 * it puts HTML inside an SVG, and it is exactly what a list of things-to-remove forgets.
 */

/** Elements graphviz produces, and nothing else. */
const ELEMENTS = new Set([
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

/**
 * `<image>` is deliberately absent. Graphviz emits one for `image=`, and it would make
 * the document able to name a URL that the page then fetches. Serving files that sit
 * beside the document is its own decision (#81), not something a figure grants.
 */

/**
 * `id` and `class` are absent from the list and handled below. A figure sits in the
 * page's own tree, where `.row` and a handful of ids are what the page finds its parts by;
 * DOT lets a document set both (`n [class="row"]`), and the page would then count part of
 * a drawing as one of its rows. Graphviz's own classes are kept, since the stylesheet keys
 * on them. Ids are dropped: graphviz numbers them from zero per figure, so two figures on
 * one page collide anyway, and nothing on a kept element refers to one.
 */
const ATTRIBUTES = new Set([
  'transform',
  'viewBox',
  'preserveAspectRatio',
  'width',
  'height',
  'x',
  'y',
  'dx',
  'dy',
  'x1',
  'y1',
  'x2',
  'y2',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'd',
  'points',
  'fill',
  'fill-opacity',
  'fill-rule',
  'stroke',
  'stroke-width',
  'stroke-dasharray',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-opacity',
  'opacity',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'text-anchor',
  'offset',
  'stop-color',
  'stop-opacity',
  'gradientUnits',
  'xmlns',
  'xmlns:xlink',
  'xml:space',
  'xlink:title',
]);

const CLASSES = new Set(['graph', 'node', 'edge', 'cluster']);

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Where a kept link may lead, resolved against the page the way a click would resolve it,
 * so spelling (`JaVaScRiPt:`, a leading tab, `//host`) cannot change the answer.
 */
const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function safeLink(value: string): boolean {
  try {
    return LINK_PROTOCOLS.has(new URL(value, document.baseURI).protocol);
  } catch {
    return false;
  }
}

/** A paint that names a `url(...)` would fetch it, or point at an id that is no longer there. */
const PAINT = new Set(['fill', 'stroke']);

function scrub(el: Element): void {
  // Snapshots, both of them. `children` and `attributes` are live, and this walk removes
  // from them as it goes: iterating the collection itself skips the entry after each
  // removal, which is how half of a list survives a filter that looks like it ran.
  for (const child of Array.from(el.children)) {
    if (child.namespaceURI !== SVG_NS || !ELEMENTS.has(child.localName)) {
      child.remove();
      continue;
    }
    scrub(child);
  }

  for (const attr of Array.from(el.attributes)) {
    const name = attr.name;
    if (name === 'href' || name === 'xlink:href') {
      if (el.localName !== 'a' || !safeLink(attr.value)) el.removeAttributeNode(attr);
      continue;
    }
    if (name === 'class') {
      const kept = attr.value.split(/\s+/).filter((c) => CLASSES.has(c));
      if (kept.length) attr.value = kept.join(' ');
      else el.removeAttributeNode(attr);
      continue;
    }
    if (PAINT.has(name) && /url\s*\(/i.test(attr.value)) {
      el.removeAttributeNode(attr);
      continue;
    }
    if (!ATTRIBUTES.has(name)) el.removeAttributeNode(attr);
  }

  // A kept link opens beside the document rather than in place of it, which would take
  // an unsent comment with it.
  if (el.localName === 'a' && (el.hasAttribute('href') || el.hasAttribute('xlink:href'))) {
    el.setAttribute('target', '_blank');
    el.setAttribute('rel', 'noopener noreferrer');
  }
}

/**
 * Parse `markup` and return its root, with everything not on the lists above removed.
 *
 * Returns null when the markup does not parse as SVG, wholly or in part, so a caller
 * shows its own message rather than an empty or truncated box. Chromium replaces the
 * whole document with an error page on any XML error, which the root check catches
 * (measured). An engine that kept the part it had read would leave an `<svg>` root with
 * the error inside it; the parsererror check is for that case, and no test reaches it.
 */
export function sanitizeSvg(markup: string): SVGSVGElement | null {
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const root = parsed.documentElement;
  if (!root || root.namespaceURI !== SVG_NS || root.localName !== 'svg') return null;
  if (parsed.getElementsByTagName('parsererror').length) return null;
  scrub(root);
  return root as unknown as SVGSVGElement;
}
