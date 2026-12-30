"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertCircle, CheckCircle2, Clock, Factory, PackageCheck, TrendingUp } from "lucide-react";
import Link from "next/link";
import { EmptyState, ErrorAlert, LoadingSkeleton, StatusBadge } from "../components/ui/Feedback";
import { apiFetch } from "../lib/apiClient";
import { useAuth } from "../lib/authContext";

interface SupplierMetric {
  supplier_id: string;
  supplier_code: string;
  supplier_name: string;
  total_orders: number;
  on_time_delivery_rate_pct: number;
  avg_lead_time_variance_days: number;
  defect_rejection_rate_pct: number;
}

interface AgingBucket {
  bucket: string;
  batch_count: number;
  total_quantity: number;
}

interface YieldResponse {
  total_work_orders: number;
  avg_yield_rate_pct: number;
  avg_scrap_rate_pct: number;
}

interface FulfillmentResponse {
  total_purchase_orders: number;
  fulfilled_orders: number;
  fulfillment_rate_pct: number;
  avg_cycle_time_hours: number;
  pending_dispatch_count: number;
}

interface DowntimeResponse {
  note: string;
  work_centers: Array<{
    work_center_id: string;
    work_center_name: string;
    planned_downtime_hours: number;
    unplanned_downtime_hours: number;
    availability_pct: number;
    source: string;
  }>;
}

interface ShortagesResponse {
  total_items_evaluated: number;
  shortage_count: number;
  shortages: Array<{
    item_id: string;
    sku: string;
    gross_requirement: number;
    available_stock: number;
    net_requirement: number;
    lead_time_days: number;
  }>;
}

