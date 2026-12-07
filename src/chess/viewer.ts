import {
  boardPiecesFromFen,
  buildNotationRows,
  type BoardAnnotation,
  type BoardPiece,
  type ChessBlockOptions,
  type GameNode,
  type GameState,
  type NotationMove,
  type NotationRow,
  lastMoveSquares,
  nodePath,
} from './block';
import type { SavableBoardAnnotation } from './persistence';
import type { PositionSnapshot } from './snapshot';

const SVG_NS = 'http://www.w3.org/2000/svg';

// Element constructors can differ even after an existing board moves windows.
function isElementTarget(target: EventTarget | null): target is Element {
  return target !== null && 'nodeType' in target && target.nodeType === 1
    && 'closest' in target && typeof target.closest === 'function';
}

interface ViewerState {
  currentNodeId: string;
  geometry: BoardGeometry | null;
}

interface SquareParts {
  element: HTMLDivElement;
  piece: HTMLSpanElement;
}

type TemporaryAnnotationColor = 'green' | 'blue' | 'red' | 'orange';

type TemporaryBoardAnnotation = SavableBoardAnnotation;

export interface SaveBoardAnnotationsRequest {
  nodeId: string;
  annotations: SavableBoardAnnotation[];
}

export interface ChessViewerCallbacks {
  onCreatePositionNote?: (snapshot: PositionSnapshot) => void;
  snapshotUnavailableReason?: string;
  onSaveAnnotations?: (request: SaveBoardAnnotationsRequest) => Promise<void>;
  renderSaveIcon?: (button: HTMLButtonElement) => void;
  initialNodeId?: string;
}

interface PendingTemporaryAnnotation {
  square: string;
  color: TemporaryAnnotationColor;
}

interface PendingPieceDrag {
  pointerId: number;
  from: string;
  sourceEl: HTMLDivElement;
  previewEl: HTMLSpanElement;
}

interface DragNavigationCandidate {
  node: GameNode;
  previousFen: string;
}

interface RemovedSavedAnnotation {
  nodeId: string;
  annotation: BoardAnnotation;
}

export interface SquareMetrics {
  left: number;
  top: number;
  size: number;
  centerX: number;
  centerY: number;
}

export interface BoardGeometry {
  side: number;
  squareSize: number;
  squares: Record<string, SquareMetrics>;
}

export function quantizeBoardSide(width: number): number {
  if (!Number.isFinite(width) || width <= 0) {
    return 0;
  }

  return Math.floor(width / 8) * 8;
}

export function computeBoardGeometry(squareNames: string[], side: number): BoardGeometry {
  const squareSize = side > 0 ? side / 8 : 0;
  const squares: Record<string, SquareMetrics> = {};

  squareNames.forEach((square, index) => {
    const left = (index % 8) * squareSize;
    const top = Math.floor(index / 8) * squareSize;
    squares[square] = {
      left,
      top,
      size: squareSize,
      centerX: left + squareSize / 2,
      centerY: top + squareSize / 2,
    };
  });

  return { side, squareSize, squares };
}

export class ChessViewer {
  private readonly state: ViewerState;
  private readonly rootEl: HTMLDivElement;
  private readonly contentEl: HTMLDivElement;
  private readonly boardPanelEl: HTMLDivElement;
  private readonly boardFrameEl: HTMLDivElement;
  private readonly boardEl: HTMLDivElement;
  private readonly highlightsEl: HTMLDivElement;
  private readonly moveGlyphsEl: HTMLDivElement;
  private readonly arrowsSvg: SVGSVGElement;
  private readonly controlsEl?: HTMLDivElement;
  private readonly notationPanelEl?: HTMLDivElement;
  private readonly prevButton?: HTMLButtonElement;
  private readonly resetButton?: HTMLButtonElement;
  private readonly nextButton?: HTMLButtonElement;
  private readonly saveAnnotationsButton?: HTMLButtonElement;
  private readonly squares = new Map<string, SquareParts>();
  private readonly temporaryAnnotations: TemporaryBoardAnnotation[] = [];
  private readonly removedSavedAnnotations: RemovedSavedAnnotation[] = [];
  private pendingTemporaryAnnotation: PendingTemporaryAnnotation | null = null;
  private pendingPieceDrag: PendingPieceDrag | null = null;
  private readonly resizeObserver?: ResizeObserver;

  constructor(
    private readonly containerEl: HTMLElement,
    private readonly gameState: GameState,
    private readonly options: ChessBlockOptions,
    private readonly callbacks: ChessViewerCallbacks = {},
  ) {
    this.state = {
      currentNodeId: this.resolveInitialNodeId(callbacks.initialNodeId),
      geometry: null,
    };

    this.rootEl = containerEl.createDiv({ cls: 'chess-pgn-viewer' });
    this.contentEl = this.rootEl.createDiv({ cls: 'chess-pgn-viewer__content' });
    this.boardPanelEl = this.contentEl.createDiv({ cls: 'chess-pgn-viewer__board-panel' });
    if (containerEl.dataset.testWidth) {
      this.boardPanelEl.dataset.testWidth = containerEl.dataset.testWidth;
    }
    this.boardFrameEl = this.boardPanelEl.createDiv({ cls: 'chess-pgn-viewer__board-frame' });
    this.boardEl = this.boardFrameEl.createDiv({ cls: 'chess-pgn-viewer__board' });
    this.highlightsEl = this.boardFrameEl.createDiv({ cls: 'chess-pgn-viewer__annotations' });
    this.moveGlyphsEl = this.boardFrameEl.createDiv({ cls: 'chess-pgn-viewer__move-glyphs' });
    this.arrowsSvg = containerEl.ownerDocument.createElementNS(SVG_NS, 'svg');
    this.arrowsSvg.setAttribute('class', 'chess-pgn-viewer__arrows');
    this.boardFrameEl.appendChild(this.arrowsSvg);

    this.buildBoardShell();
    this.bindTemporaryAnnotationEvents();
    this.bindPieceDragEvents();
    if (this.gameState.mode === 'pgn') {
      this.rootEl.tabIndex = 0;
      this.rootEl.addEventListener('keydown', event => this.handleKeyboardNavigation(event));
      this.controlsEl = this.boardPanelEl.createDiv({ cls: 'chess-pgn-viewer__controls' });
      this.notationPanelEl = this.contentEl.createDiv({ cls: 'chess-pgn-viewer__notation-panel' });
      this.prevButton = this.createControlButton('←', () => this.goPrevious());
      this.resetButton = this.createControlButton('•', () => this.navigateToNode('root'));
      this.nextButton = this.createControlButton('→', () => this.goNext());
      if (callbacks.onSaveAnnotations) {
        this.saveAnnotationsButton = this.createControlButton(
          '',
          () => {
            void this.saveTemporaryAnnotations();
          },
          { restoreViewerFocus: false },
        );
        this.saveAnnotationsButton.addClass('chess-pgn-viewer__save-annotations');
        this.saveAnnotationsButton.setAttribute('aria-label', 'Save marks');
        this.saveAnnotationsButton.setAttribute('title', 'Save marks');
        callbacks.renderSaveIcon?.(this.saveAnnotationsButton);
      }
    }

    if (callbacks.onCreatePositionNote) {
      const actions = this.boardPanelEl.createDiv({ cls: 'chess-pgn-viewer__actions' });
      const capture = actions.createEl('button', { text: 'Create position note' });
      capture.setAttribute('aria-label', 'Create position note');
      capture.setAttribute('title', callbacks.snapshotUnavailableReason ?? 'Create position note');
      capture.disabled = Boolean(callbacks.snapshotUnavailableReason);
      capture.addEventListener('click', () => callbacks.onCreatePositionNote?.(this.capturePosition()));
    }

    const availableWidth = this.getAvailableBoardWidth();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(entries => {
        const width = entries[0]?.contentRect.width ?? this.getAvailableBoardWidth();
        this.applyBoardGeometry(width);
      });
      this.resizeObserver.observe(this.boardPanelEl);
    } else {
      this.applyBoardGeometry(availableWidth);
    }

