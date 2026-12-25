import { createQueryString, request } from "./client";
import type { AdminAuditEntry, AdminAuditListResponse, AdminAuditCursorResponse } from "./types";

export type { AdminAuditCursorResponse };

export const adminAuditApi = {
  /**
   * Offset-paginated audit list (legacy — still used by the page-based view).
   * Migrate to `listCursor` for incremental scroll-based loading.
   */
  list: (token: string, params?: { page?: number; limit?: number }) =>
    request<AdminAuditListResponse>(
      `/admin/audit${createQueryString({
        page: params?.page,
        limit: params?.limit,
      })}`,
      { token },
    ),

  /**
   * Cursor-paginated audit list.
   * Pass `cursor` from a previous response's `pageInfo.nextCursor` to fetch the
   * next page. Omit `cursor` to start from the most-recent entry.
   */
  listCursor: (
    token: string,
    params?: { cursor?: string | null; limit?: number },
  ) =>
    request<AdminAuditCursorResponse>(
      `/admin/audit${createQueryString({
        cursor: params?.cursor ?? undefined,
        limit: params?.limit,
      })}`,
      { token },
    ),
};

export type { AdminAuditEntry };
