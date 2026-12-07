// @vitest-environment jsdom

import { readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it, vi } from 'vitest';

import { buildGameState, parseChessBlock, resolveStartMoveNodeId } from '../src/chess/block';
import {
  ChessViewer,
  computeBoardGeometry,
  quantizeBoardSide,
} from '../src/chess/viewer';

function installObsidianDomHelpers(elementPrototype: HTMLElement = HTMLElement.prototype): void {
  const proto = elementPrototype as HTMLElement & {
    createDiv?: (options?: ElementOptions) => HTMLDivElement;
    createSpan?: (options?: ElementOptions) => HTMLSpanElement;
    createEl?: <K extends keyof HTMLElementTagNameMap>(
      tag: K,
      options?: ElementOptions,
    ) => HTMLElementTagNameMap[K];
    empty?: () => void;
    hasClass?: (cls: string) => boolean;
    toggleClass?: (cls: string, value: boolean) => void;
    addClass?: (cls: string) => void;
  };

  if (!proto.createEl) {
    proto.createEl = function createEl<K extends keyof HTMLElementTagNameMap>(tag: K, options?: ElementOptions) {
      const el = this.ownerDocument.createElement(tag);
      if (options?.cls) {
        el.className = options.cls;
      }
      if (options?.text) {
        el.textContent = options.text;
      }
      this.appendChild(el);
      return el;
    };
  }

  if (!proto.createDiv) {
    proto.createDiv = function createDiv(options) {
      return this.createEl!('div', options);
    };
  }

  if (!proto.createSpan) {
    proto.createSpan = function createSpan(options) {
      return this.createEl!('span', options);
    };
  }

  if (!proto.empty) {
    proto.empty = function empty() {
      this.replaceChildren();
    };
  }

  if (!proto.hasClass) {
    proto.hasClass = function hasClass(cls) {
      return this.classList.contains(cls);
    };
  }

  if (!proto.toggleClass) {
    proto.toggleClass = function toggleClass(cls, value) {
      this.classList.toggle(String(cls), value);
    };
  }

  if (!proto.addClass) {
    proto.addClass = function addClass(cls) {
      this.classList.add(cls);
    };
  }
}

interface ElementOptions {
  cls?: string;
  text?: string;
}

class ResizeObserverMock {
  static instances: ResizeObserverMock[] = [];

  constructor(private readonly callback: ResizeObserverCallback) {
    ResizeObserverMock.instances.push(this);
  }

  observe(target: Element): void {
    const width = Number((target as HTMLElement).dataset.testWidth ?? 0);
    this.callback(
      [
        {
          target,
          contentRect: {
            width,
            height: width,
          } as DOMRectReadOnly,
        } as ResizeObserverEntry,
      ],
      this as unknown as ResizeObserver,
    );
  }

  disconnect(): void {}
  unobserve(): void {}
}

function installResizeObserver(): void {
  Object.defineProperty(globalThis, 'ResizeObserver', {
    configurable: true,
    writable: true,
    value: ResizeObserverMock,
  });
}

interface RectSpec {
  top: number;
  bottom: number;
  left?: number;
  right?: number;
}

const TEST_BOARD_LEFT = 10;
const TEST_BOARD_TOP = 20;
const TEST_BOARD_SQUARE_SIZE = 52;
const TEST_BOARD_SIDE = TEST_BOARD_SQUARE_SIZE * 8;

function installNotationRectHarness(
  activeRect: RectSpec,
  panelRect: RectSpec = { top: 100, bottom: 220, left: 0, right: 320 },
): () => void {
  const original = HTMLElement.prototype.getBoundingClientRect;

  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
    if (this.classList.contains('chess-pgn-viewer__notation-panel')) {
      return rectFromSpec(panelRect);
    }

    if (this.classList.contains('chess-pgn-viewer__move') && this.classList.contains('is-active')) {
      return rectFromSpec(activeRect);
    }

    return original.call(this);
  };

  return () => {
    HTMLElement.prototype.getBoundingClientRect = original;
  };
}

function installBoardRectHarness(): () => void {
  const original = HTMLElement.prototype.getBoundingClientRect;

  HTMLElement.prototype.getBoundingClientRect = function getBoundingClientRect(): DOMRect {
    if (this.classList.contains('chess-pgn-viewer__board')) {
      return rectFromSpec({
        top: TEST_BOARD_TOP,
        bottom: TEST_BOARD_TOP + TEST_BOARD_SIDE,
        left: TEST_BOARD_LEFT,
        right: TEST_BOARD_LEFT + TEST_BOARD_SIDE,
      });
    }

    return original.call(this);
  };

  return () => {
    HTMLElement.prototype.getBoundingClientRect = original;
  };
}

function rectFromSpec({ top, bottom, left = 0, right = 0 }: RectSpec): DOMRect {
  return {
    top,
    bottom,
    left,
    right,
    width: right - left,
    height: bottom - top,
    x: left,
    y: top,
    toJSON: () => ({}),
  } as DOMRect;
}

