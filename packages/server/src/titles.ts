/**
 * The titles `GET /api/documents` lists, kept between requests.
 *
 * Finding one renders the whole document, and the list is asked for by every statusline
 * redraw of every session: with 62 documents registered that was 84 of the 100 ms a list took.
 */
export function titleReader<E extends { file: string }>(
  derive: (file: string, content: string) => string,
): (entry: E, content: string) => string {
  // Keyed by the registration, so removing a document drops its title with it.
  const kept = new WeakMap<E, { content: string; title: string }>();
  return (entry, content) => {
    const last = kept.get(entry);
    // The content rather than the round number: a store deleted by hand starts again at round 1.
    if (last?.content === content) return last.title;
    const title = derive(entry.file, content);
    kept.set(entry, { content, title });
    return title;
  };
}
