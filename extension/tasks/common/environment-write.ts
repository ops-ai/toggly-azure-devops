import { FeatureFilter } from './types';

type PendingChange = { status: 'pending', httpStatus: 200 | 202, changeId: string };
export type EnvironmentWriteResult =
  | PendingChange
  | { status: 'applied', httpStatus: 200, filters?: FeatureFilter[] };

export function invalidResponse(httpStatus: number): Error {
  return new Error(`Invalid management response (HTTP ${httpStatus}). Check the change queue before proceeding.`);
}

export function pendingMessage(result: PendingChange): string {
  return `Change ${result.changeId} is pending approval (HTTP ${result.httpStatus}). Verify the review outcome before continuing.`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isFilterArray(value: unknown): value is FeatureFilter[] {
  return Array.isArray(value) && value.every(filter =>
    isObject(filter) && typeof filter.name === 'string' && filter.name.trim() &&
    (filter.parameters == null || isObject(filter.parameters)));
}

// Azure interprets logging commands even when embedded in another message.
export function readPending(
  httpStatus: number, body: unknown, secrets: string[]
): PendingChange | undefined {
  if (httpStatus === 200 && !(isObject(body) && (body.status === 'pending' || 'changeId' in body))) {
    return undefined;
  }
  if ((httpStatus !== 200 && httpStatus !== 202) || !isObject(body) || body.status !== 'pending' ||
      typeof body.changeId !== 'string' || !body.changeId.trim() ||
      /##|[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(body.changeId) ||
      secrets.some(secret => secret && (body.changeId as string).includes(secret))) {
    throw invalidResponse(httpStatus);
  }
  return { status: 'pending', httpStatus, changeId: body.changeId };
}

export function readEnvironmentResult(httpStatus: number, body: unknown, secrets: string[]): EnvironmentWriteResult {
  const pending = readPending(httpStatus, body, secrets);
  if (pending) return pending;
  if (httpStatus === 200 && body === undefined) return { status: 'applied', httpStatus };
  if (httpStatus === 200 && isFilterArray(body)) return { status: 'applied', httpStatus, filters: body };
  throw invalidResponse(httpStatus);
}