describe('ChessViewer', () => {
  it('does not truncate notation text in the stylesheet', () => {
    const styles = readFileSync(path.join(process.cwd(), 'styles.css'), 'utf8');

    expect(styles).not.toContain('text-overflow: ellipsis');
    expect(styles).not.toContain('white-space: nowrap');
    expect(styles).toContain('.chess-pgn-viewer__move-text');
    expect(styles).toContain('overflow-wrap: anywhere');
    expect(styles).toContain('appearance: none');
    expect(styles).toContain('.chess-pgn-viewer__move-cell .chess-pgn-viewer__move');
    expect(styles).toContain('inline-size: 100%');
    expect(styles).toContain('.chess-pgn-viewer__variation-line .chess-pgn-viewer__move');
  });

  it('styles notation moves like the lichess column move list', () => {
    const styles = readFileSync(path.join(process.cwd(), 'styles.css'), 'utf8');

    expect(styles).toContain('grid-template-columns: 13% 43.5% 43.5%');
    expect(styles).toContain('line-height: 1.75em');
    expect(styles).toContain('.chess-pgn-viewer__move-number');
    expect(styles).toContain('border-inline-end: 1px solid color-mix');
    expect(styles).toContain('background: color-mix(in srgb, var(--chess-shell-strong) 72%, transparent)');
    expect(styles).toContain('.chess-pgn-viewer__move:hover');
    expect(styles).toContain('background: color-mix(in srgb, var(--background-modifier-hover) 72%, transparent)');
    expect(styles).toContain('color: var(--text-on-accent)');
    expect(styles).toContain('.chess-pgn-viewer__move.is-active');
    expect(styles).toContain('background: color-mix(in srgb, var(--interactive-accent) 85%, transparent)');
    expect(styles).toContain('font-weight: 700');
    expect(styles).toContain('flex: 0 0 100%');
  });

  it('shrinks static fen blocks to the board instead of leaving an empty notation area', () => {
    const styles = readFileSync(path.join(process.cwd(), 'styles.css'), 'utf8');

    expect(styles).toMatch(/\.chess-pgn-viewer\.is-mode-fen\s*\{[^}]*inline-size:\s*fit-content;/);
    expect(styles).toMatch(/\.chess-pgn-viewer\.is-mode-fen\s*\{[^}]*max-inline-size:\s*100%;/);
  });

  it('quantizes the board side to an exact 8-cell grid and reports equal square metrics', () => {
    expect(quantizeBoardSide(423)).toBe(416);
    expect(quantizeBoardSide(64)).toBe(64);
    expect(quantizeBoardSide(7)).toBe(0);

    const geometry = computeBoardGeometry(whiteOrientationSquareNames(), 416);

    expect(geometry.side).toBe(416);
    expect(geometry.squareSize).toBe(52);
    expect(geometry.squares.e4).toEqual({
      left: 208,
      top: 208,
      size: 52,
      centerX: 234,
      centerY: 234,
    });
    expect(geometry.squares.h1?.size).toBe(52);
  });

  it('keeps the board shell stable when navigating between moves', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState(`[Event "Example"]
[White "White"]
[Black "Black"]
1. e4 {King pawn opening} e5 2. Nf3 (2. Bc4 {Bishop opening}) Nc6 3. Bb5 a6`);

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const board = container.querySelector('.chess-pgn-viewer__board');
    const content = container.querySelector('.chess-pgn-viewer__content');
    const moveButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__notation-row .chess-pgn-viewer__move'),
    );

    expect(board).not.toBeNull();
    expect(content).not.toBeNull();

    moveButtons[1]?.click();
    moveButtons[2]?.click();

    expect(container.querySelector('.chess-pgn-viewer__board')).toBe(board);
    expect(container.querySelector('.chess-pgn-viewer__content')).toBe(content);
  });

  it('renders the configured mainline move as the initial active board position', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5 2. Nf3 Nc6');
    const initialNodeId = resolveStartMoveNodeId(gameState, { moveNumber: 2, color: 'black' });
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(
      container,
      gameState,
      {
        orientation: 'white',
        showMoves: true,
        showComments: true,
        showVariations: true,
      },
      { initialNodeId },
    );

    expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('2... Nc6');
    expect(
      container.querySelector('.chess-pgn-viewer__square[data-square="c6"] .chess-pgn-viewer__piece.is-black'),
    ).not.toBeNull();
    expect(
      container.querySelector('.chess-pgn-viewer__square[data-square="b8"] .chess-pgn-viewer__piece.is-black'),
    ).toBeNull();
  });

  it('renders board annotations visually and does not leak raw PGN tags into comments', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState(`[Event "Annotated"]
1. e4 {Bridge idea [%csl Ge4][%cal Ge2e4,Gd1h5]} e5`);

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const firstMove = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move');
    firstMove?.click();

    const comment = container.querySelector('.chess-pgn-viewer__notation-comment');
    const highlights = container.querySelectorAll('.chess-pgn-viewer__annotation--highlight');
    const arrows = container.querySelectorAll('.chess-pgn-viewer__annotation--arrow');

    expect(comment?.textContent).toContain('Bridge idea');
    expect(comment?.textContent).not.toContain('[%csl');
    expect(comment?.textContent).not.toContain('[%cal');
    expect(highlights).toHaveLength(1);
    expect(arrows).toHaveLength(2);
  });

  it('renders Chessground cburnett piece artwork for both colors', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const whitePiece = container.querySelector<SVGSVGElement>('.chess-pgn-viewer__piece.is-white svg');
    const blackPiece = container.querySelector<SVGSVGElement>('.chess-pgn-viewer__piece.is-black svg');

    expect(whitePiece?.getAttribute('viewBox')).toBe('0 0 45 45');
    expect(blackPiece?.getAttribute('viewBox')).toBe('0 0 45 45');
    expect(whitePiece?.outerHTML).toContain('fill="#fff"');
    expect(blackPiece?.outerHTML).toContain('stroke="#ececec"');
    expect(whitePiece?.outerHTML).not.toBe(blackPiece?.outerHTML);
  });

  it('renders raw fen positions as board-only blocks without notation or controls', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    expect(container.querySelectorAll('.chess-pgn-viewer__piece.is-white svg')).toHaveLength(16);
    expect(container.querySelectorAll('.chess-pgn-viewer__piece.is-black svg')).toHaveLength(16);
    expect(container.querySelector('.chess-pgn-viewer__controls')).toBeNull();
    expect(container.querySelector('.chess-pgn-viewer__notation-panel')).toBeNull();
  });

  it('renders a static pawn-structure fen without kings', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('8/pp3ppp/2p1p3/8/3P4/2P5/PP3PPP/8 w - - 0 1');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    expect(container.querySelectorAll('.chess-pgn-viewer__square')).toHaveLength(64);
    expect(container.querySelectorAll('.chess-pgn-viewer__piece.is-white svg')).toHaveLength(7);
    expect(container.querySelectorAll('.chess-pgn-viewer__piece.is-black svg')).toHaveLength(7);
    expect(container.querySelector('.chess-pgn-viewer__controls')).toBeNull();
    expect(container.querySelector('.chess-pgn-viewer__notation-panel')).toBeNull();
  });

  it('renders explicit fen option blocks as board-only positions', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const block = parseChessBlock(`orientation: black
fen: r2qrbk1/1bp2pp1/p2p1n1p/1p6/Pn1PP3/5N1P/1P1N1PP1/RBBQR1K1 b - - 2 17`);
    const gameState = buildGameState(block.fen ?? block.pgn);

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, block.options);

    expect(container.querySelector('.chess-pgn-viewer')?.classList.contains('is-orientation-black')).toBe(true);
    expect(container.querySelectorAll('.chess-pgn-viewer__piece.is-white svg')).toHaveLength(15);
    expect(container.querySelectorAll('.chess-pgn-viewer__piece.is-black svg')).toHaveLength(15);
    expect(container.querySelector('.chess-pgn-viewer__controls')).toBeNull();
    expect(container.querySelector('.chess-pgn-viewer__notation-panel')).toBeNull();
  });

  it('renders standalone fen header blocks with surrounding blank lines as board-only positions', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const block = parseChessBlock(`
[FEN "r1bqkbnr/ppp2Qpp/2np4/4p3/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 0 4"]
`);
    const gameState = buildGameState(block.fen ?? block.pgn);

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, block.options);

    expect(gameState.mode).toBe('fen');
    expect(container.querySelector('.chess-pgn-viewer__controls')).toBeNull();
    expect(container.querySelector('.chess-pgn-viewer__notation-panel')).toBeNull();
    expect(container.querySelectorAll('.chess-pgn-viewer__piece svg').length).toBeGreaterThan(0);
  });

  it('keeps pgn games with a fen header interactive', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState(`[SetUp "1"]
[FEN "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2"]
2. Nf3 Nc6`);

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    expect(container.querySelector('.chess-pgn-viewer__controls')).not.toBeNull();
    expect(container.querySelector('.chess-pgn-viewer__notation-panel')).not.toBeNull();
    expect(Array.from(container.querySelectorAll('.chess-pgn-viewer__move')).map(move => move.textContent)).toEqual([
      '2. Nf3',
      '2... Nc6',
    ]);
  });

  it('keeps black orientation labels for raw fen board-only blocks', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq e6 0 2');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'black',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const fileLabels = Array.from(container.querySelectorAll('.chess-pgn-viewer__file-label')).map(label => label.textContent);
    const rankLabels = Array.from(container.querySelectorAll('.chess-pgn-viewer__rank-label')).map(label => label.textContent);

    expect(container.querySelector('.chess-pgn-viewer')?.classList.contains('is-orientation-black')).toBe(true);
    expect(fileLabels).toEqual(['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a']);
    expect(rankLabels).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
  });

  it('renders a1 as a dark square in both orientations', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');

    const whiteContainer = document.createElement('div');
    whiteContainer.dataset.testWidth = '423';
    new ChessViewer(whiteContainer, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const blackContainer = document.createElement('div');
    blackContainer.dataset.testWidth = '423';
    new ChessViewer(blackContainer, gameState, {
      orientation: 'black',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    expect(
      whiteContainer.querySelector('.chess-pgn-viewer__square[data-square="a1"]')?.classList.contains('is-dark'),
    ).toBe(true);
    expect(
      whiteContainer.querySelector('.chess-pgn-viewer__square[data-square="h1"]')?.classList.contains('is-light'),
    ).toBe(true);
    expect(
      blackContainer.querySelector('.chess-pgn-viewer__square[data-square="a1"]')?.classList.contains('is-dark'),
    ).toBe(true);
    expect(
      blackContainer.querySelector('.chess-pgn-viewer__square[data-square="h1"]')?.classList.contains('is-light'),
    ).toBe(true);
  });

  it('sizes arrow SVG from measured board geometry and renders study-style move rows', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState(`[Event "Annotated"]
[White "White"]
[Black "Black"]
1. e4 {Bridge idea [%csl Ge4][%cal Ge2e4,Gd1h5]} e5 2. Nf3 (2. Bc4 {Bishop line}) Nc6`);

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move')?.click();

    const boardFrame = container.querySelector<HTMLElement>('.chess-pgn-viewer__board-frame');
    const ring = container.querySelector<HTMLElement>('.chess-pgn-viewer__annotation--highlight');
    const arrow = container.querySelector<SVGLineElement>('.chess-pgn-viewer__annotation--arrow');
    const marker = container.querySelector<SVGMarkerElement>('marker');
    const rows = container.querySelectorAll('.chess-pgn-viewer__notation-row');
    const variation = container.querySelector('.chess-pgn-viewer__variation-line');

    expect(boardFrame?.style.width).toBe('416px');
    expect(boardFrame?.style.height).toBe('416px');
    expect(ring?.style.left).toBe('208px');
    expect(ring?.style.top).toBe('208px');
    expect(arrow?.getAttribute('x1')).toBe('234');
    expect(arrow?.getAttribute('y1')).toBe('338');
    expect(arrow?.getAttribute('x2')).toBe('234');
    expect(arrow?.getAttribute('y2')).toBe('234');
    expect(arrow?.getAttribute('stroke-width')).toBe('8');
    expect(marker?.getAttribute('markerUnits')).toBe('userSpaceOnUse');
    expect(rows).toHaveLength(2);
    expect(variation?.textContent).toContain('2. Bc4');
    expect(variation?.textContent).toContain('Bishop line');
  });

  it('groups each move row with its comments and variations in a compact notation block', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState(`[Event "Compact"]
1. e4 e5
2. Nf3 {Mainline comment} (2. Bc4 {Bishop line}) Nc6
3. Bb5 a6`);

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const blocks = container.querySelectorAll('.chess-pgn-viewer__notation-block');
    const secondBlock = blocks[1] as HTMLElement | undefined;
    const groupedChildren = Array.from(secondBlock?.children ?? []).map(child => child.className);

    expect(blocks).toHaveLength(3);
    expect(groupedChildren).toEqual([
      'chess-pgn-viewer__notation-row',
      'chess-pgn-viewer__notation-comment',
      'chess-pgn-viewer__variation-list',
    ]);
    expect(secondBlock?.querySelector('.chess-pgn-viewer__notation-comment')?.textContent).toContain('Mainline comment');
    expect(secondBlock?.querySelector('.chess-pgn-viewer__variation-line')?.textContent).toContain('2. Bc4');
  });

  it('renders move labels inside compact text wrappers while keeping buttons clickable', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5 2. Nf3 Nc6');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const move = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move');
    const text = move?.querySelector('.chess-pgn-viewer__move-text');

    expect(text?.textContent).toBe('1. e4');

    move?.click();

    expect(container.querySelector('.chess-pgn-viewer__move.is-active .chess-pgn-viewer__move-text')?.textContent).toBe('1. e4');
  });

  it('renders colored move annotation glyphs in mainline and variations', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4! e5? 2. Nf3!! (2. Bc4!?) Nc6?? 3. Bb5!? a6?!');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const moveButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__notation-row .chess-pgn-viewer__move'),
    );
    const variationButton = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move--variation');

    expect(moveButtons[0]?.textContent).toBe('1. e4!');
    expect(moveButtons[0]?.className).toContain('is-good');
    expect(moveButtons[1]?.textContent).toBe('1... e5?');
    expect(moveButtons[1]?.className).toContain('is-mistake');
    expect(moveButtons[2]?.textContent).toBe('2. Nf3!!');
    expect(moveButtons[2]?.className).toContain('is-brilliant');
    expect(moveButtons[3]?.textContent).toBe('2... Nc6??');
    expect(moveButtons[3]?.className).toContain('is-blunder');
    expect(moveButtons[4]?.textContent).toBe('3. Bb5!?');
    expect(moveButtons[4]?.className).toContain('is-interesting');
    expect(moveButtons[5]?.textContent).toBe('3... a6?!');
    expect(moveButtons[5]?.className).toContain('is-dubious');
    expect(variationButton?.textContent).toBe('2. Bc4!?');
    expect(variationButton?.className).toContain('is-interesting');
  });

  it('renders the active move annotation glyph on the destination square', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4! e5 2. Nf3?? Nc6!?');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const moveButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move'));
    moveButtons[0]?.click();

    let glyphs = container.querySelectorAll<HTMLElement>('.chess-pgn-viewer__move-glyph');
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0]?.textContent).toBe('!');
    expect(glyphs[0]?.classList.contains('is-good')).toBe(true);
    expect(glyphs[0]?.style.left).toBe('208px');
    expect(glyphs[0]?.style.top).toBe('208px');

    moveButtons[1]?.click();
    expect(container.querySelectorAll('.chess-pgn-viewer__move-glyph')).toHaveLength(0);

    moveButtons[2]?.click();
    glyphs = container.querySelectorAll<HTMLElement>('.chess-pgn-viewer__move-glyph');
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0]?.textContent).toBe('??');
    expect(glyphs[0]?.classList.contains('is-blunder')).toBe(true);
    expect(glyphs[0]?.style.left).toBe('260px');
    expect(glyphs[0]?.style.top).toBe('260px');

    moveButtons[3]?.click();
    glyphs = container.querySelectorAll<HTMLElement>('.chess-pgn-viewer__move-glyph');
    expect(glyphs).toHaveLength(1);
    expect(glyphs[0]?.textContent).toBe('!?');
    expect(glyphs[0]?.classList.contains('is-interesting')).toBe(true);
  });

  it('toggles temporary board circles with right click', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    dispatchRightMouse(container, 'e4', 'mousedown');
    dispatchRightMouse(container, 'e4', 'mouseup');

    const circles = container.querySelectorAll<HTMLElement>('.chess-pgn-viewer__annotation--temporary-highlight');
    expect(circles).toHaveLength(1);
    expect(circles[0]?.classList.contains('is-green')).toBe(true);
    expect(circles[0]?.style.left).toBe('208px');
    expect(circles[0]?.style.top).toBe('208px');

    dispatchRightMouse(container, 'e4', 'mousedown');
    dispatchRightMouse(container, 'e4', 'mouseup');

    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-highlight')).toHaveLength(0);
  });

  it('toggles temporary board arrows with right drag', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    dispatchRightMouse(container, 'e2', 'mousedown');
    dispatchRightMouse(container, 'e4', 'mouseup');

    const arrow = container.querySelector<SVGLineElement>('.chess-pgn-viewer__annotation--temporary-arrow');
    expect(arrow?.classList.contains('is-green')).toBe(true);
    expect(arrow?.getAttribute('x1')).toBe('234');
    expect(arrow?.getAttribute('y1')).toBe('338');
    expect(arrow?.getAttribute('x2')).toBe('234');
    expect(arrow?.getAttribute('y2')).toBe('234');

    dispatchRightMouse(container, 'e2', 'mousedown');
    dispatchRightMouse(container, 'e4', 'mouseup');

    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-arrow')).toHaveLength(0);
  });

  it('uses lichess-style modifier colors for temporary board marks', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    dispatchRightMouse(container, 'a1', 'mousedown', { metaKey: true });
    dispatchRightMouse(container, 'a1', 'mouseup', { metaKey: true });
    dispatchRightMouse(container, 'b1', 'mousedown', { altKey: true });
    dispatchRightMouse(container, 'b1', 'mouseup', { altKey: true });
    dispatchRightMouse(container, 'c1', 'mousedown', { ctrlKey: true });
    dispatchRightMouse(container, 'c1', 'mouseup', { ctrlKey: true });
    dispatchRightMouse(container, 'd1', 'mousedown', { ctrlKey: true, altKey: true });
    dispatchRightMouse(container, 'd1', 'mouseup', { ctrlKey: true, altKey: true });
    dispatchRightMouse(container, 'e1', 'mousedown', { metaKey: true, altKey: true });
    dispatchRightMouse(container, 'e1', 'mouseup', { metaKey: true, altKey: true });
    dispatchRightMouse(container, 'f1', 'mousedown', { ctrlKey: true, metaKey: true });
    dispatchRightMouse(container, 'f1', 'mouseup', { ctrlKey: true, metaKey: true });

    const marks = Array.from(container.querySelectorAll<HTMLElement>('.chess-pgn-viewer__annotation--temporary-highlight'));
    expect(marks.map(mark => mark.className)).toEqual([
      'chess-pgn-viewer__annotation chess-pgn-viewer__annotation--highlight chess-pgn-viewer__annotation--temporary-highlight is-blue',
      'chess-pgn-viewer__annotation chess-pgn-viewer__annotation--highlight chess-pgn-viewer__annotation--temporary-highlight is-blue',
      'chess-pgn-viewer__annotation chess-pgn-viewer__annotation--highlight chess-pgn-viewer__annotation--temporary-highlight is-red',
      'chess-pgn-viewer__annotation chess-pgn-viewer__annotation--highlight chess-pgn-viewer__annotation--temporary-highlight is-orange',
      'chess-pgn-viewer__annotation chess-pgn-viewer__annotation--highlight chess-pgn-viewer__annotation--temporary-highlight is-blue',
      'chess-pgn-viewer__annotation chess-pgn-viewer__annotation--highlight chess-pgn-viewer__annotation--temporary-highlight is-orange',
    ]);
  });

  it('enables saving temporary marks for the selected PGN move', async () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    const onSaveAnnotations = vi.fn().mockResolvedValue(undefined);
    new ChessViewer(
      container,
      gameState,
      {
        orientation: 'white',
        showMoves: true,
        showComments: true,
        showVariations: true,
      },
      {
        onSaveAnnotations,
        renderSaveIcon: button => button.createSpan({ cls: 'save-icon-test' }),
      },
    );

    const saveButton = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__save-annotations');
    expect(saveButton?.disabled).toBe(true);
    expect(saveButton?.textContent).toBe('');
    expect(saveButton?.getAttribute('aria-label')).toBe('Save marks');
    expect(saveButton?.querySelector('.save-icon-test')).not.toBeNull();

    container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move')?.click();
    dispatchRightMouse(container, 'e2', 'mousedown');
    dispatchRightMouse(container, 'e4', 'mouseup');

    expect(saveButton?.disabled).toBe(false);
    saveButton?.click();
    await Promise.resolve();

    expect(onSaveAnnotations).toHaveBeenCalledWith({
      nodeId: '0',
      annotations: [{ kind: 'arrow', color: 'green', from: 'e2', to: 'e4' }],
    });
    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-arrow')).toHaveLength(0);
  });

  it('clears unsaved board marks when navigating away from a move', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(
      container,
      gameState,
      {
        orientation: 'white',
        showMoves: true,
        showComments: true,
        showVariations: true,
      },
      {
        onSaveAnnotations: vi.fn().mockResolvedValue(undefined),
        renderSaveIcon: button => button.createSpan({ cls: 'save-icon-test' }),
      },
    );

    const moveButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move'));
    const controlButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__control'));
    const saveButton = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__save-annotations');

    moveButtons[0]?.click();
    dispatchRightMouse(container, 'e4', 'mousedown');
    dispatchRightMouse(container, 'e4', 'mouseup');
    dispatchRightMouse(container, 'e2', 'mousedown');
    dispatchRightMouse(container, 'e4', 'mouseup');

    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-highlight')).toHaveLength(1);
    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-arrow')).toHaveLength(1);
    expect(saveButton?.disabled).toBe(false);

    moveButtons[1]?.click();

    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-highlight')).toHaveLength(0);
    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-arrow')).toHaveLength(0);
    expect(saveButton?.disabled).toBe(true);

    controlButtons[0]?.click();

    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-highlight')).toHaveLength(0);
    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-arrow')).toHaveLength(0);
    expect(saveButton?.disabled).toBe(true);
  });

  it('can start from a saved active move after markdown rerender', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 {Center [%csl Ge4]} e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(
      container,
      gameState,
      {
        orientation: 'white',
        showMoves: true,
        showComments: true,
        showVariations: true,
      },
      { initialNodeId: '0' },
    );

    const activeMove = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move.is-active');
    const e4Piece = container.querySelector<HTMLElement>('.chess-pgn-viewer__square[data-square="e4"] .chess-pgn-viewer__piece');
    const e2Piece = container.querySelector<HTMLElement>('.chess-pgn-viewer__square[data-square="e2"] .chess-pgn-viewer__piece');

    expect(activeMove?.textContent).toBe('1. e4');
    expect(e4Piece?.classList.contains('is-white')).toBe(true);
    expect(e2Piece?.classList.contains('is-white')).toBe(false);
  });

  it('toggles saved board circles off when drawing the same circle again', async () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 {Center [%csl Ge4]} e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    const onSaveAnnotations = vi.fn().mockResolvedValue(undefined);
    new ChessViewer(
      container,
      gameState,
      {
        orientation: 'white',
        showMoves: true,
        showComments: true,
        showVariations: true,
      },
      {
        onSaveAnnotations,
        renderSaveIcon: button => button.createSpan({ cls: 'save-icon-test' }),
      },
    );

    container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move')?.click();
    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--highlight')).toHaveLength(1);

    dispatchRightMouse(container, 'e4', 'mousedown');
    dispatchRightMouse(container, 'e4', 'mouseup');

    const saveButton = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__save-annotations');
    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--highlight')).toHaveLength(0);
    expect(saveButton?.disabled).toBe(false);

    saveButton?.click();
    await Promise.resolve();

    expect(onSaveAnnotations).toHaveBeenCalledWith({
      nodeId: '0',
      annotations: [],
    });
  });

  it('toggles saved board arrows off when drawing the same arrow again', async () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 {Center [%cal Ge2e4]} e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    const onSaveAnnotations = vi.fn().mockResolvedValue(undefined);
    new ChessViewer(
      container,
      gameState,
      {
        orientation: 'white',
        showMoves: true,
        showComments: true,
        showVariations: true,
      },
      {
        onSaveAnnotations,
        renderSaveIcon: button => button.createSpan({ cls: 'save-icon-test' }),
      },
    );

    container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move')?.click();
    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--arrow')).toHaveLength(1);

    dispatchRightMouse(container, 'e2', 'mousedown');
    dispatchRightMouse(container, 'e4', 'mouseup');

    const saveButton = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__save-annotations');
    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--arrow')).toHaveLength(0);
    expect(saveButton?.disabled).toBe(false);

    saveButton?.click();
    await Promise.resolve();

    expect(onSaveAnnotations).toHaveBeenCalledWith({
      nodeId: '0',
      annotations: [],
    });
  });

  it('restores a saved board mark when toggling the same saved mark twice', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 {Center [%csl Ge4]} e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    const onSaveAnnotations = vi.fn().mockResolvedValue(undefined);
    new ChessViewer(
      container,
      gameState,
      {
        orientation: 'white',
        showMoves: true,
        showComments: true,
        showVariations: true,
      },
      {
        onSaveAnnotations,
        renderSaveIcon: button => button.createSpan({ cls: 'save-icon-test' }),
      },
    );

    container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move')?.click();
    dispatchRightMouse(container, 'e4', 'mousedown');
    dispatchRightMouse(container, 'e4', 'mouseup');
    dispatchRightMouse(container, 'e4', 'mousedown');
    dispatchRightMouse(container, 'e4', 'mouseup');

    const saveButton = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__save-annotations');
    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--highlight')).toHaveLength(1);
    expect(saveButton?.disabled).toBe(true);
  });

  it('navigates to the next mainline move when dragging a piece to its recorded destination', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    dispatchPieceDrag(container, 'e2', 'e4');

    expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('1. e4');
    expect(
      container
        .querySelector<HTMLElement>('.chess-pgn-viewer__square[data-square="e4"] .chess-pgn-viewer__piece')
        ?.classList.contains('is-white'),
    ).toBe(true);
  });

  it('ignores piece drags that do not match a recorded continuation', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    dispatchPieceDrag(container, 'e2', 'e3');

    expect(container.querySelector('.chess-pgn-viewer__move.is-active')).toBeNull();
    expect(
      container
        .querySelector<HTMLElement>('.chess-pgn-viewer__square[data-square="e2"] .chess-pgn-viewer__piece')
        ?.classList.contains('is-white'),
    ).toBe(true);
  });

  it('keeps primary-button drag navigation available with non-control modifiers', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    dispatchPieceDrag(container, 'e2', 'e4', { altKey: true, metaKey: true });

    expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('1. e4');
  });

  it('does not start drag navigation from control-left input reserved for board marks', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    dispatchPieceDrag(container, 'e2', 'e4', { ctrlKey: true });

    expect(container.querySelector('.chess-pgn-viewer__move.is-active')).toBeNull();
  });

  it('prefers the mainline move when a variation has the same dragged squares', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 (1. e4 c5) e5');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    dispatchPieceDrag(container, 'e2', 'e4');

    const activeMove = container.querySelector<HTMLElement>('.chess-pgn-viewer__move.is-active');
    expect(activeMove?.textContent).toBe('1. e4');
    expect(activeMove?.classList.contains('chess-pgn-viewer__move--variation')).toBe(false);
  });

  it('navigates to a variation when the dragged move is not the mainline continuation', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5 2. Nf3 (2. Bc4 Bc5) Nc6');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const moveButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move'));
    moveButtons[1]?.click();
    dispatchPieceDrag(container, 'f1', 'c4');

    const activeMove = container.querySelector<HTMLElement>('.chess-pgn-viewer__move.is-active');
    expect(activeMove?.textContent).toBe('2. Bc4');
    expect(activeMove?.classList.contains('chess-pgn-viewer__move--variation')).toBe(true);
  });

  it('switches to the matching sibling variation when pointer capture releases on the board', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const restoreRects = installBoardRectHarness();
    const gameState = buildGameState(`1. e4 {King pawn opening [%csl Ge4][%cal Ge2e4]}
e5
2. Nf3 (2. Bc4 {Italian-style line}) Nc6
3. Bb5 a6`);
    try {
      const container = document.createElement('div');
      container.dataset.testWidth = '423';
      new ChessViewer(container, gameState, {
        orientation: 'white',
        showMoves: true,
        showComments: true,
        showVariations: true,
      });

      const mainlineButtons = Array.from(
        container.querySelectorAll<HTMLButtonElement>(
          '.chess-pgn-viewer__move:not(.chess-pgn-viewer__move--variation)',
        ),
      );
      mainlineButtons.find(button => button.textContent === '2. Nf3')?.click();
      dispatchCapturedPieceDrag(container, 'f1', 'c4');

      const activeMove = container.querySelector<HTMLElement>('.chess-pgn-viewer__move.is-active');
      expect(activeMove?.textContent).toBe('2. Bc4');
      expect(activeMove?.classList.contains('chess-pgn-viewer__move--variation')).toBe(true);
    } finally {
      restoreRects();
    }
  });

  it('navigates to a black variation when the dragged move is not the mainline continuation', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5 (1... c5) 2. Nf3');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const moveButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move'));
    moveButtons[0]?.click();
    dispatchPieceDrag(container, 'c7', 'c5');

    const activeMove = container.querySelector<HTMLElement>('.chess-pgn-viewer__move.is-active');
    expect(activeMove?.textContent).toBe('1... c5');
    expect(activeMove?.classList.contains('chess-pgn-viewer__move--variation')).toBe(true);
  });

  it('navigates to a matching variation from the current board position', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. Nf3 (1. e4 e5) Nf6 2. Ng1 Ng8');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const mainlineButtons = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move:not(.chess-pgn-viewer__move--variation)'),
    );
    mainlineButtons.find(button => button.textContent === '2... Ng8')?.click();
    dispatchPieceDrag(container, 'e2', 'e4');

    const activeMove = container.querySelector<HTMLElement>('.chess-pgn-viewer__move.is-active');
    expect(activeMove?.textContent).toBe('1. e4');
    expect(activeMove?.classList.contains('chess-pgn-viewer__move--variation')).toBe(true);
  });

  it('does not navigate static fen boards when dragging pieces', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    dispatchPieceDrag(container, 'e2', 'e4');

    expect(container.querySelector('.chess-pgn-viewer__move.is-active')).toBeNull();
    expect(
      container
        .querySelector<HTMLElement>('.chess-pgn-viewer__square[data-square="e2"] .chess-pgn-viewer__piece')
        ?.classList.contains('is-white'),
    ).toBe(true);
  });

  it('omits placeholder header metadata when event and players are missing from PGN', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5 2. Nf3 Nc6');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    expect(container.querySelector('.chess-pgn-viewer__title')).toBeNull();
    expect(container.querySelector('.chess-pgn-viewer__summary')).toBeNull();
    expect(container.textContent).not.toContain('?');
  });

  it('renders only real header values when event or one player is provided', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const eventOnlyState = buildGameState(`[Event "Training Session"]
1. e4 e5`);
    const eventOnlyContainer = document.createElement('div');
    eventOnlyContainer.dataset.testWidth = '423';
    new ChessViewer(eventOnlyContainer, eventOnlyState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    expect(eventOnlyContainer.querySelector('.chess-pgn-viewer__title')?.textContent).toBe('Training Session');
    expect(eventOnlyContainer.querySelector('.chess-pgn-viewer__summary')).toBeNull();
    expect(eventOnlyContainer.textContent).not.toContain('?');

    const whiteOnlyState = buildGameState(`[White "Kasparov"]
1. e4 e5`);
    const whiteOnlyContainer = document.createElement('div');
    whiteOnlyContainer.dataset.testWidth = '423';
    new ChessViewer(whiteOnlyContainer, whiteOnlyState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    expect(whiteOnlyContainer.querySelector('.chess-pgn-viewer__title')).toBeNull();
    expect(whiteOnlyContainer.querySelector('.chess-pgn-viewer__summary')?.textContent).toBe('Kasparov');
    expect(whiteOnlyContainer.textContent).not.toContain('?');
  });

  it('keeps the active move highlight on annotated moves', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4! e5 2. Nf3 Nc6');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move')?.click();

    const activeMove = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move.is-active');
    expect(activeMove?.textContent).toBe('1. e4!');
    expect(activeMove?.classList.contains('is-good')).toBe(true);
  });

  it('stops next navigation at the end of the mainline', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const moveButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move'));
    const getNextButton = () => container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__control')[2];

    moveButtons[0]?.click();
    getNextButton()?.click();
    getNextButton()?.click();

    expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('1... e5');
    expect(getNextButton()?.disabled).toBe(true);
  });

  it('navigates mainline moves with left and right arrow keys when the viewer is focused', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const viewer = container.querySelector<HTMLElement>('.chess-pgn-viewer');
    const sendArrowKey = (key: 'ArrowLeft' | 'ArrowRight') => {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      viewer?.dispatchEvent(event);
      return event;
    };

    expect(viewer?.getAttribute('tabindex')).toBe('0');

    expect(sendArrowKey('ArrowRight').defaultPrevented).toBe(true);
    expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('1. e4');

    sendArrowKey('ArrowRight');
    expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('1... e5');

    sendArrowKey('ArrowRight');
    expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('1... e5');

    sendArrowKey('ArrowLeft');
    expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('1. e4');
  });

  it('keeps keyboard navigation available after the next button reaches the final move', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    document.body.appendChild(container);

    try {
      new ChessViewer(container, gameState, {
        orientation: 'white',
        showMoves: true,
        showComments: true,
        showVariations: true,
      });

      const viewer = container.querySelector<HTMLElement>('.chess-pgn-viewer');
      const nextButton = container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__control')[2];

      nextButton?.focus();
      nextButton?.click();
      nextButton?.click();

      expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('1... e5');
      expect(nextButton?.disabled).toBe(true);
      expect(document.activeElement).toBe(viewer);

      document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));

      expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('1. e4');
    } finally {
      container.remove();
    }
  });

  it('stops next navigation at the end of a variation', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5 2. Nf3 (2. Bc4 Bc5) Nc6');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const variationButton = container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move--variation')[1];
    const getNextButton = () => container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__control')[2];

    variationButton?.click();
    getNextButton()?.click();
    getNextButton()?.click();

    expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('2... Bc5');
    expect(getNextButton()?.disabled).toBe(true);
  });

  it('navigates variation moves with left and right arrow keys', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5 2. Nf3 (2. Bc4 Bc5) Nc6');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    document.body.appendChild(container);

    try {
      new ChessViewer(container, gameState, {
        orientation: 'white',
        showMoves: true,
        showComments: true,
        showVariations: true,
      });

      const viewer = container.querySelector<HTMLElement>('.chess-pgn-viewer');
      const variationButtons = container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move--variation');
      const sendArrowKey = (key: 'ArrowLeft' | 'ArrowRight') => {
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
      };

      variationButtons[0]?.click();
      expect(document.activeElement).toBe(viewer);

      sendArrowKey('ArrowRight');

      const activeVariationMove = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move.is-active');
      expect(activeVariationMove?.textContent).toBe('2... Bc5');
      expect(activeVariationMove?.classList.contains('chess-pgn-viewer__move--variation')).toBe(true);

      sendArrowKey('ArrowLeft');
      expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('2. Bc4');
    } finally {
      container.remove();
    }
  });

  it('returns to the previous variation move when navigating backward inside a sideline', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5 2. Nf3 (2. Bc4 Bc5) Nc6');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const variationButtons = container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move--variation');
    const getPrevButton = () => container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__control')[0];

    variationButtons[1]?.click();
    getPrevButton()?.click();

    const activeMove = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move.is-active');
    expect(activeMove?.textContent).toBe('2. Bc4');
    expect(activeMove?.classList.contains('chess-pgn-viewer__move--variation')).toBe(true);
  });

  it('returns to the branch point when navigating backward from the first sideline move', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const gameState = buildGameState('1. e4 e5 2. Nf3 (2. Bc4 Bc5) Nc6');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const mainlineButtons = container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move:not(.chess-pgn-viewer__move--variation)');
    const variationButtons = container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move--variation');
    const getPrevButton = () => container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__control')[0];

    mainlineButtons[2]?.click();
    variationButtons[0]?.click();
    getPrevButton()?.click();

    const activeMove = container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move.is-active');
    expect(activeMove?.textContent).toBe('1... e5');
    expect(activeMove?.classList.contains('chess-pgn-viewer__move--variation')).toBe(false);
  });

  it('preserves notation scroll position when navigating between moves', () => {
    installObsidianDomHelpers();
    installResizeObserver();
    const restoreRects = installNotationRectHarness({ top: 130, bottom: 170 });

    const gameState = buildGameState(`[Event "Annotated"]
1. e4 {First comment}
e5
2. Nf3 {Second comment}
Nc6
3. Bb5 {Third comment}
a6
4. Ba4 {Fourth comment}
Nf6
5. O-O {Fifth comment}
Be7
6. Re1 {Sixth comment}
b5`);

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const notationPanel = container.querySelector<HTMLElement>('.chess-pgn-viewer__notation-panel');
    const moveButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move'));

    expect(notationPanel).not.toBeNull();

    if (!notationPanel || moveButtons.length < 4) {
      throw new Error('Expected notation panel and move buttons to exist');
    }

    const originalEmpty = notationPanel.empty?.bind(notationPanel);
    notationPanel.empty = function emptyWithScrollReset() {
      originalEmpty?.();
      this.scrollTop = 0;
    };

    notationPanel.scrollTop = 180;
    moveButtons[3]?.click();

    expect(notationPanel.scrollTop).toBe(180);
    restoreRects();
  });

  it('scrolls the notation panel down when the active move falls below the viewport', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const restoreRects = installNotationRectHarness({ top: 260, bottom: 290 });
    const gameState = buildGameState('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const notationPanel = container.querySelector<HTMLElement>('.chess-pgn-viewer__notation-panel');
    const moveButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move'));

    if (!notationPanel || moveButtons.length < 4) {
      restoreRects();
      throw new Error('Expected notation panel and move buttons to exist');
    }

    notationPanel.scrollTop = 180;
    moveButtons[3]?.click();

    expect(notationPanel.scrollTop).toBe(262);
    restoreRects();
  });

  it('scrolls the notation panel up when the active move falls above the viewport', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const activeRect = { top: 130, bottom: 170 };
    const restoreRects = installNotationRectHarness(activeRect);
    const gameState = buildGameState('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const notationPanel = container.querySelector<HTMLElement>('.chess-pgn-viewer__notation-panel');
    const moveButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move'));

    if (!notationPanel || moveButtons.length < 4) {
      restoreRects();
      throw new Error('Expected notation panel and move buttons to exist');
    }

    notationPanel.scrollTop = 180;
    moveButtons[3]?.click();
    activeRect.top = 90;
    activeRect.bottom = 120;
    moveButtons[0]?.click();

    expect(notationPanel.scrollTop).toBe(158);
    restoreRects();
  });

  it('keeps notation scroll stable when the active move is already visible', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const restoreRects = installNotationRectHarness({ top: 130, bottom: 170 });
    const gameState = buildGameState('1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const notationPanel = container.querySelector<HTMLElement>('.chess-pgn-viewer__notation-panel');
    const moveButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move'));

    if (!notationPanel || moveButtons.length < 2) {
      restoreRects();
      throw new Error('Expected notation panel and move buttons to exist');
    }

    notationPanel.scrollTop = 180;
    moveButtons[1]?.click();

    expect(notationPanel.scrollTop).toBe(180);
    restoreRects();
  });

  it('auto-scrolls to active variation moves with the same visibility rules', () => {
    installObsidianDomHelpers();
    installResizeObserver();

    const restoreRects = installNotationRectHarness({ top: 250, bottom: 286 });
    const gameState = buildGameState('1. e4 e5 2. Nf3 (2. Bc4 Bc5) Nc6 3. Bb5 a6');

    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, gameState, {
      orientation: 'white',
      showMoves: true,
      showComments: true,
      showVariations: true,
    });

    const notationPanel = container.querySelector<HTMLElement>('.chess-pgn-viewer__notation-panel');
    const variationButton = Array.from(
      container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move--variation'),
    )[0];

    if (!notationPanel || !variationButton) {
      restoreRects();
      throw new Error('Expected notation panel and variation move button to exist');
    }

    notationPanel.scrollTop = 180;
    variationButton.click();

    expect(notationPanel.scrollTop).toBe(258);
    restoreRects();
  });
});

