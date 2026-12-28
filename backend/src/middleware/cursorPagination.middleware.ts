import type { NextFunction, Request, Response } from 'express';
import { decodeCursor, encodeCursor } from '../lib/cursorPagination';

/**
 * Shared cursor pagination validation middleware.
 *
 * Validates and normalizes `cursor`, `limit` and optional `sort`/`order`
 * query parameters, attaches the parsed pagination object to
 * `req.pagination`, and returns the shared API error shape on invalid input.
 *
 * Contract is documented in `backend/docs/cursor-pagination.md`.
 */

export const DEFAULT_PAGINATION_LIMIT = 20;
export const MAX_PAGINATION_LIMIT = 100;

export interface ParsedPagination {
  /** Decoded cursor payload, or null when no cursor was supplied. */
  cursor: Record<string, unknown> | null;
  /** Raw opaque cursor string as supplied by the client, or null. */
  rawCursor: string | null;
  /** Normalized page size (always within [1, maxLimit]). */
  limit: number;
  /** Normalized sort field, or null when not supplied. */
  sort: string | null;
  /** Normalized sort direction. */
  order: 'asc' | 'desc';
}

export interface CursorPaginationOptions {
  /** Default page size when `limit` is absent. Defaults to 20. */
  defaultLimit?: number;
  /** Maximum allowed page size. Defaults to 100. */
  maxLimit?: number;
  /** Allowed sort fields. When omitted, any non-empty sort field is accepted. */
  allowedSortFields?: string[];
  /** Default sort field when `sort` is absent. Defaults to null. */
  defaultSort?: string | null;
  /** Default sort direction when `order` is absent. Defaults to 'desc'. */
  defaultOrder?: 'asc' | 'desc';
  /**
   * When true, a `limit` above `maxLimit` is rejected with a 400 error.
   * When false (default), it is clamped to `maxLimit`.
   */
  rejectOverLimit?: boolean;
}

export interface PaginationRequest extends Request {
  pagination?: ParsedPagination;
}

interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };
}

function sendError(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: Record<string, unknown>,
): void {
  const body: ApiErrorBody = {
    error: {
      code,
      message,
      ...(details ? { details } : {}),
    },
  };
  res.status(status).json(body);
}

function firstQueryValue(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
  return undefined;
}

/**
 * Builds an Express middleware that validates cursor pagination query params.
 */
