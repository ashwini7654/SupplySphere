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

export interface DomainEvent<TPayload = Record<string, unknown>> {
  eventId: string;
  eventType: string;
  domain: SupplySphereDomain;
  occurredAt: string;
  correlationId: string;
  payload: TPayload;
}