function whiteOrientationSquareNames(): string[] {
  const result: string[] = [];
  for (const rank of [8, 7, 6, 5, 4, 3, 2, 1]) {
    for (const file of ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']) {
      result.push(`${file}${rank}`);
    }
  }
  return result;
}

function dispatchRightMouse(
  container: HTMLElement,
  square: string,
  type: 'mousedown' | 'mouseup',
  modifiers: Pick<MouseEventInit, 'altKey' | 'ctrlKey' | 'metaKey'> = {},
): void {
  const squareEl = container.querySelector<HTMLElement>(`.chess-pgn-viewer__square[data-square="${square}"]`);
  if (!squareEl) {
    throw new Error(`Missing board square ${square}`);
  }

  squareEl.dispatchEvent(
    new MouseEvent(type, {
      bubbles: true,
      button: 2,
      buttons: 2,
      cancelable: true,
      ...modifiers,
    }),
  );
}

function dispatchPieceDrag(
  container: HTMLElement,
  fromSquare: string,
  toSquare: string,
  modifiers: Pick<MouseEventInit, 'altKey' | 'ctrlKey' | 'metaKey'> = {},
): void {
  const fromSquareEl = container.querySelector<HTMLElement>(`.chess-pgn-viewer__square[data-square="${fromSquare}"]`);
  const toSquareEl = container.querySelector<HTMLElement>(`.chess-pgn-viewer__square[data-square="${toSquare}"]`);
  if (!fromSquareEl || !toSquareEl) {
    throw new Error(`Missing board square for drag ${fromSquare}-${toSquare}`);
  }

  const pieceEl = fromSquareEl.querySelector<HTMLElement>('.chess-pgn-viewer__piece');
  if (!pieceEl) {
    throw new Error(`Missing piece on ${fromSquare}`);
  }

  pieceEl.dispatchEvent(createPointerMouseEvent('pointerdown', modifiers));
  toSquareEl.dispatchEvent(createPointerMouseEvent('pointermove', modifiers));
  toSquareEl.dispatchEvent(createPointerMouseEvent('pointerup', modifiers));
}

