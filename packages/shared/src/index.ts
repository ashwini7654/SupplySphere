export type ServiceStatus = "healthy" | "degraded" | "unhealthy";

export interface ServiceHealthResponse {
  status: ServiceStatus;
  service: string;
  version: string;
  timestamp: string;
  uptimeSeconds: number;
}

export interface DependencyCheck {
  name: string;
  status: "up" | "down";
  latencyMs?: number;
  details?: string;
}

export interface ServiceReadyResponse {
  ready: boolean;
  service: string;
  timestamp: string;
  checks: DependencyCheck[];
}

export interface ApiErrorResponse {
  error: {
    code: string;
    message: string;
    requestId?: string;
    details?: unknown;
  };
}

export interface PaginationParams {
  page: number;
  pageSize: number;
}

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export type SupplySphereDomain =
  | "procurement"
  | "warehouse"
  | "planning"
  | "quality";

export type UserRole =
  | "procurement_officer"
  | "supplier"
  | "warehouse_operator"
  | "production_planner"
  | "quality_inspector"
  | "finance_officer";

export type ScopeType = "plant" | "warehouse" | "supplier";

export interface UserScope {
  scopeType: ScopeType;
  scopeId: string;
}

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  role: UserRole;
  permissions: string[];
  scopes: UserScope[];
}

export interface AuthTokenPair {
  accessToken: string;
  refreshToken: string;
  expiresInSeconds: number;
}

export interface DomainEvent<TPayload = Record<string, unknown>> {
  eventId: string;
  eventType: string;
  domain: SupplySphereDomain;
  occurredAt: string;
  correlationId: string;
  payload: TPayload;
}
