import { describe, expect, it } from 'vitest';

import {
  buildGameState,
  buildNotationRows,
  MAX_CHESS_BLOCK_CHARS,
  MAX_GAME_NODES,
  parseChessBlock,
  resolveStartMoveNodeId,
} from '../src/chess/block';

describe('parseChessBlock', () => {
  const fen = 'r2qrbk1/1bp2pp1/p2p1n1p/1p6/Pn1PP3/5N1P/1P1N1PP1/RBBQR1K1 b - - 2 17';

  it('extracts options and raw pgn text from a chess block', () => {
    const source = `orientation: black
showMoves: true
showComments: false

[Event "Example"]
1. e4 e5 2. Nf3 Nc6`;

    const block = parseChessBlock(source);

    expect(block.options).toEqual({
      orientation: 'black',
      showMoves: true,
      showComments: false,
      showVariations: true,
    });
    expect(block.pgn).toContain('[Event "Example"]');
    expect(block.warnings).toEqual([]);
  });

  it('preserves unknown keys as warnings without failing', () => {
    const source = `boardSize: large
[Event "Example"]
1. e4`;

    const block = parseChessBlock(source);

    expect(block.options.orientation).toBe('white');
    expect(block.warnings).toEqual(['Unknown option: boardSize']);
  });

  it('extracts explicit fen option without treating it as pgn text', () => {
    const source = `orientation: black
fen: ${fen}`;

    const block = parseChessBlock(source);

    expect(block.options.orientation).toBe('black');
    expect(block.fen).toBe(fen);
    expect(block.pgn).toBe('');
    expect(block.warnings).toEqual([]);
  });

  it('parses white and black startMove options', () => {
    expect(parseChessBlock('startMove: 5\n1. e4').options.startMove).toEqual({
      moveNumber: 5,
      color: 'white',
    });
    expect(parseChessBlock('startMove: 5...\n1. e4').options.startMove).toEqual({
      moveNumber: 5,
      color: 'black',
    });
  });

  it.each(['0', '-1', '01', '1.0', '1e3', '5..', '5...suffix', '9007199254740992'])(
    'rejects invalid startMove value %s',
    value => {
      const block = parseChessBlock(`startMove: ${value}\n1. e4`);

      expect(block.options.startMove).toBeUndefined();
      expect(block.warnings).toEqual([
        'Invalid startMove option: expected a positive move number such as 5 or 5...',
      ]);
    },
  );

  it('rejects oversized chess block source before parsing options', () => {
    expect(() => parseChessBlock('1. e4 '.repeat(Math.ceil(MAX_CHESS_BLOCK_CHARS / 6) + 1))).toThrow(
      /too large/i,
    );
  });
});