function dispatchCapturedPieceDrag(container: HTMLElement, fromSquare: string, toSquare: string): void {
  const boardEl = container.querySelector<HTMLElement>('.chess-pgn-viewer__board');
  const fromSquareEl = container.querySelector<HTMLElement>(`.chess-pgn-viewer__square[data-square="${fromSquare}"]`);
  if (!boardEl || !fromSquareEl) {
    throw new Error(`Missing board or source square for drag ${fromSquare}-${toSquare}`);
  }

  const pieceEl = fromSquareEl.querySelector<HTMLElement>('.chess-pgn-viewer__piece');
  if (!pieceEl) {
    throw new Error(`Missing piece on ${fromSquare}`);
  }

  const fromCenter = squareCenter(fromSquare);
  const toCenter = squareCenter(toSquare);
  pieceEl.dispatchEvent(createPointerMouseEvent('pointerdown', {}, fromCenter));
  boardEl.dispatchEvent(createPointerMouseEvent('pointermove', {}, toCenter));
  boardEl.dispatchEvent(createPointerMouseEvent('pointerup', {}, toCenter));
}

function createPointerMouseEvent(
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  modifiers: Pick<MouseEventInit, 'altKey' | 'ctrlKey' | 'metaKey'> = {},
  coordinates: Pick<MouseEventInit, 'clientX' | 'clientY'> = { clientX: 26, clientY: 26 },
): MouseEvent {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    cancelable: true,
    ...coordinates,
    ...modifiers,
  });
  Object.defineProperties(event, {
    pointerId: { value: 1 },
    pointerType: { value: 'mouse' },
    isPrimary: { value: true },
  });
  return event;
}

