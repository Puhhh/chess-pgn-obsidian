import type { SpawnSyncReturns } from 'node:child_process';

export const ALLOWED_ADVISORY: string;
export const ALLOWED_PACKAGE: string;
export const ALLOWED_VERSIONS: Set<string>;
export const ALLOWLIST_EXPIRES_AT: string;

/** Runtime validation rejects malformed audit and lockfile data. */
export function evaluateAuditReport(
  report: unknown,
  lockfile: unknown,
  now?: Date,
): { allowlisted: string[] };

/** A parsed report still requires validation by evaluateAuditReport. */
export function readAuditProcessResult(
  result: Pick<SpawnSyncReturns<string>, 'error' | 'status' | 'stdout'>,
): unknown;