describe('buildGameState', () => {
  const fen = 'r2qrbk1/1bp2pp1/p2p1n1p/1p6/Pn1PP3/5N1P/1P1N1PP1/RBBQR1K1 b - - 2 17';

  it('builds a static board state from raw fen input', () => {
    const state = buildGameState('r1bqkbnr/ppp2Qpp/2np4/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4');

    expect(state.mode).toBe('fen');
    expect(state.root.fen).toBe('r1bqkbnr/ppp2Qpp/2np4/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4');
    expect(state.root.children).toHaveLength(0);
    expect(state.currentNodeId).toBe('root');
  });

  it('builds a static board state from a syntactically valid position without kings', () => {
    const diagramFen = '8/pp3ppp/2p1p3/8/3P4/2P5/PP3PPP/8 w - - 0 1';

    const state = buildGameState(diagramFen);

    expect(state.mode).toBe('fen');
    expect(state.root.fen).toBe(diagramFen);
    expect(state.root.children).toHaveLength(0);
  });

  it('builds a static board state from an empty board', () => {
    const state = buildGameState('8/8/8/8/8/8/8/8 w - - 0 1');

    expect(state.mode).toBe('fen');
    expect(state.root.fen).toBe('8/8/8/8/8/8/8/8 w - - 0 1');
  });

  it('throws a helpful error for syntactically invalid raw fen input', () => {
    expect(() => buildGameState('8/8/8/8/8/8/8/7 w - - 0 1')).toThrow(/invalid fen/i);
  });

  it('builds a static board state from explicit fen option content', () => {
    const block = parseChessBlock(`fen: ${fen}`);
    const state = buildGameState(block.fen ?? block.pgn);

    expect(state.mode).toBe('fen');
    expect(state.root.fen).toBe(fen);
    expect(state.root.children).toHaveLength(0);
  });

  it('builds a static board state without kings from explicit fen option content', () => {
    const diagramFen = '8/pp3ppp/2p1p3/8/3P4/2P5/PP3PPP/8 w - - 0 1';
    const block = parseChessBlock(`fen: ${diagramFen}`);

    const state = buildGameState(block.fen ?? block.pgn);

    expect(state.mode).toBe('fen');
    expect(state.root.fen).toBe(diagramFen);
  });

  it('builds a static board state from a standalone fen header', () => {
    const state = buildGameState(`[FEN "${fen}"]`);

    expect(state.mode).toBe('fen');
    expect(state.root.fen).toBe(fen);
    expect(state.root.children).toHaveLength(0);
  });

  it('builds a static board state without kings from a standalone fen header', () => {
    const diagramFen = '8/pp3ppp/2p1p3/8/3P4/2P5/PP3PPP/8 w - - 0 1';

    const state = buildGameState(`[FEN "${diagramFen}"]`);

    expect(state.mode).toBe('fen');
    expect(state.root.fen).toBe(diagramFen);
  });

  it('throws a helpful error for an invalid standalone fen header', () => {
    expect(() => buildGameState('[FEN "8/8/8/8/8/8/8/7 w - - 0 1"]')).toThrow(/invalid fen/i);
  });

  it('rejects unsupported chess variant syntax in static fen input', () => {
    expect(() => buildGameState('8/8/8/8/8/8/8/K6k[P] w - - 0 1')).toThrow(/unsupported variant syntax/i);
    expect(() => buildGameState('8/8/8/8/8/8/8/Q~6k w - - 0 1')).toThrow(/unsupported variant syntax/i);
    expect(() => buildGameState('8/8/8/8/8/8/8/K6k w - - 3+3 0 1')).toThrow(/unsupported variant syntax/i);
  });

  it('keeps pgn with a fen header navigable as pgn', () => {
    const state = buildGameState(`[SetUp "1"]
[FEN "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2"]
2. Nf3`);

    expect(state.mode).toBe('pgn');
    expect(state.root.children[0]?.san).toBe('Nf3');
  });

  it('keeps legality checks for pgn moves that start from a fen without kings', () => {
    expect(() =>
      buildGameState(`[SetUp "1"]
[FEN "8/pp3ppp/2p1p3/8/3P4/2P5/PP3PPP/8 w - - 0 1"]
1. d5`),
    ).toThrow(/invalid pgn.*ERR_KINGS/i);
  });

  it('accepts unknown date placeholders in PGN headers', () => {
    const state = buildGameState(`[Event "Training"]
[Date "????.??.??"]
1. e4 e5`);

    expect(state.mode).toBe('pgn');
    expect(state.headers.Date).toBe('????.??.??');
    expect(state.root.children[0]?.san).toBe('e4');
  });

  it('builds navigation state with comments and a variation', () => {
    const source = `[Event "Example"]
1. e4 {King pawn opening} e5 2. Nf3 (2. Bc4 {Bishop opening}) Nc6`;

    const state = buildGameState(source);

    expect(state.root.children).toHaveLength(1);
    expect(state.root.children[0]?.san).toBe('e4');
    expect(state.root.children[0]?.comment).toBe('King pawn opening');
    expect(state.root.children[0]?.children[0]?.san).toBe('e5');
    expect(state.root.children[0]?.children[0]?.children[0]?.san).toBe('Nf3');
    expect(state.root.children[0]?.children[0]?.children[0]?.variations[0]?.san).toBe('Bc4');
    expect(state.currentNodeId).toBe('root');
  });

  it('extracts board annotations from PGN comments and removes raw tags from visible text', () => {
    const source = `[Event "Annotated"]
1. e4 {Bridge idea [%csl Ge4][%cal Ge2e4,Gd1h5]} e5`;

    const state = buildGameState(source);
    const firstMove = state.root.children[0];

    expect(firstMove?.comment).toBe('Bridge idea');
    expect(firstMove?.annotations).toHaveLength(3);
    expect(firstMove?.annotations[0]).toMatchObject({
      kind: 'highlight',
      color: 'green',
      square: 'e4',
    });
    expect(firstMove?.annotations[1]).toMatchObject({
      kind: 'arrow',
      color: 'green',
      from: 'e2',
      to: 'e4',
    });
    expect(firstMove?.annotations[2]).toMatchObject({
      kind: 'arrow',
      color: 'green',
      from: 'd1',
      to: 'h5',
    });
  });

  it('keeps visible comments separate while building move rows for mainline and variations', () => {
    const source = `[Event "Study"]
1. e4 {Center [%csl Ge4]} e5 2. Nf3 (2. Bc4 {Bishop line}) Nc6 3. Bb5 a6`;

    const state = buildGameState(source);
    const rows = buildNotationRows(state.root);

    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      moveNumber: 1,
      white: { san: 'e4', comment: 'Center' },
      black: { san: 'e5' },
    });
    expect(rows[1]).toMatchObject({
      moveNumber: 2,
      white: { san: 'Nf3' },
      black: { san: 'Nc6' },
    });
    expect(rows[1]?.variations).toHaveLength(1);
    expect(rows[1]?.variations[0]?.moves[0]).toMatchObject({
      san: 'Bc4',
      comment: 'Bishop line',
    });
    expect(rows[2]).toMatchObject({
      moveNumber: 3,
      white: { san: 'Bb5' },
      black: { san: 'a6' },
    });
  });

  it('parses move annotation glyphs into structured notation metadata', () => {
    const state = buildGameState('1. e4! e5? 2. Nf3!! Nc6?? 3. Bb5!? a6?!');
    const rows = buildNotationRows(state.root);

    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      white: {
        san: 'e4',
        label: '1. e4!',
        annotation: { glyph: '!', tone: 'good' },
      },
      black: {
        san: 'e5',
        label: '1... e5?',
        annotation: { glyph: '?', tone: 'mistake' },
      },
    });
    expect(rows[1]).toMatchObject({
      white: {
        san: 'Nf3',
        label: '2. Nf3!!',
        annotation: { glyph: '!!', tone: 'brilliant' },
      },
      black: {
        san: 'Nc6',
        label: '2... Nc6??',
        annotation: { glyph: '??', tone: 'blunder' },
      },
    });
    expect(rows[2]).toMatchObject({
      white: {
        san: 'Bb5',
        label: '3. Bb5!?',
        annotation: { glyph: '!?', tone: 'interesting' },
      },
      black: {
        san: 'a6',
        label: '3... a6?!',
        annotation: { glyph: '?!', tone: 'dubious' },
      },
    });
  });

  it('throws a helpful error for invalid pgn', () => {
    expect(() => buildGameState('1. e4 ???')).toThrow(/invalid pgn/i);
  });

  it('rejects oversized raw pgn before parsing', () => {
    expect(() => buildGameState('1. e4 '.repeat(Math.ceil(MAX_CHESS_BLOCK_CHARS / 6) + 1))).toThrow(
      /too large/i,
    );
  });

  it('rejects pgn with too many moves', () => {
    const moves: string[] = [];
    for (let moveNumber = 1; moves.length <= MAX_GAME_NODES; moveNumber++) {
      const [white, black] = moveNumber % 2 === 1 ? ['Nf3', 'Nf6'] : ['Ng1', 'Ng8'];
      moves.push(`${moveNumber}. ${white} ${black}`);
    }

    expect(() => buildGameState(moves.join(' '))).toThrow(/too many moves or variations/i);
  });
});