function squareCenter(square: string): Pick<MouseEventInit, 'clientX' | 'clientY'> {
  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const ranks = [8, 7, 6, 5, 4, 3, 2, 1];
  const fileIndex = files.indexOf(square[0] ?? '');
  const rankIndex = ranks.indexOf(Number(square[1]));
  if (fileIndex < 0 || rankIndex < 0) {
    throw new Error(`Invalid square ${square}`);
  }

  return {
    clientX: TEST_BOARD_LEFT + fileIndex * TEST_BOARD_SQUARE_SIZE + TEST_BOARD_SQUARE_SIZE / 2,
    clientY: TEST_BOARD_TOP + rankIndex * TEST_BOARD_SQUARE_SIZE + TEST_BOARD_SQUARE_SIZE / 2,
  };
}

describe('annotated static snapshots', () => {
  it.each(['white', 'black'] as const)('renders persisted shapes in %s orientation without navigation', orientation => {
    installObsidianDomHelpers();
    installResizeObserver();
    const marks = ['green', 'red', 'yellow', 'blue', 'orange'].flatMap(color => [
      { kind: 'highlight', color, square: 'a1' },
      { kind: 'arrow', color, from: 'a1', to: 'h8' },
    ]);
    const block = parseChessBlock(`orientation: ${orientation}\nannotations: ${JSON.stringify(marks)}\nfen: 8/8/8/3p4/8/8/8/8 b - - 0 17`);
    const state = buildGameState(block.fen ?? block.pgn, block.annotations);
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, state, block.options);
    for (const color of ['green', 'red', 'yellow', 'blue', 'orange']) {
      const highlight = container.querySelector<HTMLElement>(`.chess-pgn-viewer__annotation--highlight.is-${color}`)!;
      expect(highlight.style.left).toBe(orientation === 'white' ? '0px' : '364px');
      expect(highlight.style.top).toBe(orientation === 'white' ? '364px' : '0px');
      expect(container.querySelector(`line.is-${color}`)).not.toBeNull();
    }
    expect(container.querySelector('.chess-pgn-viewer__controls')).toBeNull();
    expect(container.querySelector('.chess-pgn-viewer__notation-panel')).toBeNull();
    const styles = readFileSync(path.resolve('styles.css'), 'utf8');
    expect(styles).toContain('.chess-pgn-viewer__annotation--highlight.is-orange');
    expect(styles).toContain('.chess-pgn-viewer__annotation--arrow.is-orange');
  });
});