    this.render();
  }

  private render(): void {
    this.rootEl.toggleClass('is-orientation-black', this.options.orientation === 'black');
    this.rootEl.toggleClass('is-mode-fen', this.gameState.mode === 'fen');
    this.renderBoardState();
    this.renderAnnotationState();
    this.renderControlState();
    this.renderNotation();
  }

  private buildBoardShell(): void {
    for (const square of this.orderedSquares()) {
      const squareEl = this.boardEl.createDiv({ cls: 'chess-pgn-viewer__square' });
      squareEl.dataset.square = square;
      squareEl.toggleClass('is-light', this.isLightSquare(square));
      squareEl.toggleClass('is-dark', !squareEl.hasClass('is-light'));

      if (this.isBottomRankSquare(square)) {
        squareEl.createSpan({ cls: 'chess-pgn-viewer__file-label', text: square[0] ?? '' });
      }
      if (this.isRightFileSquare(square)) {
        squareEl.createSpan({ cls: 'chess-pgn-viewer__rank-label', text: square[1] ?? '' });
      }

      const pieceEl = squareEl.createSpan({ cls: 'chess-pgn-viewer__piece' });
      this.squares.set(square, { element: squareEl, piece: pieceEl });
    }
  }

  private renderBoardState(): void {
    const currentNode = this.currentNode();
    const currentFen = currentNode?.fen ?? this.gameState.root.fen;
    const previousFen = this.parentNode(currentNode?.id ?? null)?.fen ?? null;
    const highlightedMove = lastMoveSquares(currentFen, previousFen);
    const pieces = new Map(boardPiecesFromFen(currentFen).map(piece => [piece.square, piece]));

    for (const [square, parts] of this.squares) {
      const piece = pieces.get(square);
      parts.element.toggleClass('is-from', highlightedMove?.from === square);
      parts.element.toggleClass('is-to', highlightedMove?.to === square);
      parts.piece.className = 'chess-pgn-viewer__piece';
      parts.piece.replaceChildren();

      if (!piece) {
        continue;
      }

      parts.piece.classList.add(`is-${piece.color}`);
      parts.piece.appendChild(createPieceSvg(piece));
    }
  }

  private renderAnnotationState(): void {
    this.highlightsEl.replaceChildren();
    this.moveGlyphsEl.replaceChildren();
    this.arrowsSvg.replaceChildren();

    const geometry = this.state.geometry;
    const currentNode = this.currentNode();
    const annotations = this.visibleSavedAnnotations(currentNode);
    if (!geometry || geometry.side === 0) {
      return;
    }

    this.arrowsSvg.setAttribute('viewBox', `0 0 ${geometry.side} ${geometry.side}`);
    this.arrowsSvg.setAttribute('width', String(geometry.side));
    this.arrowsSvg.setAttribute('height', String(geometry.side));

    for (const annotation of annotations) {
      if (annotation.kind === 'highlight') {
        const metrics = geometry.squares[annotation.square];
        if (!metrics) {
          continue;
        }

        const highlight = this.highlightsEl.createDiv({
          cls: `chess-pgn-viewer__annotation chess-pgn-viewer__annotation--highlight is-${annotation.color}`,
        });
        this.applySquareBounds(highlight, metrics);
        continue;
      }

      this.renderArrow(annotation, geometry);
    }

    for (const annotation of this.temporaryAnnotations) {
      if (annotation.kind === 'highlight') {
        const metrics = geometry.squares[annotation.square];
        if (!metrics) {
          continue;
        }

        const highlight = this.highlightsEl.createDiv({
          cls: `chess-pgn-viewer__annotation chess-pgn-viewer__annotation--highlight chess-pgn-viewer__annotation--temporary-highlight is-${annotation.color}`,
        });
        this.applySquareBounds(highlight, metrics);
        continue;
      }

      this.renderArrow(annotation, geometry, 'temporary');
    }

    this.renderMoveGlyph(currentNode, geometry);
  }

  private renderMoveGlyph(currentNode: GameNode | null | undefined, geometry: BoardGeometry): void {
    if (!currentNode?.annotation) {
      return;
    }

    const previousFen = this.parentNode(currentNode.id)?.fen ?? null;
    const destinationSquare = lastMoveSquares(currentNode.fen, previousFen)?.to;
    const metrics = destinationSquare ? geometry.squares[destinationSquare] : null;
    if (!metrics) {
      return;
    }

    const glyph = this.moveGlyphsEl.createDiv({
      cls: `chess-pgn-viewer__move-glyph is-${currentNode.annotation.tone}`,
    });
    glyph.createSpan({ cls: 'chess-pgn-viewer__move-glyph-label', text: currentNode.annotation.glyph });
    this.applySquareBounds(glyph, metrics);
  }

  private renderArrow(
    annotation: Extract<BoardAnnotation | TemporaryBoardAnnotation, { kind: 'arrow' }>,
    geometry: BoardGeometry,
    variant: 'pgn' | 'temporary' = 'pgn',
  ): void {
    const from = geometry.squares[annotation.from];
    const to = geometry.squares[annotation.to];
    if (!from || !to) {
      return;
    }

    const strokeWidth = Math.max(4, Math.round(geometry.squareSize * 0.154));
    const markerSize = Math.max(12, Math.round(geometry.squareSize * 0.42));
    const markerId = `arrowhead-${annotation.color}-${markerSize}`;

    if (!this.arrowsSvg.querySelector(`#${markerId}`)) {
      const defs = this.ensureSvgDefs();
      const marker = this.arrowsSvg.ownerDocument.createElementNS(SVG_NS, 'marker');
      marker.setAttribute('id', markerId);
      marker.setAttribute('markerUnits', 'userSpaceOnUse');
      marker.setAttribute('markerWidth', String(markerSize));
      marker.setAttribute('markerHeight', String(markerSize));
      marker.setAttribute('refX', String(Math.round(markerSize * 0.82)));
      marker.setAttribute('refY', String(markerSize / 2));
      marker.setAttribute('orient', 'auto');

      const path = this.arrowsSvg.ownerDocument.createElementNS(SVG_NS, 'path');
      path.setAttribute(
        'd',
        `M0,0 L${markerSize},${markerSize / 2} L0,${markerSize} L${markerSize * 0.16},${markerSize / 2} Z`,
      );
      path.setAttribute('class', `chess-pgn-viewer__annotation-head is-${annotation.color}`);
      marker.appendChild(path);
      defs.appendChild(marker);
    }

    const line = this.arrowsSvg.ownerDocument.createElementNS(SVG_NS, 'line');
    line.setAttribute(
      'class',
      [
        'chess-pgn-viewer__annotation',
        'chess-pgn-viewer__annotation--arrow',
        variant === 'temporary' ? 'chess-pgn-viewer__annotation--temporary-arrow' : '',
        `is-${annotation.color}`,
      ]
        .filter(Boolean)
        .join(' '),
    );
    line.setAttribute('x1', String(from.centerX));
    line.setAttribute('y1', String(from.centerY));
    line.setAttribute('x2', String(to.centerX));
    line.setAttribute('y2', String(to.centerY));
    line.setAttribute('stroke-width', String(strokeWidth));
    line.setAttribute('marker-end', `url(#${markerId})`);
    this.arrowsSvg.appendChild(line);
  }

  private bindTemporaryAnnotationEvents(): void {
    this.boardEl.addEventListener('contextmenu', event => {
      event.preventDefault();
    });

    this.boardEl.addEventListener('mousedown', event => {
      if (!this.isTemporaryAnnotationMouseEvent(event)) {
        return;
      }

      const square = this.squareFromEvent(event);
      if (!square) {
        return;
      }

      event.preventDefault();
      this.pendingTemporaryAnnotation = {
        square,
        color: this.temporaryAnnotationColor(event),
      };
    });

    this.boardEl.addEventListener('mouseup', event => {
      if (!this.pendingTemporaryAnnotation || !this.isTemporaryAnnotationMouseUpEvent(event)) {
        return;
      }

      const toSquare = this.squareFromEvent(event);
      const pending = this.pendingTemporaryAnnotation;
      this.pendingTemporaryAnnotation = null;
      if (!toSquare) {
        return;
      }

      event.preventDefault();
      if (toSquare === pending.square) {
        this.toggleTemporaryAnnotation({
          kind: 'highlight',
          color: pending.color,
          square: toSquare,
        });
      } else {
        this.toggleTemporaryAnnotation({
          kind: 'arrow',
          color: pending.color,
          from: pending.square,
          to: toSquare,
        });
      }
    });
  }

  private isTemporaryAnnotationMouseEvent(event: MouseEvent): boolean {
    return event.button === 2 || (event.button === 0 && event.ctrlKey);
  }

  private isTemporaryAnnotationMouseUpEvent(event: MouseEvent): boolean {
    return event.button === 2 || event.button === 0;
  }

  private squareFromEvent(event: MouseEvent): string | null {
    const target = isElementTarget(event.target) ? event.target : null;
    const squareEl = target?.closest<HTMLElement>('.chess-pgn-viewer__square');
    return squareEl && this.boardEl.contains(squareEl) ? squareEl.dataset.square ?? null : null;
  }

  private squareFromPointerEvent(event: PointerEvent): string | null {
    const squareFromTarget = this.squareFromEvent(event);
    if (squareFromTarget) {
      return squareFromTarget;
    }

    const geometry = this.state.geometry;
    if (!geometry || geometry.side === 0) {
      return null;
    }

    const rect = this.boardEl.getBoundingClientRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    if (x < 0 || y < 0 || x >= geometry.side || y >= geometry.side) {
      return null;
    }

    const fileIndex = Math.floor(x / geometry.squareSize);
    const rankIndex = Math.floor(y / geometry.squareSize);
    return [...this.squares.keys()][rankIndex * 8 + fileIndex] ?? null;
  }

  private bindPieceDragEvents(): void {
    this.boardEl.addEventListener('pointerdown', event => {
      if (!this.isPieceDragStartEvent(event)) {
        return;
      }

      const from = this.squareFromPointerEvent(event);
      if (!from || !this.pieceOnSquare(from)) {
        return;
      }

      const source = this.squares.get(from);
      if (!source) {
        return;
      }

      event.preventDefault();
      this.pendingPieceDrag = {
        pointerId: event.pointerId,
        from,
        sourceEl: source.element,
        previewEl: this.createPieceDragPreview(source.piece),
      };
      source.element.classList.add('is-piece-drag-source');
      this.rootEl.classList.add('is-piece-dragging');
      this.movePieceDragPreview(event);
      this.boardEl.setPointerCapture?.(event.pointerId);
    });

    this.boardEl.addEventListener('pointermove', event => {
      if (!this.pendingPieceDrag || this.pendingPieceDrag.pointerId !== event.pointerId) {
        return;
      }

      event.preventDefault();
      this.movePieceDragPreview(event);
    });

    this.boardEl.addEventListener('pointerup', event => {
      if (!this.pendingPieceDrag || this.pendingPieceDrag.pointerId !== event.pointerId) {
        return;
      }

      event.preventDefault();
      const from = this.pendingPieceDrag.from;
      const to = this.squareFromPointerEvent(event);
      const targetNode = to ? this.findDragNavigationTarget(from, to) : null;
      this.clearPendingPieceDrag();
      this.boardEl.releasePointerCapture?.(event.pointerId);

      if (targetNode) {
        this.navigateToNode(targetNode.id);
      }
    });

    this.boardEl.addEventListener('pointercancel', event => {
      if (!this.pendingPieceDrag || this.pendingPieceDrag.pointerId !== event.pointerId) {
        return;
      }

      this.clearPendingPieceDrag();
      this.boardEl.releasePointerCapture?.(event.pointerId);
    });
  }

  private isPieceDragStartEvent(event: PointerEvent): boolean {
    return (
      this.gameState.mode === 'pgn' &&
      event.isPrimary !== false &&
      event.button === 0 &&
      !event.ctrlKey
    );
  }

  private pieceOnSquare(square: string): BoardPiece | null {
    const currentNode = this.currentNode();
    const currentFen = currentNode?.fen ?? this.gameState.root.fen;
    return boardPiecesFromFen(currentFen).find(piece => piece.square === square) ?? null;
  }

  private createPieceDragPreview(pieceEl: HTMLElement): HTMLSpanElement {
    const preview = this.boardFrameEl.createSpan({ cls: 'chess-pgn-viewer__piece-drag-preview' });
    preview.style.width = pieceEl.style.width;
    preview.style.height = pieceEl.style.height;
    preview.append(...Array.from(pieceEl.childNodes).map(node => node.cloneNode(true)));
    return preview;
  }

  private movePieceDragPreview(event: PointerEvent): void {
    const drag = this.pendingPieceDrag;
    const geometry = this.state.geometry;
    if (!drag || !geometry) {
      return;
    }

    const rect = this.boardFrameEl.getBoundingClientRect();
    const offset = geometry.squareSize / 2;
    drag.previewEl.style.transform = `translate(${event.clientX - rect.left - offset}px, ${event.clientY - rect.top - offset}px)`;
  }

  private clearPendingPieceDrag(): void {
    if (!this.pendingPieceDrag) {
      return;
    }

    this.pendingPieceDrag.sourceEl.classList.remove('is-piece-drag-source');
    this.pendingPieceDrag.previewEl.remove();
    this.pendingPieceDrag = null;
    this.rootEl.classList.remove('is-piece-dragging');
  }

  private findDragNavigationTarget(from: string, to: string): GameNode | null {
    if (from === to) {
      return null;
    }

    const currentNode = this.currentNode();
    const currentFen = currentNode?.fen ?? this.gameState.root.fen;
    const candidates = this.dragNavigationCandidates(currentNode, currentFen);

    return candidates.find(candidate => {
      const moveSquares = lastMoveSquares(candidate.node.fen, candidate.previousFen);
      return moveSquares?.from === from && moveSquares.to === to;
    })?.node ?? null;
  }

  private dragNavigationCandidates(currentNode: GameNode | undefined, currentFen: string): DragNavigationCandidate[] {
    const currentPositionKey = playablePositionKey(currentFen);
    const candidates: DragNavigationCandidate[] = [];
    const candidateIds = new Set<string>();
    const mainlineCandidate =
      currentNode?.children[0] ?? (this.state.currentNodeId === 'root' ? this.gameState.root.children[0] : null);

    if (mainlineCandidate) {
      this.addUniqueDragCandidate(candidates, candidateIds, mainlineCandidate, currentFen);
      mainlineCandidate.variations.forEach(candidate =>
        this.addUniqueDragCandidate(candidates, candidateIds, candidate, currentFen),
      );
    }

    if (currentNode) {
      const currentParent = this.pgnParentNode(currentNode.id);
      const currentParentFen = currentParent?.fen ?? this.gameState.root.fen;
      currentNode.variations.forEach(candidate =>
        this.addUniqueDragCandidate(candidates, candidateIds, candidate, currentParentFen),
      );
    }

    for (const candidate of this.gameState.nodeIndex.values()) {
      if (candidate.id === 'root') {
        continue;
      }

      const parent = this.pgnParentNode(candidate.id);
      const parentFen = parent?.fen ?? this.gameState.root.fen;
      if (playablePositionKey(parentFen) === currentPositionKey) {
        this.addUniqueDragCandidate(candidates, candidateIds, candidate, parentFen);
      }
    }

    return candidates;
  }

  private addUniqueDragCandidate(
    candidates: DragNavigationCandidate[],
    candidateIds: Set<string>,
    node: GameNode,
    previousFen: string,
  ): void {
    if (candidateIds.has(node.id)) {
      return;
    }

    candidates.push({ node, previousFen });
    candidateIds.add(node.id);
  }

  private temporaryAnnotationColor(event: MouseEvent): TemporaryAnnotationColor {
    if (event.ctrlKey && (event.altKey || event.metaKey)) {
      return 'orange';
    }

    if (event.ctrlKey) {
      return 'red';
    }

    if (event.metaKey || event.altKey) {
      return 'blue';
    }

    return 'green';
  }

  private toggleTemporaryAnnotation(annotation: TemporaryBoardAnnotation): void {
    const temporaryIndex = this.temporaryAnnotations.findIndex(existing => this.sameBoardAnnotation(existing, annotation));
    if (temporaryIndex >= 0) {
      this.temporaryAnnotations.splice(temporaryIndex, 1);
      this.renderAnnotationState();
      this.renderControlState();
      return;
    }

    const removedIndex = this.removedSavedAnnotations.findIndex(
      removed => removed.nodeId === this.state.currentNodeId && this.sameBoardAnnotation(removed.annotation, annotation),
    );
    if (removedIndex >= 0) {
      this.removedSavedAnnotations.splice(removedIndex, 1);
      this.renderAnnotationState();
      this.renderControlState();
      return;
    }

    const currentNode = this.currentNode();
    const savedAnnotation = currentNode?.annotations.find(existing => this.sameBoardAnnotation(existing, annotation));
    if (savedAnnotation) {
      this.removedSavedAnnotations.push({
        nodeId: this.state.currentNodeId,
        annotation: savedAnnotation,
      });
      this.renderAnnotationState();
      this.renderControlState();
      return;
    }

    this.temporaryAnnotations.push(annotation);
    this.renderAnnotationState();
    this.renderControlState();
  }

  private sameBoardAnnotation(left: BoardAnnotation | TemporaryBoardAnnotation, right: BoardAnnotation | TemporaryBoardAnnotation): boolean {
    if (left.kind !== right.kind || left.color !== right.color) {
      return false;
    }

    if (left.kind === 'highlight' && right.kind === 'highlight') {
      return left.square === right.square;
    }

    if (left.kind === 'arrow' && right.kind === 'arrow') {
      return left.from === right.from && left.to === right.to;
    }

    return false;
  }

  private visibleSavedAnnotations(currentNode: GameNode | null | undefined): BoardAnnotation[] {
    if (!currentNode) {
      return [];
    }

    return currentNode.annotations.filter(
      annotation =>
        !this.removedSavedAnnotations.some(
          removed => removed.nodeId === currentNode.id && this.sameBoardAnnotation(removed.annotation, annotation),
        ),
    );
  }

  private hasPendingAnnotationChanges(): boolean {
    return this.temporaryAnnotations.length > 0 || this.removedSavedAnnotations.some(removed => removed.nodeId === this.state.currentNodeId);
  }

  private renderControlState(): void {
    if (!this.prevButton || !this.resetButton || !this.nextButton) {
      return;
    }

    const path = nodePath(this.gameState.root, this.state.currentNodeId);
    const canGoBack = path.length > 1;
    const currentNode = this.currentNode();
    const canGoForward = Boolean(
      currentNode?.children[0] ?? (this.state.currentNodeId === 'root' ? this.gameState.root.children[0] : null),
    );

    this.prevButton.disabled = !canGoBack;
    this.resetButton.disabled = this.state.currentNodeId === 'root';
    this.nextButton.disabled = !canGoForward;
    if (this.saveAnnotationsButton) {
      this.saveAnnotationsButton.disabled = this.state.currentNodeId === 'root' || !this.hasPendingAnnotationChanges();
    }
  }

  private async saveTemporaryAnnotations(): Promise<void> {
    if (!this.callbacks.onSaveAnnotations || this.state.currentNodeId === 'root' || !this.hasPendingAnnotationChanges()) {
      return;
    }

    this.saveAnnotationsButton?.setAttribute('aria-busy', 'true');
    this.saveAnnotationsButton?.setAttribute('disabled', 'true');
    try {
      await this.callbacks.onSaveAnnotations({
        nodeId: this.state.currentNodeId,
        annotations: [
          ...this.visibleSavedAnnotations(this.currentNode()).map(annotation => ({ ...annotation })),
          ...this.temporaryAnnotations.map(annotation => ({ ...annotation })),
        ],
      });
      this.temporaryAnnotations.length = 0;
      this.clearRemovedSavedAnnotationsForCurrentNode();
      this.renderAnnotationState();
    } finally {
      this.saveAnnotationsButton?.removeAttribute('aria-busy');
      this.renderControlState();
    }
  }

  private clearRemovedSavedAnnotationsForCurrentNode(): void {
    for (let index = this.removedSavedAnnotations.length - 1; index >= 0; index--) {
      if (this.removedSavedAnnotations[index]?.nodeId === this.state.currentNodeId) {
        this.removedSavedAnnotations.splice(index, 1);
      }
    }
  }

  private renderNotation(): void {
    if (!this.notationPanelEl) {
      return;
    }

    const scrollTop = this.notationPanelEl.scrollTop;
    const scrollLeft = this.notationPanelEl.scrollLeft;
    this.notationPanelEl.empty();

    const title = this.displayHeaderValue(this.gameState.headers.Event);
    const players = [this.displayHeaderValue(this.gameState.headers.White), this.displayHeaderValue(this.gameState.headers.Black)]
      .filter((value): value is string => Boolean(value));

    if (title || players.length > 0) {
      const metaEl = this.notationPanelEl.createDiv({ cls: 'chess-pgn-viewer__meta' });
      if (title) {
        metaEl.createDiv({ cls: 'chess-pgn-viewer__title', text: title });
      }

      if (players.length > 0) {
        metaEl.createDiv({
          cls: 'chess-pgn-viewer__summary',
          text: players.join(' vs '),
        });
      }
    }

    if (!this.options.showMoves) {
      return;
    }

    const movesEl = this.notationPanelEl.createDiv({ cls: 'chess-pgn-viewer__moves' });
    for (const row of buildNotationRows(this.gameState.root)) {
      this.renderNotationRow(movesEl, row);
    }

    this.notationPanelEl.scrollTop = scrollTop;
    this.notationPanelEl.scrollLeft = scrollLeft;
    this.syncActiveMoveVisibility();
  }

  private displayHeaderValue(value: string | undefined): string | null {
    const normalized = value?.trim();
    if (!normalized || normalized === '?') {
      return null;
    }

    return normalized;
  }

  private syncActiveMoveVisibility(): void {
    if (!this.notationPanelEl) {
      return;
    }

    const activeMove = this.notationPanelEl.querySelector<HTMLElement>('.chess-pgn-viewer__move.is-active');
    if (!activeMove) {
      return;
    }

    const padding = 12;
    const panelRect = this.notationPanelEl.getBoundingClientRect();
    const moveRect = activeMove.getBoundingClientRect();
    const visibleTop = panelRect.top + padding;
    const visibleBottom = panelRect.bottom - padding;

    if (moveRect.top < visibleTop) {
      this.notationPanelEl.scrollTop += moveRect.top - visibleTop;
      return;
    }

    if (moveRect.bottom > visibleBottom) {
      this.notationPanelEl.scrollTop += moveRect.bottom - visibleBottom;
    }
  }

  private renderNotationRow(hostEl: HTMLElement, row: NotationRow): void {
    const blockEl = hostEl.createDiv({ cls: 'chess-pgn-viewer__notation-block' });
    const rowEl = blockEl.createDiv({ cls: 'chess-pgn-viewer__notation-row' });
    rowEl.createDiv({ cls: 'chess-pgn-viewer__move-number', text: `${row.moveNumber}.` });

    const whiteCell = rowEl.createDiv({ cls: 'chess-pgn-viewer__move-cell is-white' });
    const blackCell = rowEl.createDiv({ cls: 'chess-pgn-viewer__move-cell is-black' });
    this.renderMoveCell(whiteCell, row.white);
    this.renderMoveCell(blackCell, row.black);

    if (this.options.showComments) {
      for (const move of [row.white, row.black]) {
        if (!move?.comment) {
          continue;
        }

        blockEl.createDiv({
          cls: 'chess-pgn-viewer__notation-comment',
          text: move.comment,
        });
      }
    }

    if (this.options.showVariations && row.variations.length > 0) {
      const variationsEl = blockEl.createDiv({ cls: 'chess-pgn-viewer__variation-list' });
      for (const variation of row.variations) {
        const lineEl = variationsEl.createDiv({ cls: 'chess-pgn-viewer__variation-line' });
        lineEl.createSpan({ cls: 'chess-pgn-viewer__variation-bracket', text: '(' });

        variation.moves.forEach((move, index) => {
          this.createMoveButton(lineEl, move, 'chess-pgn-viewer__move chess-pgn-viewer__move--variation');
          if (this.options.showComments && move.comment) {
            lineEl.createSpan({
              cls: 'chess-pgn-viewer__variation-comment',
              text: move.comment,
            });
          }
          if (index < variation.moves.length - 1) {
            lineEl.createSpan({ cls: 'chess-pgn-viewer__variation-separator', text: ' ' });
          }
        });

        lineEl.createSpan({ cls: 'chess-pgn-viewer__variation-bracket', text: ')' });
      }
    }
  }

  private renderMoveCell(hostEl: HTMLElement, move: NotationMove | null): void {
    if (!move) {
      hostEl.createSpan({ cls: 'chess-pgn-viewer__move-placeholder', text: '...' });
      return;
    }

    this.createMoveButton(hostEl, move, 'chess-pgn-viewer__move');
  }

  private createMoveButton(hostEl: HTMLElement, move: NotationMove, cls: string): HTMLButtonElement {
    const toneClass = move.annotation ? ` is-${move.annotation.tone}` : '';
    const button = hostEl.createEl('button', {
      cls: `${cls}${toneClass}`,
    });
    button.createSpan({ cls: 'chess-pgn-viewer__move-text', text: move.label });
    button.toggleClass('is-active', this.state.currentNodeId === move.id);
    button.addEventListener('click', () => {
      this.navigateToNode(move.id);
      this.rootEl.focus();
    });
    return button;
  }

  private createControlButton(
    label: string,
    onClick: () => void,
    options: { restoreViewerFocus?: boolean } = {},
  ): HTMLButtonElement {
    const button = this.controlsEl!.createEl('button', {
      cls: 'chess-pgn-viewer__control',
      text: label,
    });
    button.addEventListener('click', () => {
      onClick();
      if (options.restoreViewerFocus !== false) {
        this.rootEl.focus();
      }
    });
    return button;
  }

  private handleKeyboardNavigation(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      this.goPrevious();
      return;
    }

    if (event.key === 'ArrowRight') {
      event.preventDefault();
      this.goNext();
    }
  }

  private currentNode(): GameNode | undefined {
    return this.gameState.nodeIndex.get(this.state.currentNodeId);
  }

  private capturePosition(): PositionSnapshot {
    const node = this.currentNode() ?? this.gameState.root;
    return {
      fen: node.fen,
      orientation: this.options.orientation,
      annotations: [
        ...this.visibleSavedAnnotations(node),
        ...this.temporaryAnnotations,
      ].map(mark => ({ ...mark })),
      event: this.gameState.headers.Event,
      white: this.gameState.headers.White,
      black: this.gameState.headers.Black,
      moveLabel: node.san && node.moveNumber !== null
        ? `${node.moveNumber}${node.color === 'black' ? '...' : '.'} ${node.san}`
        : undefined,
      comment: node.comment ?? undefined,
    };
  }

  private resolveInitialNodeId(initialNodeId: string | undefined): string {
    if (initialNodeId && this.gameState.nodeIndex.has(initialNodeId)) {
      return initialNodeId;
    }

    return this.gameState.currentNodeId;
  }

  private parentNode(nodeId: string | null): GameNode | undefined {
    if (!nodeId || nodeId === 'root') {
      return undefined;
    }

    const path = nodePath(this.gameState.root, nodeId);
    const parentId = path[path.length - 2];
    return parentId ? this.gameState.nodeIndex.get(parentId) : undefined;
  }

  private pgnParentNode(nodeId: string): GameNode | undefined {
    const dotIndex = nodeId.lastIndexOf('.');
    return dotIndex === -1 ? this.gameState.root : this.gameState.nodeIndex.get(nodeId.slice(0, dotIndex));
  }

  private goPrevious(): void {
    const previousVariationPoint = this.previousVariationPoint(this.state.currentNodeId);
    if (previousVariationPoint) {
      this.navigateToNode(previousVariationPoint.id);
      return;
    }

    const path = nodePath(this.gameState.root, this.state.currentNodeId);
    const previousId = path[path.length - 2];
    if (!previousId) {
      return;
    }

    this.navigateToNode(previousId);
  }

  private previousVariationPoint(nodeId: string): GameNode | undefined {
    const anchor = this.variationAnchorNode(this.gameState.root, nodeId);
    return anchor ? this.parentNode(anchor.id) : undefined;
  }

  private variationAnchorNode(node: GameNode, variationNodeId: string): GameNode | undefined {
    if (node.variations.some(variation => variation.id === variationNodeId)) {
      return node;
    }

    for (const child of [...node.children, ...node.variations]) {
      const anchor = this.variationAnchorNode(child, variationNodeId);
      if (anchor) {
        return anchor;
      }
    }

    return undefined;
  }

  private goNext(): void {
    const currentNode = this.currentNode();
    const nextId =
      currentNode?.children[0]?.id ?? (this.state.currentNodeId === 'root' ? this.gameState.root.children[0]?.id : null);
    if (!nextId) {
      return;
    }

    this.navigateToNode(nextId);
  }

  private navigateToNode(nodeId: string): void {
    if (nodeId === this.state.currentNodeId) {
      return;
    }

    this.clearUnsavedAnnotationChangesForCurrentNode();
    this.state.currentNodeId = nodeId;
    this.render();
  }

  private clearUnsavedAnnotationChangesForCurrentNode(): void {
    this.temporaryAnnotations.length = 0;
    this.pendingTemporaryAnnotation = null;
    this.clearRemovedSavedAnnotationsForCurrentNode();
  }

  private applyBoardGeometry(availableWidth: number): void {
    const side = quantizeBoardSide(availableWidth);
    this.state.geometry = computeBoardGeometry([...this.squares.keys()], side);

    this.rootEl.style.setProperty('--board-side', `${side}px`);
    this.boardFrameEl.style.setProperty('--square-size', `${this.state.geometry.squareSize}px`);
    this.boardFrameEl.style.width = `${side}px`;
    this.boardFrameEl.style.height = `${side}px`;
    this.boardEl.style.setProperty('--board-side', `${side}px`);
    this.boardEl.style.setProperty('--square-size', `${this.state.geometry.squareSize}px`);
    this.boardEl.style.width = `${side}px`;
    this.boardEl.style.height = `${side}px`;
    this.highlightsEl.style.width = `${side}px`;
    this.highlightsEl.style.height = `${side}px`;
    this.moveGlyphsEl.style.width = `${side}px`;
    this.moveGlyphsEl.style.height = `${side}px`;
    this.arrowsSvg.style.width = `${side}px`;
    this.arrowsSvg.style.height = `${side}px`;

    this.renderAnnotationState();
  }

  private getAvailableBoardWidth(): number {
    return (
      this.boardPanelEl.clientWidth ||
      Number(this.boardPanelEl.dataset.testWidth ?? this.containerEl.dataset.testWidth ?? 0)
    );
  }

  private orderedSquares(): string[] {
    const squares: string[] = [];
    const files =
      this.options.orientation === 'white'
        ? ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h']
        : ['h', 'g', 'f', 'e', 'd', 'c', 'b', 'a'];
    const ranks = this.options.orientation === 'white' ? [8, 7, 6, 5, 4, 3, 2, 1] : [1, 2, 3, 4, 5, 6, 7, 8];

    for (const rank of ranks) {
      for (const file of files) {
        squares.push(`${file}${rank}`);
      }
    }

    return squares;
  }

  private isLightSquare(square: string): boolean {
    const file = square.charCodeAt(0) - 97;
    const rank = Number(square[1]);
    return (file + rank - 1) % 2 === 1;
  }

  private isBottomRankSquare(square: string): boolean {
    return this.options.orientation === 'white' ? square.endsWith('1') : square.endsWith('8');
  }

  private isRightFileSquare(square: string): boolean {
    return this.options.orientation === 'white' ? square.startsWith('h') : square.startsWith('a');
  }

  private applySquareBounds(el: HTMLElement, metrics: SquareMetrics): void {
    el.style.left = `${metrics.left}px`;
    el.style.top = `${metrics.top}px`;
    el.style.width = `${metrics.size}px`;
    el.style.height = `${metrics.size}px`;
  }

  private ensureSvgDefs(): SVGDefsElement {
    let defs = this.arrowsSvg.querySelector('defs');
    if (!defs) {
      defs = this.arrowsSvg.ownerDocument.createElementNS(SVG_NS, 'defs');
      this.arrowsSvg.appendChild(defs);
    }
    return defs;
  }
}

