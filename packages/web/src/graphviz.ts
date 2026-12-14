/**
 * graphviz gets its own entry, for the reason mermaid has one: a document with no figure
 * in it must not parse an engine it will never call.
 *
 * The wasm is inlined by the bundler rather than fetched at load time, so this file is
 * the whole of it — nothing reaches the network, which is not negotiable for a tool that
 * is often looking at something private.
 */
import { Graphviz } from '@hpcc-js/wasm-graphviz';

// The promise rather than the engine, so two calls that arrive before the first load
// finishes share one instance. A failed load is forgotten, so the next call tries again.
let engine: ReturnType<typeof Graphviz.load> | null = null;

/** Lay out a DOT source and return SVG markup. Throws with graphviz's own message. */
export default async function renderDot(source: string): Promise<string> {
  engine ??= Graphviz.load().catch((err: unknown) => {
    engine = null;
    throw err;
  });
  return (await engine).dot(source);
}