describe('resolveStartMoveNodeId', () => {
  it('resolves white and black moves on the main line', () => {
    const state = buildGameState('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6');

    expect(resolveStartMoveNodeId(state, { moveNumber: 2, color: 'white' })).toBe('0.0.0');
    expect(resolveStartMoveNodeId(state, { moveNumber: 2, color: 'black' })).toBe('0.0.0.0');
  });

  it('does not select a matching move from a variation', () => {
    const state = buildGameState('1. e4 e5 (1... c5 2. Nf3) 2. Bc4');

    expect(resolveStartMoveNodeId(state, { moveNumber: 2, color: 'white' })).toBe('0.0.0');
  });

  it('returns undefined for missing moves and static FEN states', () => {
    const pgnState = buildGameState('1. e4 e5');
    const fenState = buildGameState('8/8/8/8/8/8/8/8 w - - 0 1');

    expect(resolveStartMoveNodeId(pgnState, { moveNumber: 9, color: 'white' })).toBeUndefined();
    expect(resolveStartMoveNodeId(fenState, { moveNumber: 1, color: 'white' })).toBeUndefined();
  });

  it('uses the FEN fullmove number and side to move', () => {
    const state = buildGameState(`[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 20"]
[SetUp "1"]

20... e5 21. e4`);

    expect(resolveStartMoveNodeId(state, { moveNumber: 20, color: 'black' })).toBe('0');
    expect(resolveStartMoveNodeId(state, { moveNumber: 21, color: 'white' })).toBe('0.0');
    expect(resolveStartMoveNodeId(state, { moveNumber: 20, color: 'white' })).toBeUndefined();
  });
});

