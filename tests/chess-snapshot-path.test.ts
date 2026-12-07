import { describe, expect, it } from 'vitest';
import { snapshotDestination } from '../src/chess/snapshot-path';

describe('snapshot destination', () => {
  it('accepts Unicode and spaces beside nested or vault-root sources', () => {
    expect(snapshotDestination('Слабая пешка', 'Chess/Games', [])).toBe('Chess/Games/Слабая пешка.md');
    expect(snapshotDestination('Position.md', '/', [])).toBe('Position.md');
    expect(snapshotDestination('Position.MD', '', [])).toBe('Position.md');
  });
  it.each(['', ' ', '.', '..', '.md', 'x/', '../Escape', 'x\\y', 'a:b', 'a?', 'a*', 'a<', 'a>', 'a|', 'a"', 'a\n', 'x\u0000y', 'x\u007fy', 'name.', ' name', 'name ', 'name .md', 'name..md', 'CON', 'NUL.md', 'COM1.foo', 'lpt9', '..MD'])('rejects invalid filename %j', title => {
    expect(() => snapshotDestination(title, 'Chess', [])).toThrow();
  });
  it.each(['name.md', 'NAME.MD'])('rejects a case-insensitive collision with %s', sibling => {
    expect(() => snapshotDestination('Name', 'Chess', [sibling])).toThrow('already exists');
  });
  it('checks Unicode-equivalent collision names', () => {
    expect(() => snapshotDestination('é', '', ['e\u0301.md'])).toThrow('already exists');
  });
  it.each(['../outside', '/absolute', 'folder//sub', 'folder/./sub'])('rejects malformed parent %s', parent => {
    expect(() => snapshotDestination('Position', parent, [])).toThrow();
  });
});
