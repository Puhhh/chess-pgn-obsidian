import { makeFen, parseFen } from 'chessops/fen';
import type { Position } from 'chessops/chess';
import {
  type ChildNode,
  type CommentShapeColor,
  type PgnNodeData,
  parsePgn,
  parseComment,
  startingPosition,
} from 'chessops/pgn';
import { parseSan } from 'chessops/san';
import { makeSquare } from 'chessops/util';

export type Orientation = 'white' | 'black';

export interface StartMove {
  moveNumber: number;
  color: 'white' | 'black';
}

export interface ChessBlockOptions {
  orientation: Orientation;
  showMoves: boolean;
  showComments: boolean;
  showVariations: boolean;
  startMove?: StartMove;
}

export interface ParsedChessBlock {
  options: ChessBlockOptions;
  pgn: string;
  fen?: string;
  annotations?: BoardAnnotation[];
  warnings: string[];
}

export interface BoardPiece {
  square: string;
  color: 'white' | 'black';
  role: 'pawn' | 'knight' | 'bishop' | 'rook' | 'queen' | 'king';
}

export type AnnotationColor = CommentShapeColor | 'orange';

export type BoardAnnotation =
  | {
      kind: 'highlight';
      color: AnnotationColor;
      square: string;
    }
  | {
      kind: 'arrow';
      color: AnnotationColor;
      from: string;
      to: string;
    };

export type MoveAnnotationTone = 'good' | 'mistake' | 'brilliant' | 'blunder' | 'interesting' | 'dubious';

export interface MoveAnnotation {
  glyph: '!' | '?' | '!!' | '??' | '!?' | '?!';
  tone: MoveAnnotationTone;
}

export interface GameNode {
  id: string;
  san: string | null;
  ply: number;
  moveNumber: number | null;
  color: 'white' | 'black' | null;
  fen: string;
  annotation: MoveAnnotation | null;
  comment: string | null;
  annotations: BoardAnnotation[];
  children: GameNode[];
  variations: GameNode[];
}

export interface GameState {
  mode: 'pgn' | 'fen';
  headers: Record<string, string>;
  root: GameNode;
  currentNodeId: string;
  nodeIndex: Map<string, GameNode>;
}

export interface NotationMove {
  id: string;
  san: string;
  label: string;
  moveNumber: number;
  color: 'white' | 'black';
  annotation: MoveAnnotation | null;
  comment: string | null;
}

export interface NotationVariation {
  anchorNodeId: string;
  moves: NotationMove[];
}

export interface NotationRow {
  moveNumber: number;
  white: NotationMove | null;
  black: NotationMove | null;
  variations: NotationVariation[];
}

const DEFAULT_OPTIONS: ChessBlockOptions = {
  orientation: 'white',
  showMoves: true,
  showComments: true,
  showVariations: true,
};

export const MAX_CHESS_BLOCK_CHARS = 100_000;
export const MAX_GAME_NODES = 2_000;

const BOOLEAN_OPTIONS = new Set(['showMoves', 'showComments', 'showVariations']);

