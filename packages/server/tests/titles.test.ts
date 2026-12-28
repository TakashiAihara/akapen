import { describe, expect, test } from 'vitest';
import { titleReader } from '../src/titles.ts';

/** A reader whose derivation says which file and content it was given, and counts its calls. */
function counted() {
  const calls: string[] = [];
  const read = titleReader((file, content) => {
    calls.push(content);
    return `${file}: ${content}`;
  });
  return { read, calls };
}

describe('titleReader', () => {
  test('content already seen for a registration is not read again', () => {
    const { read, calls } = counted();
    const a = { file: '/a.md' };
    expect(read(a, '# One')).toBe('/a.md: # One');
    expect(read(a, '# One')).toBe('/a.md: # One');
    expect(calls).toEqual(['# One']);
  });

  test('new content gives its own title, and so does going back', () => {
    const { read, calls } = counted();
    const a = { file: '/a.md' };
    expect([read(a, '# One'), read(a, '# Two'), read(a, '# Two'), read(a, '# One')]).toEqual([
      '/a.md: # One',
      '/a.md: # Two',
      '/a.md: # Two',
      '/a.md: # One',
    ]);
    expect(calls).toEqual(['# One', '# Two', '# One']);
  });

  test('registrations read in turn, as a list does, keep a title each', () => {
    const { read, calls } = counted();
    const a = { file: '/a.md' };
    const b = { file: '/b.md' };
    expect([read(a, '# One'), read(b, '# One'), read(a, '# One'), read(b, '# One')]).toEqual([
      '/a.md: # One',
      '/b.md: # One',
      '/a.md: # One',
      '/b.md: # One',
    ]);
    expect(calls).toHaveLength(2);
  });

  test('a derivation that fails is tried again', () => {
    let fail = true;
    const read = titleReader(() => {
      if (fail) throw new Error('unreadable');
      return 'read';
    });
    const a = { file: '/a.md' };
    expect(() => read(a, '# One')).toThrow('unreadable');
    fail = false;
    expect(read(a, '# One')).toBe('read');
  });
});