function createPieceSvg(piece: BoardPiece): SVGSVGElement {
  const doc = new DOMParser().parseFromString(atob(PIECE_SVG_BASE64[piece.color][piece.role]), 'image/svg+xml');
  const svg = doc.documentElement as unknown as SVGSVGElement;
  svg.setAttribute('class', 'chess-pgn-viewer__piece-svg');
  svg.setAttribute('viewBox', '0 0 45 45');
  svg.setAttribute('aria-hidden', 'true');
  return svg;
}

function playablePositionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

const PIECE_SVG_BASE64: Record<BoardPiece['color'], Record<BoardPiece['role'], string>> = {
  white: {
    pawn: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PHBhdGggZD0iTTIyLjUgOWMtMi4yMSAwLTQgMS43OS00IDQgMCAuODkuMjkgMS43MS43OCAyLjM4QzE3LjMzIDE2LjUgMTYgMTguNTkgMTYgMjFjMCAyLjAzLjk0IDMuODQgMi40MSA1LjAzLTMgMS4wNi03LjQxIDUuNTUtNy40MSAxMy40N2gyM2MwLTcuOTItNC40MS0xMi40MS03LjQxLTEzLjQ3IDEuNDctMS4xOSAyLjQxLTMgMi40MS01LjAzIDAtMi40MS0xLjMzLTQuNS0zLjI4LTUuNjIuNDktLjY3Ljc4LTEuNDkuNzgtMi4zOCAwLTIuMjEtMS43OS00LTQtNHoiIGZpbGw9IiNmZmYiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLXdpZHRoPSIxLjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjwvc3ZnPg==',
    knight: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PGcgZmlsbD0ibm9uZSIgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik0yMiAxMGMxMC41IDEgMTYuNSA4IDE2IDI5SDE1YzAtOSAxMC02LjUgOC0yMSIgZmlsbD0iI2ZmZiIvPjxwYXRoIGQ9Ik0yNCAxOGMuMzggMi45MS01LjU1IDcuMzctOCA5LTMgMi0yLjgyIDQuMzQtNSA0LTEuMDQyLS45NCAxLjQxLTMuMDQgMC0zLTEgMCAuMTkgMS4yMy0xIDItMSAwLTQuMDAzIDEtNC00IDAtMiA2LTEyIDYtMTJzMS44OS0xLjkgMi0zLjVjLS43My0uOTk0LS41LTItLjUtMyAxLTEgMyAyLjUgMyAyLjVoMnMuNzgtMS45OTIgMi41LTNjMSAwIDEgMyAxIDMiIGZpbGw9IiNmZmYiLz48cGF0aCBkPSJNOS41IDI1LjVhLjUuNSAwIDEgMS0xIDAgLjUuNSAwIDEgMSAxIDB6bTUuNDMzLTkuNzVhLjUgMS41IDMwIDEgMS0uODY2LS41LjUgMS41IDMwIDEgMSAuODY2LjV6IiBmaWxsPSIjMDAwIi8+PC9nPjwvc3ZnPg==',
    bishop: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PGcgZmlsbD0ibm9uZSIgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxnIGZpbGw9IiNmZmYiIHN0cm9rZS1saW5lY2FwPSJidXR0Ij48cGF0aCBkPSJNOSAzNmMzLjM5LS45NyAxMC4xMS40MyAxMy41LTIgMy4zOSAyLjQzIDEwLjExIDEuMDMgMTMuNSAyIDAgMCAxLjY1LjU0IDMgMi0uNjguOTctMS42NS45OS0zIC41LTMuMzktLjk3LTEwLjExLjQ2LTEzLjUtMS0zLjM5IDEuNDYtMTAuMTEuMDMtMTMuNSAxLTEuMzU0LjQ5LTIuMzIzLjQ3LTMtLjUgMS4zNTQtMS45NCAzLTIgMy0yeiIvPjxwYXRoIGQ9Ik0xNSAzMmMyLjUgMi41IDEyLjUgMi41IDE1IDAgLjUtMS41IDAtMiAwLTIgMC0yLjUtMi41LTQtMi41LTQgNS41LTEuNSA2LTExLjUtNS0xNS41LTExIDQtMTAuNSAxNC01IDE1LjUgMCAwLTIuNSAxLjUtMi41IDQgMCAwLS41LjUgMCAyeiIvPjxwYXRoIGQ9Ik0yNSA4YTIuNSAyLjUgMCAxIDEtNSAwIDIuNSAyLjUgMCAxIDEgNSAweiIvPjwvZz48cGF0aCBkPSJNMTcuNSAyNmgxME0xNSAzMGgxNW0tNy41LTE0LjV2NU0yMCAxOGg1IiBzdHJva2UtbGluZWpvaW49Im1pdGVyIi8+PC9nPjwvc3ZnPg==',
    rook: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PGcgZmlsbD0iI2ZmZiIgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik05IDM5aDI3di0zSDl2M3ptMy0zdi00aDIxdjRIMTJ6bS0xLTIyVjloNHYyaDVWOWg1djJoNVY5aDR2NSIgc3Ryb2tlLWxpbmVjYXA9ImJ1dHQiLz48cGF0aCBkPSJNMzQgMTRsLTMgM0gxNGwtMy0zIi8+PHBhdGggZD0iTTMxIDE3djEyLjVIMTRWMTciIHN0cm9rZS1saW5lY2FwPSJidXR0IiBzdHJva2UtbGluZWpvaW49Im1pdGVyIi8+PHBhdGggZD0iTTMxIDI5LjVsMS41IDIuNWgtMjBsMS41LTIuNSIvPjxwYXRoIGQ9Ik0xMSAxNGgyMyIgZmlsbD0ibm9uZSIgc3Ryb2tlLWxpbmVqb2luPSJtaXRlciIvPjwvZz48L3N2Zz4=',
    queen: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PGcgZmlsbD0iI2ZmZiIgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik04IDEyYTIgMiAwIDEgMS00IDAgMiAyIDAgMSAxIDQgMHptMTYuNS00LjVhMiAyIDAgMSAxLTQgMCAyIDIgMCAxIDEgNCAwek00MSAxMmEyIDIgMCAxIDEtNCAwIDIgMiAwIDEgMSA0IDB6TTE2IDguNWEyIDIgMCAxIDEtNCAwIDIgMiAwIDEgMSA0IDB6TTMzIDlhMiAyIDAgMSAxLTQgMCAyIDIgMCAxIDEgNCAweiIvPjxwYXRoIGQ9Ik05IDI2YzguNS0xLjUgMjEtMS41IDI3IDBsMi0xMi03IDExVjExbC01LjUgMTMuNS0zLTE1LTMgMTUtNS41LTE0VjI1TDcgMTRsMiAxMnoiIHN0cm9rZS1saW5lY2FwPSJidXR0Ii8+PHBhdGggZD0iTTkgMjZjMCAyIDEuNSAyIDIuNSA0IDEgMS41IDEgMSAuNSAzLjUtMS41IDEtMS41IDIuNS0xLjUgMi41LTEuNSAxLjUuNSAyLjUuNSAyLjUgNi41IDEgMTYuNSAxIDIzIDAgMCAwIDEuNS0xIDAtMi41IDAgMCAuNS0xLjUtMS0yLjUtLjUtMi41LS41LTIgLjUtMy41IDEtMiAyLjUtMiAyLjUtNC04LjUtMS41LTE4LjUtMS41LTI3IDB6IiBzdHJva2UtbGluZWNhcD0iYnV0dCIvPjxwYXRoIGQ9Ik0xMS41IDMwYzMuNS0xIDE4LjUtMSAyMiAwTTEyIDMzLjVjNi0xIDE1LTEgMjEgMCIgZmlsbD0ibm9uZSIvPjwvZz48L3N2Zz4=',
    king: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PGcgZmlsbD0ibm9uZSIgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik0yMi41IDExLjYzVjZNMjAgOGg1IiBzdHJva2UtbGluZWpvaW49Im1pdGVyIi8+PHBhdGggZD0iTTIyLjUgMjVzNC41LTcuNSAzLTEwLjVjMCAwLTEtMi41LTMtMi41cy0zIDIuNS0zIDIuNWMtMS41IDMgMyAxMC41IDMgMTAuNSIgZmlsbD0iI2ZmZiIgc3Ryb2tlLWxpbmVjYXA9ImJ1dHQiIHN0cm9rZS1saW5lam9pbj0ibWl0ZXIiLz48cGF0aCBkPSJNMTEuNSAzN2M1LjUgMy41IDE1LjUgMy41IDIxIDB2LTdzOS00LjUgNi0xMC41Yy00LTYuNS0xMy41LTMuNS0xNiA0VjI3di0zLjVjLTMuNS03LjUtMTMtMTAuNS0xNi00LTMgNiA1IDEwIDUgMTBWMzd6IiBmaWxsPSIjZmZmIi8+PHBhdGggZD0iTTExLjUgMzBjNS41LTMgMTUuNS0zIDIxIDBtLTIxIDMuNWM1LjUtMyAxNS41LTMgMjEgMG0tMjEgMy41YzUuNS0zIDE1LjUtMyAyMSAwIi8+PC9nPjwvc3ZnPg==',
  },
  black: {
    pawn: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PHBhdGggZD0iTTIyLjUgOWMtMi4yMSAwLTQgMS43OS00IDQgMCAuODkuMjkgMS43MS43OCAyLjM4QzE3LjMzIDE2LjUgMTYgMTguNTkgMTYgMjFjMCAyLjAzLjk0IDMuODQgMi40MSA1LjAzLTMgMS4wNi03LjQxIDUuNTUtNy40MSAxMy40N2gyM2MwLTcuOTItNC40MS0xMi40MS03LjQxLTEzLjQ3IDEuNDctMS4xOSAyLjQxLTMgMi40MS01LjAzIDAtMi40MS0xLjMzLTQuNS0zLjI4LTUuNjIuNDktLjY3Ljc4LTEuNDkuNzgtMi4zOCAwLTIuMjEtMS43OS00LTQtNHoiIHN0cm9rZT0iIzAwMCIgc3Ryb2tlLXdpZHRoPSIxLjUiIHN0cm9rZS1saW5lY2FwPSJyb3VuZCIvPjwvc3ZnPg==',
    knight: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PGcgZmlsbD0ibm9uZSIgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik0yMiAxMGMxMC41IDEgMTYuNSA4IDE2IDI5SDE1YzAtOSAxMC02LjUgOC0yMSIgZmlsbD0iIzAwMCIvPjxwYXRoIGQ9Ik0yNCAxOGMuMzggMi45MS01LjU1IDcuMzctOCA5LTMgMi0yLjgyIDQuMzQtNSA0LTEuMDQyLS45NCAxLjQxLTMuMDQgMC0zLTEgMCAuMTkgMS4yMy0xIDItMSAwLTQuMDAzIDEtNC00IDAtMiA2LTEyIDYtMTJzMS44OS0xLjkgMi0zLjVjLS43My0uOTk0LS41LTItLjUtMyAxLTEgMyAyLjUgMyAyLjVoMnMuNzgtMS45OTIgMi41LTNjMSAwIDEgMyAxIDMiIGZpbGw9IiMwMDAiLz48cGF0aCBkPSJNOS41IDI1LjVhLjUuNSAwIDEgMS0xIDAgLjUuNSAwIDEgMSAxIDB6bTUuNDMzLTkuNzVhLjUgMS41IDMwIDEgMS0uODY2LS41LjUgMS41IDMwIDEgMSAuODY2LjV6IiBmaWxsPSIjZWNlY2VjIiBzdHJva2U9IiNlY2VjZWMiLz48cGF0aCBkPSJNMjQuNTUgMTAuNGwtLjQ1IDEuNDUuNS4xNWMzLjE1IDEgNS42NSAyLjQ5IDcuOSA2Ljc1UzM1Ljc1IDI5LjA2IDM1LjI1IDM5bC0uMDUuNWgyLjI1bC4wNS0uNWMuNS0xMC4wNi0uODgtMTYuODUtMy4yNS0yMS4zNC0yLjM3LTQuNDktNS43OS02LjY0LTkuMTktNy4xNmwtLjUxLS4xeiIgZmlsbD0iI2VjZWNlYyIgc3Ryb2tlPSJub25lIi8+PC9nPjwvc3ZnPg==',
    bishop: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PGcgZmlsbD0ibm9uZSIgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxnIGZpbGw9IiMwMDAiIHN0cm9rZS1saW5lY2FwPSJidXR0Ij48cGF0aCBkPSJNOSAzNmMzLjM5LS45NyAxMC4xMS40MyAxMy41LTIgMy4zOSAyLjQzIDEwLjExIDEuMDMgMTMuNSAyIDAgMCAxLjY1LjU0IDMgMi0uNjguOTctMS42NS45OS0zIC41LTMuMzktLjk3LTEwLjExLjQ2LTEzLjUtMS0zLjM5IDEuNDYtMTAuMTEuMDMtMTMuNSAxLTEuMzU0LjQ5LTIuMzIzLjQ3LTMtLjUgMS4zNTQtMS45NCAzLTIgMy0yeiIvPjxwYXRoIGQ9Ik0xNSAzMmMyLjUgMi41IDEyLjUgMi41IDE1IDAgLjUtMS41IDAtMiAwLTIgMC0yLjUtMi41LTQtMi41LTQgNS41LTEuNSA2LTExLjUtNS0xNS41LTExIDQtMTAuNSAxNC01IDE1LjUgMCAwLTIuNSAxLjUtMi41IDQgMCAwLS41LjUgMCAyeiIvPjxwYXRoIGQ9Ik0yNSA4YTIuNSAyLjUgMCAxIDEtNSAwIDIuNSAyLjUgMCAxIDEgNSAweiIvPjwvZz48cGF0aCBkPSJNMTcuNSAyNmgxME0xNSAzMGgxNW0tNy41LTE0LjV2NU0yMCAxOGg1IiBzdHJva2U9IiNlY2VjZWMiIHN0cm9rZS1saW5lam9pbj0ibWl0ZXIiLz48L2c+PC9zdmc+',
    rook: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PGcgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik05IDM5aDI3di0zSDl2M3ptMy41LTdsMS41LTIuNWgxN2wxLjUgMi41aC0yMHptLS41IDR2LTRoMjF2NEgxMnoiIHN0cm9rZS1saW5lY2FwPSJidXR0Ii8+PHBhdGggZD0iTTE0IDI5LjV2LTEzaDE3djEzSDE0eiIgc3Ryb2tlLWxpbmVjYXA9ImJ1dHQiIHN0cm9rZS1saW5lam9pbj0ibWl0ZXIiLz48cGF0aCBkPSJNMTQgMTYuNUwxMSAxNGgyM2wtMyAyLjVIMTR6TTExIDE0VjloNHYyaDVWOWg1djJoNVY5aDR2NUgxMXoiIHN0cm9rZS1saW5lY2FwPSJidXR0Ii8+PHBhdGggZD0iTTEyIDM1LjVoMjFtLTIwLTRoMTltLTE4LTJoMTdtLTE3LTEzaDE3TTExIDE0aDIzIiBmaWxsPSJub25lIiBzdHJva2U9IiNlY2VjZWMiIHN0cm9rZS13aWR0aD0iMSIgc3Ryb2tlLWxpbmVqb2luPSJtaXRlciIvPjwvZz48L3N2Zz4=',
    queen: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PGcgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxnIHN0cm9rZT0ibm9uZSI+PGNpcmNsZSBjeD0iNiIgY3k9IjEyIiByPSIyLjc1Ii8+PGNpcmNsZSBjeD0iMTQiIGN5PSI5IiByPSIyLjc1Ii8+PGNpcmNsZSBjeD0iMjIuNSIgY3k9IjgiIHI9IjIuNzUiLz48Y2lyY2xlIGN4PSIzMSIgY3k9IjkiIHI9IjIuNzUiLz48Y2lyY2xlIGN4PSIzOSIgY3k9IjEyIiByPSIyLjc1Ii8+PC9nPjxwYXRoIGQ9Ik05IDI2YzguNS0xLjUgMjEtMS41IDI3IDBsMi41LTEyLjVMMzEgMjVsLS4zLTE0LjEtNS4yIDEzLjYtMy0xNC41LTMgMTQuNS01LjItMTMuNkwxNCAyNSA2LjUgMTMuNSA5IDI2eiIgc3Ryb2tlLWxpbmVjYXA9ImJ1dHQiLz48cGF0aCBkPSJNOSAyNmMwIDIgMS41IDIgMi41IDQgMSAxLjUgMSAxIC41IDMuNS0xLjUgMS0xLjUgMi41LTEuNSAyLjUtMS41IDEuNS41IDIuNS41IDIuNSA2LjUgMSAxNi41IDEgMjMgMCAwIDAgMS41LTEgMC0yLjUgMCAwIC41LTEuNS0xLTIuNS0uNS0yLjUtLjUtMiAuNS0zLjUgMS0yIDIuNS0yIDIuNS00LTguNS0xLjUtMTguNS0xLjUtMjcgMHoiIHN0cm9rZS1saW5lY2FwPSJidXR0Ii8+PHBhdGggZD0iTTExIDM4LjVhMzUgMzUgMSAwIDAgMjMgMCIgZmlsbD0ibm9uZSIgc3Ryb2tlLWxpbmVjYXA9ImJ1dHQiLz48cGF0aCBkPSJNMTEgMjlhMzUgMzUgMSAwIDEgMjMgMG0tMjEuNSAyLjVoMjBtLTIxIDNhMzUgMzUgMSAwIDAgMjIgMG0tMjMgM2EzNSAzNSAxIDAgMCAyNCAwIiBmaWxsPSJub25lIiBzdHJva2U9IiNlY2VjZWMiLz48L2c+PC9zdmc+',
    king: 'PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI0NSIgaGVpZ2h0PSI0NSI+PGcgZmlsbD0ibm9uZSIgZmlsbC1ydWxlPSJldmVub2RkIiBzdHJva2U9IiMwMDAiIHN0cm9rZS13aWR0aD0iMS41IiBzdHJva2UtbGluZWNhcD0icm91bmQiIHN0cm9rZS1saW5lam9pbj0icm91bmQiPjxwYXRoIGQ9Ik0yMi41IDExLjYzVjYiIHN0cm9rZS1saW5lam9pbj0ibWl0ZXIiLz48cGF0aCBkPSJNMjIuNSAyNXM0LjUtNy41IDMtMTAuNWMwIDAtMS0yLjUtMy0yLjVzLTMgMi41LTMgMi41Yy0xLjUgMyAzIDEwLjUgMyAxMC41IiBmaWxsPSIjMDAwIiBzdHJva2UtbGluZWNhcD0iYnV0dCIgc3Ryb2tlLWxpbmVqb2luPSJtaXRlciIvPjxwYXRoIGQ9Ik0xMS41IDM3YzUuNSAzLjUgMTUuNSAzLjUgMjEgMHYtN3M5LTQuNSA2LTEwLjVjLTQtNi41LTEzLjUtMy41LTE2IDRWMjd2LTMuNWMtMy41LTcuNS0xMy0xMC41LTE2LTQtMyA2IDUgMTAgNSAxMFYzN3oiIGZpbGw9IiMwMDAiLz48cGF0aCBkPSJNMjAgOGg1IiBzdHJva2UtbGluZWpvaW49Im1pdGVyIi8+PHBhdGggZD0iTTMyIDI5LjVzOC41LTQgNi4wMy05LjY1QzM0LjE1IDE0IDI1IDE4IDIyLjUgMjQuNWwuMDEgMi4xLS4wMS0yLjFDMjAgMTggOS45MDYgMTQgNi45OTcgMTkuODVjLTIuNDk3IDUuNjUgNC44NTMgOSA0Ljg1MyA5IiBzdHJva2U9IiNlY2VjZWMiLz48cGF0aCBkPSJNMTEuNSAzMGM1LjUtMyAxNS41LTMgMjEgMG0tMjEgMy41YzUuNS0zIDE1LjUtMyAyMSAwbS0yMSAzLjVjNS41LTMgMTUuNS0zIDIxIDAiIHN0cm9rZT0iI2VjZWNlYyIvPjwvZz48L3N2Zz4=',
  },
};