export function parseChessBlock(source: string): ParsedChessBlock {
  assertSafeChessSourceSize(source);

  const lines = source.replace(/\r/g, '').split('\n');
  const options: ChessBlockOptions = { ...DEFAULT_OPTIONS };
  const warnings: string[] = [];
  const pgnLines: string[] = [];
  let fen: string | undefined;
  let annotations: BoardAnnotation[] | undefined;
  let readingOptions = true;

  for (const line of lines) {
    const trimmed = line.trim();

    if (!trimmed && readingOptions) {
      continue;
    }

    if (readingOptions) {
      const optionMatch = trimmed.match(/^([A-Za-z][A-Za-z0-9]*):\s*(.*)$/);
      if (optionMatch && !trimmed.startsWith('[')) {
        const [, rawKey, rawValue] = optionMatch;
        const key = rawKey as keyof ChessBlockOptions;
        const value = rawValue.trim();

        if (rawKey === 'annotations') {
          if (annotations !== undefined) {
            throw new Error('Invalid annotations: duplicate option');
          }
          try {
            annotations = validateBoardAnnotations(JSON.parse(value));
          } catch {
            throw new Error('Invalid annotations: expected an array of supported board marks');
          }
          continue;
        }

        if (key === 'orientation') {
          if (value === 'white' || value === 'black') {
            options.orientation = value;
          } else {
            warnings.push(`Invalid orientation: ${value}`);
          }
          continue;
        }

        if (rawKey === 'fen') {
          fen = value;
          continue;
        }

        if (rawKey === 'startMove') {
          const startMove = parseStartMove(value);
          if (startMove) {
            options.startMove = startMove;
          } else {
            warnings.push('Invalid startMove option: expected a positive move number such as 5 or 5...');
          }
          continue;
        }

        if (BOOLEAN_OPTIONS.has(rawKey)) {
          if (value === 'true' || value === 'false') {
            options[rawKey as 'showMoves' | 'showComments' | 'showVariations'] = value === 'true';
          } else {
            warnings.push(`Invalid boolean option: ${rawKey}`);
          }
          continue;
        }

        warnings.push(`Unknown option: ${rawKey}`);
        continue;
      }
    }

    readingOptions = false;
    pgnLines.push(line);
  }

  return {
    options,
    pgn: pgnLines.join('\n').trim(),
    fen,
    ...(annotations === undefined ? {} : { annotations }),
    warnings,
  };
}

function parseStartMove(value: string): StartMove | undefined {
  const match = value.match(/^([1-9]\d*)(\.\.\.)?$/);
  if (!match) {
    return undefined;
  }

  const moveNumber = Number(match[1]);
  if (!Number.isSafeInteger(moveNumber)) {
    return undefined;
  }

  return {
    moveNumber,
    color: match[2] ? 'black' : 'white',
  };
}

export function buildGameState(pgn: string, annotations?: BoardAnnotation[]): GameState {
  const state = buildBaseGameState(pgn);
  if (annotations !== undefined) {
    if (state.mode !== 'fen') {
      throw new Error('Invalid annotations: only static FEN blocks support this option');
    }
    state.root.annotations = validateBoardAnnotations(annotations);
  }
  return state;
}

export function validateBoardAnnotations(value: unknown): BoardAnnotation[] {
  if (!Array.isArray(value)) {
    throw new Error('Invalid annotations: expected an array');
  }
  return value.map((record: unknown) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      throw new Error('Invalid annotation record');
    }
    const mark = record as Record<string, unknown>;
    const colors: readonly unknown[] = ['green', 'red', 'yellow', 'blue', 'orange'];
    const square = (input: unknown): input is string => typeof input === 'string' && /^[a-h][1-8]$/.test(input);
    if (!colors.includes(mark.color)) {
      throw new Error('Invalid annotation color');
    }
    if (mark.kind === 'highlight' && square(mark.square)
      && Object.keys(mark).length === 3) {
      return { kind: 'highlight', color: mark.color as AnnotationColor, square: mark.square };
    }
    if (mark.kind === 'arrow' && square(mark.from) && square(mark.to)
      && Object.keys(mark).length === 4) {
      return { kind: 'arrow', color: mark.color as AnnotationColor, from: mark.from, to: mark.to };
    }
    throw new Error('Invalid annotation fields');
  });
}