export function cursorPaginationMiddleware(options: CursorPaginationOptions = {}) {
  const defaultLimit = options.defaultLimit ?? DEFAULT_PAGINATION_LIMIT;
  const maxLimit = options.maxLimit ?? MAX_PAGINATION_LIMIT;
  const defaultSort = options.defaultSort ?? null;
  const defaultOrder = options.defaultOrder ?? 'desc';
  const rejectOverLimit = options.rejectOverLimit ?? false;
  const allowedSortFields = options.allowedSortFields;

  if (!Number.isInteger(defaultLimit) || defaultLimit < 1) {
    throw new Error('cursorPaginationMiddleware: defaultLimit must be a positive integer');
  }
  if (!Number.isInteger(maxLimit) || maxLimit < 1) {
    throw new Error('cursorPaginationMiddleware: maxLimit must be a positive integer');
  }
  if (defaultLimit > maxLimit) {
    throw new Error('cursorPaginationMiddleware: defaultLimit cannot exceed maxLimit');
  }

  return function cursorPagination(req: Request, res: Response, next: NextFunction): void {
    const query = (req.query ?? {}) as Record<string, unknown>;

    // ---- limit -----------------------------------------------------------
    const rawLimit = firstQueryValue(query.limit);
    let limit = defaultLimit;

    if (rawLimit !== undefined && rawLimit !== '') {
      if (!/^\d+$/.test(rawLimit.trim())) {
        sendError(res, 400, 'INVALID_PAGINATION_LIMIT', 'limit must be a positive integer', {
          parameter: 'limit',
        });
        return;
      }
      const parsed = Number.parseInt(rawLimit.trim(), 10);
      if (!Number.isSafeInteger(parsed) || parsed < 1) {
        sendError(res, 400, 'INVALID_PAGINATION_LIMIT', 'limit must be a positive integer', {
          parameter: 'limit',
        });
        return;
      }
      if (parsed > maxLimit) {
        if (rejectOverLimit) {
          sendError(
            res,
            400,
            'INVALID_PAGINATION_LIMIT',
            `limit must not exceed ${maxLimit}`,
            { parameter: 'limit', max: maxLimit },
          );
          return;
        }
        limit = maxLimit;
      } else {
        limit = parsed;
      }
    }

    // ---- cursor ----------------------------------------------------------
    const rawCursor = firstQueryValue(query.cursor);
    let cursor: Record<string, unknown> | null = null;

    if (rawCursor !== undefined && rawCursor !== '') {
      let decoded: unknown;
      try {
        decoded = decodeCursor(rawCursor);
      } catch {
        // Never leak decoder internals; respond with the shared error shape.
        sendError(res, 400, 'INVALID_CURSOR', 'cursor is malformed or invalid', {
          parameter: 'cursor',
        });
        return;
      }

      if (decoded === null || typeof decoded !== 'object' || Array.isArray(decoded)) {
        sendError(res, 400, 'INVALID_CURSOR', 'cursor is malformed or invalid', {
          parameter: 'cursor',
        });
        return;
      }

      // Round-trip through encode/decode to detect tampering or corruption.
      try {
        const reencoded = encodeCursor(decoded as Record<string, unknown>);
        const redecoded = decodeCursor(reencoded);
        if (
          redecoded === null ||
          typeof redecoded !== 'object' ||
          Array.isArray(redecoded) ||
          JSON.stringify(redecoded) !== JSON.stringify(decoded)
        ) {
          sendError(res, 400, 'INVALID_CURSOR', 'cursor is malformed or invalid', {
            parameter: 'cursor',
          });
          return;
        }
      } catch {
        sendError(res, 400, 'INVALID_CURSOR', 'cursor is malformed or invalid', {
          parameter: 'cursor',
        });
        return;
      }

      cursor = decoded as Record<string, unknown>;
    }

    // ---- sort ------------------------------------------------------------
    const rawSort = firstQueryValue(query.sort);
    let sort: string | null = defaultSort;

    if (rawSort !== undefined && rawSort !== '') {
      const candidate = rawSort.trim();
      if (!candidate) {
        sendError(res, 400, 'INVALID_SORT', 'sort must be a non-empty field name', {
          parameter: 'sort',
        });
        return;
      }
      if (allowedSortFields && !allowedSortFields.includes(candidate)) {
        sendError(res, 400, 'INVALID_SORT', 'sort field is not supported', {
          parameter: 'sort',
          allowed: allowedSortFields,
        });
        return;
      }
      sort = candidate;
    }

    // ---- order -----------------------------------------------------------
    const rawOrder = firstQueryValue(query.order);
    let order: 'asc' | 'desc' = defaultOrder;

    if (rawOrder !== undefined && rawOrder !== '') {
      const normalized = rawOrder.trim().toLowerCase();
      if (normalized !== 'asc' && normalized !== 'desc') {
        sendError(res, 400, 'INVALID_SORT', "order must be 'asc' or 'desc'", {
          parameter: 'order',
        });
        return;
      }
      order = normalized;
    }

    const pagination: ParsedPagination = {
      cursor,
      rawCursor: rawCursor !== undefined && rawCursor !== '' ? rawCursor : null,
      limit,
      sort,
      order,
    };

    (req as PaginationRequest).pagination = pagination;
    next();
  };
}

/** Default middleware instance using the shared contract defaults. */
export const defaultCursorPaginationMiddleware = cursorPaginationMiddleware();

export default cursorPaginationMiddleware;