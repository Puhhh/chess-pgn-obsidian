# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased]

No unreleased changes yet.

## [0.2.1] - 2026-12-07

### Fixed

- Recognize board event targets from separate Obsidian windows so right-click marks and drag-to-move navigation use the correct squares.
- Restore full TypeScript checking by removing unused compiler options, declaring the release-audit module's input/output types, and correcting the malformed audit test fixture.

### Changed

- Add `npm run typecheck` as a required release workflow check.
- Update the Node setup action to its Node.js 24 runtime and declare the Vitest configuration as an ES module to avoid runtime/configuration warnings.

## [0.2.0] - 2026-12-07

### Added

- Create independent position notes beside the source note from PGN or static FEN boards, with a name dialog and opening in a new tab.
- Preserve orientation, all visible saved and temporary arrows/square marks, available game and move context, comments, and a source-note link without changing the original note.
- Support validated static FEN annotations, including lossless orange marks. Invalid names, existing files, oversized blocks, and creation/opening errors are handled without overwriting files or silently dropping marks.

## [0.1.21] - 2026-12-06

### Added

- Added optional development support links; all plugin features remain free.

### Security

- Updated development dependencies to resolve current security advisories without changing the plugin runtime or release audit gates.

## [0.1.20] - 2026-08-29

### Added

- Added a `startMove` chess block option for opening a full PGN at a specific mainline move.

### Fixed

- Correctly numbered moves in PGN games that start from a FEN position with a non-default move number or Black to move.

### Security

- Updated the development dependency lockfile to resolve current high-severity release-toolchain advisories.

## [0.1.19] - 2026-07-27

### Fixed

- Allowed static FEN blocks to render syntactically valid positions that are not legal chess positions, including positions without kings.

### Security

- Updated development-tool dependencies following release audit findings.
- Added a temporary fail-closed release-audit exception for `GHSA-mh99-v99m-4gvg` affecting only development-tool copies of `brace-expansion` versions `1.1.16` and `2.1.2`; the exception expires on 2026-08-10, while the production dependency audit remains strict.

## [0.1.18] - 2026-06-17

### Changed

- Refreshed the README screenshot assets.

## [0.1.17] - 2026-06-17

### Fixed

- Corrected board square colors so `a1` renders as a dark square in both orientations.

## [0.1.16] - 2026-06-17

### Security

- Tightened the release toolchain dependency audit gate from critical to high severity.

## [0.1.15] - 2026-06-15

### Changed

- Refreshed the build/test toolchain to patched versions.

### Security

- Added release-time dependency audit checks for production dependencies and the release toolchain.
- Rejected oversized chess blocks and very large PGN game trees before they can stall Obsidian rendering.

## [0.1.14] - 2026-06-03

### Added

- Added keyboard navigation with left and right arrow keys for PGN games.

### Fixed

- Kept arrow-key navigation active after clicking move controls or sideline moves.

## [0.1.13] - 2026-06-03

### Fixed

- Fixed backward navigation from the first sideline move so it returns to the branch point instead of the replaced mainline move.

## [0.1.12] - 2026-06-03

### Added

- Added drag-to-move navigation from the board for recorded PGN moves.

### Fixed

- Fixed drag-to-move navigation so matching mainline and variation moves can be selected from the board.

## [0.1.11] - 2026-06-02

### Changed

- Added GitHub artifact attestations for release assets.

## [0.1.10] - 2026-06-02

### Fixed

- Accepted unknown PGN date placeholders such as `[Date "????.??.??"]` without treating them as invalid move text.

## [0.1.9] - 2026-06-01

### Added

- Added saving board circles and arrows back into PGN comments.

### Fixed

- Matched lichess toggling for saved board circles and arrows.
- Preserved the active move after saving board annotations.
- Cleared unsaved board marks when navigating to another move.

## [0.1.8] - 2026-06-01

### Added

- Added temporary lichess-style board circles and arrows with right-click color modifiers.

## [0.1.7] - 2026-05-30

### Fixed

- Removed the empty notation area from static FEN blocks so they render as board-only views.
- Updated the FEN screenshot to show the board-only layout.

## [0.1.6] - 2026-05-30

### Added

- Added static FEN position rendering for `fen:`, standalone `[FEN "..."]`, and raw FEN chess blocks.
- Added README screenshots for PGN and FEN block examples.

## [0.1.5] - 2026-05-29

### Added

- Added lichess-style board badges for move annotation glyphs on the active move.

## [0.1.4] - 2026-05-28

### Changed

- Restyled the notation panel move list to more closely match the lichess column analysis layout.

## [0.1.3] - 2026-05-28

### Changed

- Restyled the notation panel to use the obsidian-chess-study grid-style move list.

## [0.1.2] - 2026-05-28

### Changed

- Replaced the custom chess piece artwork with Chessground cburnett piece assets.
- Updated the project license metadata from MIT to GPL-3.0-or-later.

## [0.1.1] - 2026-04-29

### Added

- Added project ESLint setup with `eslint-plugin-obsidianmd`, flat config.

### Changed

- Updated release metadata and package manifests for version `0.1.1`.

### Fixed

- Removed the unnecessary `async` modifier from `onload`.
- Removed the unused `Game` type import from the PGN parser module.

## [0.1.0] - 2026-04-29

### Added

- Initial public release of Chess PGN Viewer for Obsidian.
- Interactive rendering for `chess` code blocks with move navigation and board reset controls.
- PGN parsing with support for comments, nested variations, move annotation glyphs, `%csl` square highlights, and `%cal` arrows.
- README screenshots, MIT license, and release-ready plugin metadata.

### Changed

- Refined the notation panel into a compact study-style layout.
- Updated release metadata so the published plugin description and GitHub release tag match `0.1.0`.

### Fixed

- Prevented next-move navigation from advancing past the end of a line.
- Fixed notation text truncation and wrapping issues for long SAN labels, `1...` prefixes, and variation rows.
- Removed repository-local Obsidian cache artifacts from version control.
