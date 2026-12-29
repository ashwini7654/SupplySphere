import { z } from "zod";

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.string().optional(),
  order: z.enum(["asc", "desc"]).default("desc"),
});

export interface PaginationParams {
  page: number;
  limit: number;
  offset: number;
  sort?: string;
  order: "asc" | "desc";
}

export function parsePagination(query: Record<string, unknown>): PaginationParams {
  const parsed = paginationQuerySchema.parse(query);
  return {
    page: parsed.page,
    limit: parsed.limit,
    offset: (parsed.page - 1) * parsed.limit,
    sort: parsed.sort,
    order: parsed.order,
  };
}

export function buildPaginatedResponse<T>(
  items: T[],
  total: number,
  page: number,
  limit: number,
) {
  return {
    items,
    total,
    page,
    limit,
    totalPages: Math.max(1, Math.ceil(total / limit)),
  };
}
