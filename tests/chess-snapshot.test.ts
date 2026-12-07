import { describe, expect, it } from 'vitest';
import { buildGameState, MAX_CHESS_BLOCK_CHARS, parseChessBlock } from '../src/chess/block';
import { type PositionSnapshot, serializePositionNote, serializeSnapshotBlock } from '../src/chess/snapshot';

const snapshot: PositionSnapshot = {
  fen: '8/8/8/3p4/8/2k5/8/K7 w - - 0 18', orientation: 'black',
  annotations: [{ kind: 'highlight', color: 'orange', square: 'a1' }],
  event: 'Study', white: 'A', black: 'B', moveLabel: '17... d5', comment: 'A weak pawn',
};

describe('position note serialization', () => {
  it('round-trips an independent full FEN and orange mark with context but no continuation', () => {
    const note = serializePositionNote(snapshot, 'Pawn example', '[[Source]]');
    const block = parseChessBlock(note.match(/```chess\n([\s\S]*?)\n```/)![1]);
    const state = buildGameState(block.fen ?? block.pgn, block.annotations);
    expect(state.mode).toBe('fen');
    expect(state.root.fen).toBe(snapshot.fen);
    expect(state.root.annotations).toEqual(snapshot.annotations);
    expect(block.options.orientation).toBe('black');
    expect(note).toContain('Source: [[Source]]');
    expect(note).toContain('    Move: 17... d5');
    expect(note).toContain('    Event: Study');
    expect(note).toContain('    A weak pawn');
    expect(note).toContain('## My explanation');
    expect(state.root.children).toEqual([]);
    snapshot.annotations[0].color = 'blue';
    expect(state.root.annotations[0].color).toBe('orange');
    snapshot.annotations[0].color = 'orange';
  });
  it('omits unavailable context', () => {
    const note = serializePositionNote({ ...snapshot, event: '?', white: '', black: undefined, moveLabel: undefined, comment: undefined }, 'Position', '[[Source]]');
    expect(note).not.toContain('## Game');
    expect(note).not.toContain('## Comment');
  });
  it('keeps hostile comments and headers literal, including CR line breaks', () => {
    const attack = '![[private]]\n![remote](https://example.invalid/x)\r<script>x</script>\r\n```\n# Heading';
    const note = serializePositionNote({ ...snapshot, event: attack, comment: attack }, '*Title*', '[[Source]]');
    expect(note).toContain('# \\*Title\\*');
    expect(note).toContain('    ![[private]]\n    ![remote](https://example.invalid/x)\n    <script>x</script>\n    ```\n    # Heading');
    expect(note.match(/^```chess$/gm)).toHaveLength(1);
    expect(note.match(/^```$/gm)).toHaveLength(1);
    for (const line of note.split('\n').filter(line => /private|remote|script/.test(line))) {
      expect(line.startsWith('    ')).toBe(true);
    }
  });
  it('rejects oversized marks without mutation or truncation', () => {
    const large = { ...snapshot, annotations: Array(MAX_CHESS_BLOCK_CHARS).fill(snapshot.annotations[0]) };
    expect(() => serializeSnapshotBlock(large)).toThrow('too large');
    expect(large.annotations).toHaveLength(MAX_CHESS_BLOCK_CHARS);
  });
  it('rejects injected positions and malformed mark colors', () => {
    expect(() => serializeSnapshotBlock({ ...snapshot, fen: snapshot.fen + '\n```' })).toThrow();
    expect(() => serializeSnapshotBlock({ ...snapshot, annotations: [{ kind: 'highlight', color: 'purple', square: 'a1' }] } as unknown as PositionSnapshot)).toThrow();
  });
  it('reserves the closing newline in the block size budget', () => {
    const body = serializeSnapshotBlock(snapshot).slice('```chess\n'.length, -'\n```'.length);
    const fits = { ...snapshot, fen: snapshot.fen + ' '.repeat(MAX_CHESS_BLOCK_CHARS - body.length - 1) };
    const block = serializeSnapshotBlock(fits);
    expect(() => parseChessBlock(block.slice('```chess\n'.length, -'```'.length))).not.toThrow();
    expect(() => serializeSnapshotBlock({ ...fits, fen: fits.fen + ' ' })).toThrow('too large');
  });
});

describe('README position note example', () => {
  it('matches the generated template', async () => {
    const { readFileSync } = await import('node:fs');
    const readme = readFileSync('README.md', 'utf8');
    const example = readme.match(/````markdown\n([\s\S]*?)\n````/)![1];
    const note = serializePositionNote({ ...snapshot, white: undefined, black: undefined }, 'Pawn example', '[[Source]]');
    expect(note.trimEnd()).toBe(example);
  });
});