function buildBaseGameState(pgn: string): GameState {
  assertSafeChessSourceSize(pgn);

  const trimmed = pgn.trim();
  if (!trimmed) {
    throw new Error('Invalid PGN: empty input');
  }

  if (isRawFenInput(trimmed)) {
    return buildFenState(trimmed);
  }

  const parsedGames = parsePgn(trimmed);
  const game = parsedGames[0];
  if (!game) {
    throw new Error('Invalid PGN: no game found');
  }

  const headerFen = game.headers.get('FEN');
  if (headerFen && !game.moves.children.length) {
    return buildFenState(headerFen);
  }

  const position = startingPosition(game.headers).unwrap(
    pos => pos,
    error => {
      throw new Error(`Invalid PGN: ${error.message}`);
    },
  );

  const root: GameNode = {
    id: 'root',
    san: null,
    ply: 0,
    moveNumber: null,
    color: null,
    fen: makeFen(position.toSetup()),
    annotation: null,
    ...parseNodeComments(game.comments),
    children: [],
    variations: [],
  };

  const nodeIndex = new Map<string, GameNode>([['root', root]]);
  const nodeBudget = { count: 0 };
  root.children = buildMainlineBranch({
    pgnNode: game.moves,
    position,
    nodeIndex,
    nodeBudget,
    path: [],
    ply: 0,
  });

  if (!root.children.length) {
    throw new Error('Invalid PGN: no playable moves found');
  }

  // chessops skips syntactically invalid tokens, so add a small guard for
  // obviously broken notation that produced a truncated game tree.
  if (hasUnsupportedUnknownMoveToken(trimmed)) {
    throw new Error('Invalid PGN: unsupported token near ???');
  }

  return {
    mode: 'pgn',
    headers: Object.fromEntries(game.headers.entries()),
    root,
    currentNodeId: 'root',
    nodeIndex,
  };
}

export function resolveStartMoveNodeId(state: GameState, startMove: StartMove): string | undefined {
  if (state.mode !== 'pgn') {
    return undefined;
  }

  let current = state.root.children[0];
  while (current) {
    if (current.moveNumber === startMove.moveNumber && current.color === startMove.color) {
      return current.id;
    }
    current = current.children[0];
  }

  return undefined;
}

function buildFenState(fen: string): GameState {
  const setup = parseFen(fen).unwrap(
    value => value,
    error => {
      throw new Error(`Invalid FEN: ${error.message}`);
    },
  );

  if (setup.pockets || setup.remainingChecks || setup.board.promoted.nonEmpty()) {
    throw new Error('Invalid FEN: unsupported variant syntax');
  }

  const root: GameNode = {
    id: 'root',
    san: null,
    ply: 0,
    moveNumber: null,
    color: null,
    fen: makeFen(setup),
    annotation: null,
    comment: null,
    annotations: [],
    children: [],
    variations: [],
  };

  return {
    mode: 'fen',
    headers: {},
    root,
    currentNodeId: 'root',
    nodeIndex: new Map<string, GameNode>([['root', root]]),
  };
}

function isRawFenInput(source: string): boolean {
  if (source.startsWith('[') || /\d+\s*\./.test(source)) {
    return false;
  }

  return source.includes('/') && source.trim().split(/\s+/).length >= 4;
}

function hasUnsupportedUnknownMoveToken(source: string): boolean {
  const movetext = source
    .replace(/^\s*\[[^\]\r\n]*\]\s*$/gm, '')
    .replace(/\{[^}]*\}/g, '')
    .replace(/;[^\r\n]*/g, '');

  return /(^|[\s()])\?\?\?(?=$|[\s()])/.test(movetext);
}

export function boardPiecesFromFen(fen: string): BoardPiece[] {
  const boardPart = fen.split(' ')[0];
  if (!boardPart) {
    return [];
  }

  const pieces: BoardPiece[] = [];
  const ranks = boardPart.split('/');
  let rank = 8;

  for (const rankPart of ranks) {
    let file = 0;
    for (const symbol of rankPart) {
      const empty = Number(symbol);
      if (!Number.isNaN(empty)) {
        file += empty;
        continue;
      }

      const color = symbol === symbol.toUpperCase() ? 'white' : 'black';
      const normalized = symbol.toLowerCase();
      const role = toRole(normalized);
      if (!role) {
        file += 1;
        continue;
      }

      pieces.push({
        square: `${String.fromCharCode(97 + file)}${rank}`,
        color,
        role,
      });
      file += 1;
    }
    rank -= 1;
  }

  return pieces;
}

interface BuildBranchContext {
  pgnNode: { children: ChildNode<PgnNodeData>[] };
  position: Position;
  nodeIndex: Map<string, GameNode>;
  nodeBudget: { count: number };
  path: number[];
  ply: number;
}