describe('position note capture', () => {
  function viewer(pgn: string, initialNodeId?: string) {
    installObsidianDomHelpers();
    installResizeObserver();
    const state = buildGameState(pgn);
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    const onCreatePositionNote = vi.fn();
    const onSaveAnnotations = vi.fn();
    new ChessViewer(container, state, {
      orientation: 'black', showMoves: true, showComments: true, showVariations: true,
    }, { onCreatePositionNote, onSaveAnnotations, initialNodeId });
    const capture = () => container.querySelector<HTMLButtonElement>('[aria-label="Create position note"]')!.click();
    return { container, state, onCreatePositionNote, onSaveAnnotations, capture };
  }
  it('captures effective marks without saving, clearing or sharing mutable records', () => {
    const v = viewer('1. e4 {[%cal Ge2e4][%csl Rd4]} e5', '0');
    dispatchRightMouse(v.container, 'd4', 'mousedown', { ctrlKey: true });
    dispatchRightMouse(v.container, 'd4', 'mouseup', { ctrlKey: true });
    dispatchRightMouse(v.container, 'f7', 'mousedown', { ctrlKey: true, altKey: true });
    dispatchRightMouse(v.container, 'f7', 'mouseup', { ctrlKey: true, altKey: true });
    const sourceBefore = JSON.stringify(v.state.root);
    const marksBefore = v.container.querySelector('.chess-pgn-viewer__annotations')!.innerHTML;
    v.capture();
    const snapshot = v.onCreatePositionNote.mock.calls[0][0];
    expect(snapshot.annotations).toEqual([
      { kind: 'arrow', color: 'green', from: 'e2', to: 'e4' },
      { kind: 'highlight', color: 'orange', square: 'f7' },
    ]);
    expect(snapshot.moveLabel).toBe('1. e4');
    expect(v.onSaveAnnotations).not.toHaveBeenCalled();
    expect(JSON.stringify(v.state.root)).toBe(sourceBefore);
    expect(v.container.querySelector('.chess-pgn-viewer__annotations')!.innerHTML).toBe(marksBefore);
    expect(v.container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-highlight')).toHaveLength(1);
    snapshot.annotations[0].color = 'blue';
    v.capture();
    expect(v.onCreatePositionNote.mock.calls[1][0].annotations[0].color).toBe('green');
    v.container.querySelectorAll<HTMLButtonElement>('.chess-pgn-viewer__move')[1].click();
    expect(snapshot.moveLabel).toBe('1. e4');
  });
  it('captures a variation and original headers and comment', () => {
    const v = viewer('[Event "Study"]\n[White "A"]\n[Black "B"]\n1. e4 e5 2. Nf3 (2. Bc4 {Bishop}) Nc6');
    v.container.querySelector<HTMLButtonElement>('.chess-pgn-viewer__move--variation')!.click();
    v.capture();
    expect(v.onCreatePositionNote.mock.calls[0][0]).toMatchObject({
      orientation: 'black', event: 'Study', white: 'A', black: 'B', moveLabel: '2. Bc4', comment: 'Bishop',
    });
    expect(v.onCreatePositionNote.mock.calls[0][0].fen).toContain('2B1P3');
  });
  it('uses FEN-based move numbering for black to move', () => {
    const v = viewer('[FEN "8/8/8/8/8/2k5/8/K7 b - - 0 17"]\n17... Kd3', '0');
    v.capture();
    expect(v.onCreatePositionNote.mock.calls[0][0].moveLabel).toBe('17... Kd3');
  });
  it.each(['1. e4', '8/8/8/3p4/8/8/8/8 b - - 0 17'])('captures initial or static position %s', pgn => {
    const v = viewer(pgn);
    v.capture();
    expect(v.onCreatePositionNote.mock.calls[0][0].fen).toBe(v.state.root.fen);
    expect(v.onCreatePositionNote.mock.calls[0][0].moveLabel).toBeUndefined();
    if (v.state.mode === 'fen') {
      expect(v.container.querySelector('.chess-pgn-viewer__controls')).toBeNull();
      expect(v.container.querySelector('.chess-pgn-viewer__notation-panel')).toBeNull();
    }
  });
});

describe('viewer events in a separate window', () => {
  it.each((['white', 'black'] as const).flatMap(orientation => [
    { orientation, adopted: false }, { orientation, adopted: true },
  ]))('handles $orientation orientation with adopted=$adopted elements', ({ orientation, adopted }) => {
    installObsidianDomHelpers();
    installResizeObserver();
    const frame = document.createElement('iframe');
    document.body.appendChild(frame);
    try {
      const doc = frame.contentDocument!;
      installObsidianDomHelpers(doc.defaultView!.HTMLElement.prototype);
      const container = (adopted ? document : doc).createElement('div');
      container.dataset.testWidth = '423';
      new ChessViewer(container, buildGameState('1. e4 e5'), {
        orientation, showMoves: true, showComments: true, showVariations: true,
      });
      doc.body.appendChild(doc.adoptNode(container));
      const foreignSquare = container.querySelector('.chess-pgn-viewer__square')!;
      expect(foreignSquare.ownerDocument).toBe(doc);
      expect(foreignSquare instanceof Element).toBe(adopted);
      expect(foreignSquare instanceof doc.defaultView!.Element).toBe(!adopted);

      dispatchRightMouse(container, 'e4', 'mousedown');
      dispatchRightMouse(container, 'e4', 'mouseup');
      expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-highlight')).toHaveLength(1);
      dispatchRightMouse(container, 'e2', 'mousedown');
      dispatchRightMouse(container, 'e4', 'mouseup');
      expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-arrow')).toHaveLength(1);

      dispatchPieceDrag(container, 'e2', 'e4');
      expect(container.querySelector('.chess-pgn-viewer__move.is-active')?.textContent).toBe('1. e4');
      expect(container.querySelectorAll('.chess-pgn-viewer__square')).toHaveLength(64);
    } finally {
      frame.remove();
    }
  });

  it('ignores null, non-element, and unrelated board event targets', () => {
    installObsidianDomHelpers();
    installResizeObserver();
    const container = document.createElement('div');
    container.dataset.testWidth = '423';
    new ChessViewer(container, buildGameState('1. e4'), {
      orientation: 'white', showMoves: true, showComments: true, showVariations: true,
    });
    const board = container.querySelector('.chess-pgn-viewer__board')!;
    const unrelatedSquare = document.createElement('div');
    unrelatedSquare.className = 'chess-pgn-viewer__square';
    unrelatedSquare.dataset.square = 'e4';
    for (const target of [null, document.createTextNode(''), document, unrelatedSquare]) {
      for (const type of ['mousedown', 'mouseup']) {
        const event = new MouseEvent(type, { bubbles: true, button: 2 });
        Object.defineProperty(event, 'target', { value: target });
        board.dispatchEvent(event);
      }
    }
    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-highlight')).toHaveLength(0);
    expect(container.querySelectorAll('.chess-pgn-viewer__annotation--temporary-arrow')).toHaveLength(0);
  });
});