export default function ExecutiveDashboardPage() {
  const { isAuthenticated } = useAuth();

  const supplierQ = useQuery({
    queryKey: ["analytics", "supplier-performance"],
    queryFn: () => apiFetch<{ suppliers: SupplierMetric[] }>("/planning/v1/analytics/supplier-performance", { skipAuth: true }),
  });

  const agingQ = useQuery({
    queryKey: ["analytics", "inventory-aging"],
    queryFn: () =>
      apiFetch<{ total_batches: number; total_quantity: number; buckets: AgingBucket[] }>(
        "/planning/v1/analytics/inventory-aging",
        { skipAuth: true },
      ),
  });

  const yieldQ = useQuery({
    queryKey: ["analytics", "production-yield"],
    queryFn: () => apiFetch<YieldResponse>("/planning/v1/analytics/production-yield", { skipAuth: true }),
  });

  const fulfillmentQ = useQuery({
    queryKey: ["analytics", "order-fulfillment"],
    queryFn: () => apiFetch<FulfillmentResponse>("/planning/v1/analytics/order-fulfillment", { skipAuth: true }),
  });

  const downtimeQ = useQuery({
    queryKey: ["analytics", "downtime"],
    queryFn: () => apiFetch<DowntimeResponse>("/planning/v1/analytics/downtime", { skipAuth: true }),
  });

  const shortagesQ = useQuery({
    queryKey: ["planning", "shortages"],
    queryFn: () => apiFetch<ShortagesResponse>("/planning/v1/shortages", { skipAuth: true }),
  });

  const anyLoading =
    supplierQ.isLoading ||
    agingQ.isLoading ||
    yieldQ.isLoading ||
    fulfillmentQ.isLoading;

  const firstError =
    supplierQ.error || agingQ.error || yieldQ.error || fulfillmentQ.error || shortagesQ.error;

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-2xl bg-slate-900 text-white shadow-md">
        <img
          src="/images/india-hub-hero.svg"
          alt="SupplySphere India Smart Manufacturing & Logistics Network"
          className="h-56 w-full object-cover opacity-90 sm:h-64"
        />
        <div className="absolute inset-0 flex flex-col justify-end bg-gradient-to-t from-slate-950/90 via-slate-900/45 to-transparent p-6 sm:p-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-amber-500/20 px-3 py-0.5 text-xs font-semibold text-amber-300 ring-1 ring-amber-400/30">
                  India Manufacturing Network
                </span>
                <span className="rounded-full bg-emerald-500/20 px-3 py-0.5 text-xs font-semibold text-emerald-300 ring-1 ring-emerald-400/30">
                  Pune • Chennai • NCR
                </span>
              </div>
              <h1 className="mt-2 text-2xl font-bold tracking-tight sm:text-3xl">
                Executive Operations Overview
              </h1>
              <p className="mt-1 max-w-2xl text-sm text-slate-200">
                Real-time supply chain KPIs across procurement, GST-ready inventory, production yield, and nationwide fulfillment.
              </p>
            </div>
            {!isAuthenticated ? (
              <Link
                href="/login"
                className="rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-sky-400"
              >
                Sign in for Operator Workspaces
              </Link>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Link
                  href="/procurement"
                  className="rounded-lg bg-white/10 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur hover:bg-white/20"
                >
                  Procurement
                </Link>
                <Link
                  href="/warehouse"
                  className="rounded-lg bg-white/10 px-3.5 py-2 text-xs font-semibold text-white backdrop-blur hover:bg-white/20"
                >
                  Warehouse
                </Link>
                <Link
                  href="/planning"
                  className="rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-white hover:bg-sky-400"
                >
                  Run MRP
                </Link>
              </div>
            )}
          </div>
        </div>
      </div>

      {firstError && <ErrorAlert error={firstError} />}

      {anyLoading ? (
        <LoadingSkeleton rows={4} />
      ) : (
        <>
          {/* KPI Summary Cards */}
          <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Order Fulfillment
                </span>
                <PackageCheck className="h-5 w-5 text-emerald-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900">
                {fulfillmentQ.data?.fulfillment_rate_pct ?? 0}%
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {fulfillmentQ.data?.fulfilled_orders ?? 0} of{" "}
                {fulfillmentQ.data?.total_purchase_orders ?? 0} POs fulfilled
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Production Yield
                </span>
                <Factory className="h-5 w-5 text-sky-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900">
                {yieldQ.data?.avg_yield_rate_pct ?? 0}%
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Avg scrap rate: {yieldQ.data?.avg_scrap_rate_pct ?? 0}%
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Cycle Time
                </span>
                <Clock className="h-5 w-5 text-indigo-600" />
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900">
                {fulfillmentQ.data?.avg_cycle_time_hours ?? 0}h
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Pending dispatches: {fulfillmentQ.data?.pending_dispatch_count ?? 0}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Material Shortages
                </span>
                <AlertCircle
                  className={`h-5 w-5 ${
                    (shortagesQ.data?.shortage_count ?? 0) > 0 ? "text-amber-600" : "text-emerald-600"
                  }`}
                />
              </div>
              <p className="mt-2 text-2xl font-bold text-slate-900">
                {shortagesQ.data?.shortage_count ?? 0}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Out of {shortagesQ.data?.total_items_evaluated ?? 0} evaluated items
              </p>
            </div>
          </section>

          {/* Inventory Aging & Supplier Performance */}
          <section className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">Inventory Aging (FIFO)</h2>
                <TrendingUp className="h-4 w-4 text-slate-400" />
              </div>
              <div className="mt-4 space-y-3">
                {(agingQ.data?.buckets ?? []).map((b) => {
                  const totalQty = agingQ.data?.total_quantity || 1;
                  const pct = Math.min(100, Math.round((b.total_quantity / totalQty) * 100));
                  return (
                    <div key={b.bucket} className="space-y-1">
                      <div className="flex justify-between text-sm">
                        <span className="font-medium text-slate-700">{b.bucket} days</span>
                        <span className="text-slate-500">
                          {b.batch_count} batches ({b.total_quantity} units)
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-sky-600"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-base font-semibold text-slate-900">Supplier Performance</h2>
              {supplierQ.data?.suppliers.length ? (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2">Supplier</th>
                        <th className="py-2">Orders</th>
                        <th className="py-2">On-Time</th>
                        <th className="py-2">Defect %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {supplierQ.data.suppliers.map((s) => (
                        <tr key={s.supplier_id}>
                          <td className="py-2.5 font-medium text-slate-900">{s.supplier_name}</td>
                          <td className="py-2.5 text-slate-600">{s.total_orders}</td>
                          <td className="py-2.5 text-emerald-700">{s.on_time_delivery_rate_pct}%</td>
                          <td className="py-2.5 text-slate-600">{s.defect_rejection_rate_pct}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="mt-4">
                  <EmptyState title="No supplier metrics" description="Supplier orders will appear here once recorded." />
                </div>
              )}
            </div>
          </section>

          {/* Shortage Alerts & Work Center Availability */}
          <section className="grid gap-6 lg:grid-cols-2">
            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <h2 className="text-base font-semibold text-slate-900">Active Material Shortages</h2>
              {shortagesQ.data?.shortages.length ? (
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                      <tr>
                        <th className="py-2">SKU</th>
                        <th className="py-2">Gross Req</th>
                        <th className="py-2">Available</th>
                        <th className="py-2">Net Shortage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {shortagesQ.data.shortages.map((item) => (
                        <tr key={item.item_id}>
                          <td className="py-2.5 font-medium text-slate-900">{item.sku}</td>
                          <td className="py-2.5 text-slate-600">{item.gross_requirement}</td>
                          <td className="py-2.5 text-slate-600">{item.available_stock}</td>
                          <td className="py-2.5 font-semibold text-rose-700">{item.net_requirement}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="mt-4 flex items-center gap-2 rounded-lg bg-emerald-50 p-4 text-sm text-emerald-800">
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                  All evaluated materials meet demand and reorder thresholds.
                </div>
              )}
            </div>

            <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-slate-900">Plant &amp; Freight Corridor Availability</h2>
                <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-medium text-sky-700">
                  Delhivery • BlueDart • Safexpress
                </span>
              </div>
              <img
                src="/images/india-logistics.svg"
                alt="India Freight & Distribution Network"
                className="mt-3 h-36 w-full rounded-lg border border-slate-100 object-cover"
              />
              <p className="mt-2 text-xs text-slate-500">{downtimeQ.data?.note}</p>
              <div className="mt-3 space-y-2.5">
                {(downtimeQ.data?.work_centers ?? []).map((wc) => (
                  <div
                    key={wc.work_center_id}
                    className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-4 py-3"
                  >
                    <div>
                      <p className="text-sm font-medium text-slate-900">{wc.work_center_name}</p>
                      <p className="text-xs text-slate-500">
                        Planned downtime: {wc.planned_downtime_hours}h | Unplanned: {wc.unplanned_downtime_hours}h
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusBadge status={wc.source} />
                      <span className="text-sm font-semibold text-slate-900">{wc.availability_pct}%</span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