function buildMainlineBranch(context: BuildBranchContext): GameNode[] {
  const [mainline, ...siblings] = context.pgnNode.children;
  if (!mainline) {
    return [];
  }

  const node = buildNode(
    mainline,
    context.position,
    context.nodeIndex,
    context.nodeBudget,
    [...context.path, 0],
    context.ply,
  );
  node.variations = siblings.map((variation, index) =>
    buildNode(
      variation,
      context.position.clone(),
      context.nodeIndex,
      context.nodeBudget,
      [...context.path, index + 1],
      context.ply,
    ),
  );

  return [node];
}

function buildNode(
  pgnNode: ChildNode<PgnNodeData>,
  position: BuildBranchContext['position'],
  nodeIndex: Map<string, GameNode>,
  nodeBudget: BuildBranchContext['nodeBudget'],
  path: number[],
  ply: number,
): GameNode {
  nodeBudget.count += 1;
  if (nodeBudget.count > MAX_GAME_NODES) {
    throw new Error('Invalid PGN: too many moves or variations');
  }

  const move = parseSan(position, pgnNode.data.san);
  if (!move) {
    throw new Error(`Invalid PGN: illegal or unrecognized move "${pgnNode.data.san}"`);
  }

  const nextPosition = position.clone();
  nextPosition.play(move);

  const node: GameNode = {
    id: path.join('.'),
    san: pgnNode.data.san,
    ply: ply + 1,
    moveNumber: position.fullmoves,
    color: position.turn,
    fen: makeFen(nextPosition.toSetup()),
    annotation: parseMoveAnnotation(pgnNode.data.nags),
    ...parseNodeComments([...(pgnNode.data.startingComments ?? []), ...(pgnNode.data.comments ?? [])]),
    children: [],
    variations: [],
  };

  nodeIndex.set(node.id, node);

  node.children = buildMainlineBranch({
    pgnNode,
    position: nextPosition,
    nodeIndex,
    nodeBudget,
    path,
    ply: ply + 1,
  });

  return node;
}

function assertSafeChessSourceSize(source: string): void {
  if (source.length > MAX_CHESS_BLOCK_CHARS) {
    throw new Error('Chess block is too large to render safely');
  }
}

function parseNodeComments(comments: string[] | undefined): Pick<GameNode, 'comment' | 'annotations'> {
  if (!comments || comments.length === 0) {
    return {
      comment: null,
      annotations: [],
    };
  }

  const textParts: string[] = [];
  const annotations: BoardAnnotation[] = [];

  for (const rawComment of comments) {
    const parsed = parseComment(rawComment);
    if (parsed.text.trim()) {
      textParts.push(parsed.text.trim());
    }

    for (const shape of parsed.shapes) {
      if (shape.from === shape.to) {
        annotations.push({
          kind: 'highlight',
          color: shape.color,
          square: makeSquare(shape.from),
        });
      } else {
        annotations.push({
          kind: 'arrow',
          color: shape.color,
          from: makeSquare(shape.from),
          to: makeSquare(shape.to),
        });
      }
    }
  }

  return {
    comment: textParts.length ? textParts.join('\n\n') : null,
    annotations,
  };
}

function toRole(symbol: string): BoardPiece['role'] | null {
  switch (symbol) {
    case 'p':
      return 'pawn';
    case 'n':
      return 'knight';
    case 'b':
      return 'bishop';
    case 'r':
      return 'rook';
    case 'q':
      return 'queen';
    case 'k':
      return 'king';
    default:
      return null;
  }
}

export function moveLabel(node: GameNode): string {
  if (!node.san || !node.moveNumber || !node.color) {
    return '';
  }

  const sanWithGlyph = `${node.san}${node.annotation?.glyph ?? ''}`;
  return node.color === 'white' ? `${node.moveNumber}. ${sanWithGlyph}` : `${node.moveNumber}... ${sanWithGlyph}`;
}