describe('static snapshot annotations', () => {
  const fen = '8/8/8/3p4/8/8/8/8 b - - 0 17';
  const marks = ['green', 'red', 'yellow', 'blue', 'orange'].map(color => ({
    kind: 'arrow', color, from: 'a1', to: 'h8',
  }));
  it.each([fen, `fen: ${fen}`, `[FEN "${fen}"]`])('hydrates marks for %s', body => {
    const parsed = parseChessBlock(`annotations: ${JSON.stringify(marks)}\n${body}`);
    const state = buildGameState(parsed.fen ?? parsed.pgn, parsed.annotations);
    expect(state.mode).toBe('fen');
    expect(state.root.fen).toBe(fen);
    expect(state.root.annotations).toEqual(marks);
    expect(state.root.annotations).not.toBe(parsed.annotations);
  });
  it.each(['null', '{}', '[null]', '[[]]', '[{"kind":"arrow","color":"purple","from":"a1","to":"b2"}]',
    '[{"kind":"highlight","color":"orange","square":"i9"}]',
    '[{"kind":"highlight","color":"orange","square":"a1","html":"x"}]',
    '[{"kind":"svg","color":"red","square":"a1"}]', '', '['])('rejects invalid marks %s', value => {
    expect(() => parseChessBlock(`annotations: ${value}\nfen: ${fen}`)).toThrow('Invalid annotations');
  });
  it('accepts empty marks but rejects PGN-mode use and duplicate options', () => {
    expect(buildGameState(fen, []).root.annotations).toEqual([]);
    expect(() => buildGameState('1. e4', [])).toThrow('only static FEN');
    expect(() => parseChessBlock(`annotations: []\nannotations: []\n${fen}`)).toThrow('duplicate');
  });
  it('checks size before parsing JSON', () => {
    expect(() => parseChessBlock(`annotations: ${' '.repeat(MAX_CHESS_BLOCK_CHARS)}[`)).toThrow(/large|limit/i);
  });
});

describe('README annotated FEN example', () => {
  it('keeps the documented block executable', async () => {
    const { readFileSync } = await import('node:fs');
    const readme = readFileSync('README.md', 'utf8');
    const example = readme.match(/```chess\n(orientation: black\nannotations:[\s\S]*?)\n```/)!;
    const parsed = parseChessBlock(example[1]);
    const state = buildGameState(parsed.fen ?? parsed.pgn, parsed.annotations);
    expect(state.mode).toBe('fen');
    expect(state.root.annotations).toHaveLength(2);
    expect(state.root.annotations[1].color).toBe('orange');
  });
});
