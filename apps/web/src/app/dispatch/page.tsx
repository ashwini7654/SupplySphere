"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { AuthGuard } from "../../components/AuthGuard";
import { EmptyState, ErrorAlert, LoadingSkeleton, StatusBadge } from "../../components/ui/Feedback";
import { apiFetch } from "../../lib/apiClient";

const dispatchSchema = z.object({
  dispatchNumber: z.string().min(3),
  warehouseId: z.string().uuid(),
  binId: z.string().uuid(),
  itemId: z.string().uuid(),
  batchId: z.string().uuid(),
  dispatchedQty: z.coerce.number().positive(),
  unitId: z.string().uuid(),
  destination: z.string().min(2),
});

export default function DispatchPage() {
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<unknown>(null);

  const dispatchesQ = useQuery({
    queryKey: ["dispatches"],
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: string;
          dispatchNumber: string;
          dispatchedQty: number;
          destination: string;
          status: string;
        }>;
      }>("/api/v1/dispatches"),
  });

  const warehousesQ = useQuery({
    queryKey: ["warehouses"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string; name: string }> }>("/api/v1/warehouses"),
  });

  const binsQ = useQuery({
    queryKey: ["bins"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string }> }>("/api/v1/bins"),
  });

  const itemsQ = useQuery({
    queryKey: ["items"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; sku: string }> }>("/api/v1/items"),
  });

  const unitsQ = useQuery({
    queryKey: ["units"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string }> }>("/api/v1/units"),
  });

  const form = useForm<z.infer<typeof dispatchSchema>>({
    resolver: zodResolver(dispatchSchema),
  });

  const dispatchMutation = useMutation({
    mutationFn: (vals: z.infer<typeof dispatchSchema>) =>
      apiFetch("/api/v1/dispatches", {
        method: "POST",
        idempotent: true,
        body: JSON.stringify(vals),
      }),
    onSuccess: () => {
      setActionError(null);
      form.reset();
      void queryClient.invalidateQueries({ queryKey: ["dispatches"] });
    },
    onError: (err) => setActionError(err),
  });

  const [lastLabel, setLastLabel] = useState<{ carrier: string; trackingNumber: string } | null>(null);
  const labelMutation = useMutation({
    mutationFn: (dispatchId: string) =>
      apiFetch<{ label: { carrier: string; trackingNumber: string } }>(
        `/api/v1/dispatches/${dispatchId}/label`,
        {
          method: "POST",
          body: JSON.stringify({ carrier: "DELHIVERY", serviceLevel: "GROUND" }),
        },
      ),
    onSuccess: (data) => {
      setActionError(null);
      setLastLabel(data.label);
      void queryClient.invalidateQueries({ queryKey: ["dispatches"] });
    },
    onError: (err) => setActionError(err),
  });

  return (
    <AuthGuard>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Finished-Goods Dispatch</h1>
          <p className="mt-1 text-sm text-slate-600">
            Only quality-released batches may be dispatched; quarantined or rejected batches are blocked.
          </p>
        </div>

        {actionError !== null && <ErrorAlert error={actionError} />}
        {lastLabel && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800">
            Carrier Label Generated ({lastLabel.carrier}): <strong>{lastLabel.trackingNumber}</strong>
          </div>
        )}

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Create Dispatch</h2>
          <form
            onSubmit={form.handleSubmit((v) => dispatchMutation.mutate(v))}
            className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
          >
            <input {...form.register("dispatchNumber")} placeholder="Dispatch # (DISP-2026-001)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <select {...form.register("warehouseId")} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">Warehouse</option>
              {(warehousesQ.data?.items ?? []).map((w) => (
                <option key={w.id} value={w.id}>{w.code}</option>
              ))}
            </select>
            <select {...form.register("binId")} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">Source Bin</option>
              {(binsQ.data?.items ?? []).map((b) => (
                <option key={b.id} value={b.id}>{b.code}</option>
              ))}
            </select>
            <select {...form.register("itemId")} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">Item</option>
              {(itemsQ.data?.items ?? []).map((i) => (
                <option key={i.id} value={i.id}>{i.sku}</option>
              ))}
            </select>
            <input {...form.register("batchId")} placeholder="Batch UUID" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <input type="number" step="0.01" {...form.register("dispatchedQty")} placeholder="Quantity" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <select {...form.register("unitId")} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
              <option value="">Unit</option>
              {(unitsQ.data?.items ?? []).map((u) => (
                <option key={u.id} value={u.id}>{u.code}</option>
              ))}
            </select>
            <input {...form.register("destination")} placeholder="Destination (e.g. Bhiwandi Logistics Park, Mumbai)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <div className="lg:col-span-4">
              <button type="submit" disabled={dispatchMutation.isPending} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700">
                Ship Dispatch
              </button>
            </div>
          </form>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Recent Dispatches</h2>
          {dispatchesQ.isLoading ? (
            <div className="mt-4"><LoadingSkeleton rows={3} /></div>
          ) : !dispatchesQ.data?.items.length ? (
            <div className="mt-4"><EmptyState title="No dispatches" description="Dispatched shipments will appear here." /></div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2">Dispatch #</th>
                    <th className="py-2">Qty</th>
                    <th className="py-2">Destination</th>
                    <th className="py-2">Status</th>
                    <th className="py-2 text-right">Carrier Label</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dispatchesQ.data.items.map((d) => (
                    <tr key={d.id}>
                      <td className="py-2.5 font-medium text-slate-900">{d.dispatchNumber}</td>
                      <td className="py-2.5 text-slate-600">{d.dispatchedQty}</td>
                      <td className="py-2.5 text-slate-600">{d.destination}</td>
                      <td className="py-2.5"><StatusBadge status={d.status} /></td>
                      <td className="py-2.5 text-right">
                        <button
                          type="button"
                          disabled={d.status === "cancelled" || labelMutation.isPending}
                          onClick={() => labelMutation.mutate(d.id)}
                          className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          Generate Label
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </AuthGuard>
  );
}