export function lastMoveSquares(currentFen: string, previousFen: string | null): { from: string; to: string } | null {
  if (!previousFen) {
    return null;
  }

  const current = boardPiecesFromFen(currentFen);
  const previous = boardPiecesFromFen(previousFen);
  const previousMap = new Map(previous.map(piece => [piece.square, `${piece.color}-${piece.role}`]));
  const currentMap = new Map(current.map(piece => [piece.square, `${piece.color}-${piece.role}`]));

  const removed = previous.filter(piece => !currentMap.has(piece.square) || currentMap.get(piece.square) !== `${piece.color}-${piece.role}`);
  const added = current.filter(piece => !previousMap.has(piece.square) || previousMap.get(piece.square) !== `${piece.color}-${piece.role}`);

  if (!removed.length || !added.length) {
    return null;
  }

  const from = removed.find(piece => added.some(candidate => candidate.color === piece.color && candidate.role === piece.role));
  const to = added.find(piece => from && piece.color === from.color && piece.role === from.role);

  if (!from || !to) {
    return null;
  }

  return { from: from.square, to: to.square };
}

export function mainlineNodes(root: GameNode): GameNode[] {
  const nodes: GameNode[] = [];
  let cursor = root.children[0];
  while (cursor) {
    nodes.push(cursor);
    cursor = cursor.children[0];
  }
  return nodes;
}

export function buildNotationRows(root: GameNode): NotationRow[] {
  const mainline = mainlineNodes(root);
  const rows: NotationRow[] = [];

  for (let index = 0; index < mainline.length; ) {
    const current = mainline[index];
    if (!current) {
      break;
    }

    if (current.color === 'white') {
      const next = mainline[index + 1];
      const black = next?.color === 'black' ? next : null;
      rows.push({
        moveNumber: current.moveNumber ?? Math.floor(current.ply / 2) + 1,
        white: toNotationMove(current),
        black: black ? toNotationMove(black) : null,
        variations: [...collectVariationLines(current), ...(black ? collectVariationLines(black) : [])],
      });
      index += black ? 2 : 1;
      continue;
    }

    rows.push({
      moveNumber: current.moveNumber ?? Math.floor(current.ply / 2) + 1,
      white: null,
      black: toNotationMove(current),
      variations: collectVariationLines(current),
    });
    index += 1;
  }

  return rows;
}

export function nodePath(root: GameNode, targetId: string): string[] {
  const path: string[] = [];
  if (collectNodePath(root, targetId, path)) {
    return path;
  }
  return [];
}

function collectNodePath(node: GameNode, targetId: string, path: string[]): boolean {
  path.push(node.id);
  if (node.id === targetId) {
    return true;
  }

  for (const child of [...node.children, ...node.variations]) {
    if (collectNodePath(child, targetId, path)) {
      return true;
    }
  }

  path.pop();
  return false;
}

function toNotationMove(node: GameNode): NotationMove {
  return {
    id: node.id,
    san: node.san ?? '',
    label: moveLabel(node),
    moveNumber: node.moveNumber ?? Math.floor(node.ply / 2) + 1,
    color: node.color ?? 'white',
    annotation: node.annotation,
    comment: node.comment,
  };
}

function collectVariationLines(node: GameNode): NotationVariation[] {
  return node.variations.map(variation => ({
    anchorNodeId: node.id,
    moves: flattenVariationMainline(variation),
  }));
}

function flattenVariationMainline(root: GameNode): NotationMove[] {
  const moves: NotationMove[] = [];
  let cursor: GameNode | undefined = root;

  while (cursor) {
    moves.push(toNotationMove(cursor));
    cursor = cursor.children[0];
  }

  return moves;
}

export function squareNameFromIndex(square: number): string {
  return makeSquare(square);
}

function parseMoveAnnotation(nags: number[] | undefined): MoveAnnotation | null {
  if (!nags?.length) {
    return null;
  }

  for (const nag of nags) {
    switch (nag) {
      case 1:
        return { glyph: '!', tone: 'good' };
      case 2:
        return { glyph: '?', tone: 'mistake' };
      case 3:
        return { glyph: '!!', tone: 'brilliant' };
      case 4:
        return { glyph: '??', tone: 'blunder' };
      case 5:
        return { glyph: '!?', tone: 'interesting' };
      case 6:
        return { glyph: '?!', tone: 'dubious' };
      default:
        continue;
    }
  }

  return null;
}
