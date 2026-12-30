"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AuthGuard } from "../../components/AuthGuard";
import { EmptyState, ErrorAlert, LoadingSkeleton, StatusBadge } from "../../components/ui/Feedback";
import { apiFetch } from "../../lib/apiClient";

interface BomItem {
  id: string;
  code: string;
  name: string;
  itemId: string;
  itemSku: string;
  activeVersionId: string | null;
  activeVersionNumber: number | null;
}

interface WorkOrder {
  id: string;
  woNumber: string;
  itemId: string;
  plannedQty: number;
  producedQty: number;
  status: string;
}

export default function ProductionPage() {
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<unknown>(null);
  const [selectedBomId, setSelectedBomId] = useState<string>("");
  const [explodeQty, setExplodeQty] = useState<number>(10);
  const [explosionResult, setExplosionResult] = useState<
    Array<{ sku: string; name: string; requiredQty: number; unitCode: string }>
  >([]);

  const [outputWoId, setOutputWoId] = useState<string>("");
  const [outputBinId, setOutputBinId] = useState<string>("");
  const [outputBatch, setOutputBatch] = useState<string>("");
  const [outputQty, setOutputQty] = useState<number>(1);

  const [newWoNumber, setNewWoNumber] = useState("");
  const [newWoBomId, setNewWoBomId] = useState("");
  const [newWoWarehouseId, setNewWoWarehouseId] = useState("");
  const [newWoQty, setNewWoQty] = useState(5);

  const bomsQ = useQuery({
    queryKey: ["boms"],
    queryFn: () => apiFetch<{ items: BomItem[] }>("/api/v1/boms"),
  });

  const workOrdersQ = useQuery({
    queryKey: ["work-orders"],
    queryFn: () => apiFetch<{ items: WorkOrder[] }>("/api/v1/work-orders"),
  });

  const binsQ = useQuery({
    queryKey: ["bins"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string }> }>("/api/v1/bins"),
  });

  const warehousesQ = useQuery({
    queryKey: ["warehouses"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string; name: string }> }>("/api/v1/warehouses"),
  });

  const createWoMutation = useMutation({
    mutationFn: () => {
      const bom = (bomsQ.data?.items ?? []).find((b) => b.id === newWoBomId);
      if (!bom || !bom.activeVersionId) {
        throw new Error("Select a BOM with an active version");
      }
      return apiFetch("/api/v1/work-orders", {
        method: "POST",
        body: JSON.stringify({
          woNumber: newWoNumber,
          itemId: bom.itemId,
          bomVersionId: bom.activeVersionId,
          warehouseId: newWoWarehouseId,
          plannedQty: newWoQty,
        }),
      });
    },
    onSuccess: () => {
      setActionError(null);
      setNewWoNumber("");
      void queryClient.invalidateQueries({ queryKey: ["work-orders"] });
    },
    onError: (err) => setActionError(err),
  });

  const explodeMutation = useMutation({
    mutationFn: () =>
      apiFetch<{ requirements: Array<{ sku: string; name: string; requiredQty: number; unitCode: string }> }>(
        `/api/v1/boms/${selectedBomId}/explode`,
        {
          method: "POST",
          body: JSON.stringify({ quantity: explodeQty }),
        },
      ),
    onSuccess: (data) => {
      setActionError(null);
      setExplosionResult(data.requirements);
    },
    onError: (err) => setActionError(err),
  });

  const woActionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "reserve" | "release" | "consume" }) =>
      apiFetch(`/api/v1/work-orders/${id}/${action}`, {
        method: "POST",
        idempotent: action === "consume",
      }),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ["work-orders"] });
    },
    onError: (err) => setActionError(err),
  });

  const outputMutation = useMutation({
    mutationFn: () =>
      apiFetch(`/api/v1/work-orders/${outputWoId}/output`, {
        method: "POST",
        idempotent: true,
        body: JSON.stringify({
          binId: outputBinId,
          batchNumber: outputBatch,
          producedQty: outputQty,
        }),
      }),
    onSuccess: () => {
      setActionError(null);
      setOutputBatch("");
      void queryClient.invalidateQueries({ queryKey: ["work-orders"] });
    },
    onError: (err) => setActionError(err),
  });

  return (
    <AuthGuard>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Production &amp; Bills of Materials</h1>
          <p className="mt-1 text-sm text-slate-600">
            Explode BOM requirements and execute transactional work-order state transitions.
          </p>
        </div>

        {actionError !== null && <ErrorAlert error={actionError} />}

        {/* BOM Explosion Calculator */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">BOM Explosion Calculator</h2>
          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div className="min-w-[240px] flex-1">
              <label className="block text-xs font-medium text-slate-700">Bill of Materials</label>
              <select
                value={selectedBomId}
                onChange={(e) => setSelectedBomId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select BOM</option>
                {(bomsQ.data?.items ?? []).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.code} ({b.itemSku})
                  </option>
                ))}
              </select>
            </div>
            <div className="w-36">
              <label className="block text-xs font-medium text-slate-700">Target Qty</label>
              <input
                type="number"
                min={1}
                value={explodeQty}
                onChange={(e) => setExplodeQty(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <button
              type="button"
              disabled={!selectedBomId || explodeMutation.isPending}
              onClick={() => explodeMutation.mutate()}
              className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50"
            >
              Explode BOM
            </button>
          </div>

          {explosionResult.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2">Component SKU</th>
                    <th className="py-2">Name</th>
                    <th className="py-2">Required Qty (incl. scrap)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {explosionResult.map((r) => (
                    <tr key={r.sku}>
                      <td className="py-2 font-medium text-slate-900">{r.sku}</td>
                      <td className="py-2 text-slate-600">{r.name}</td>
                      <td className="py-2 font-semibold text-sky-700">
                        {r.requiredQty} {r.unitCode}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Work Orders Workflow */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Create Work Order</h2>
          <div className="mt-4 grid gap-3 sm:grid-cols-4">
            <input
              value={newWoNumber}
              onChange={(e) => setNewWoNumber(e.target.value)}
              placeholder="WO # (e.g. WO-2026-101)"
              className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <select
              value={newWoBomId}
              onChange={(e) => setNewWoBomId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">Select BOM / Item</option>
              {(bomsQ.data?.items ?? []).map((b) => (
                <option key={b.id} value={b.id}>
                  {b.code} ({b.itemSku})
                </option>
              ))}
            </select>
            <select
              value={newWoWarehouseId}
              onChange={(e) => setNewWoWarehouseId(e.target.value)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              <option value="">Select Plant / Warehouse</option>
              {(warehousesQ.data?.items ?? []).map((w) => (
                <option key={w.id} value={w.id}>
                  {w.code} - {w.name}
                </option>
              ))}
            </select>
            <div className="flex gap-2">
              <input
                type="number"
                min={1}
                value={newWoQty}
                onChange={(e) => setNewWoQty(Number(e.target.value))}
                className="w-24 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                disabled={!newWoNumber || !newWoBomId || !newWoWarehouseId || createWoMutation.isPending}
                onClick={() => createWoMutation.mutate()}
                className="flex-1 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
              >
                Create WO
              </button>
            </div>
          </div>
        </section>

        {/* Work Orders Table */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Work Orders</h2>
          {workOrdersQ.isLoading ? (
            <div className="mt-4"><LoadingSkeleton rows={3} /></div>
          ) : !workOrdersQ.data?.items.length ? (
            <div className="mt-4"><EmptyState title="No work orders" description="Create a work order via planning to begin production." /></div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2">WO #</th>
                    <th className="py-2">Planned / Produced</th>
                    <th className="py-2">Status</th>
                    <th className="py-2 text-right">Workflow Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {workOrdersQ.data.items.map((wo) => (
                    <tr key={wo.id}>
                      <td className="py-3 font-medium text-slate-900">{wo.woNumber}</td>
                      <td className="py-3 text-slate-600">
                        {wo.producedQty} / {wo.plannedQty}
                      </td>
                      <td className="py-3"><StatusBadge status={wo.status} /></td>
                      <td className="py-3 text-right">
                        <div className="inline-flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => woActionMutation.mutate({ id: wo.id, action: "reserve" })}
                            className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Reserve
                          </button>
                          <button
                            type="button"
                            onClick={() => woActionMutation.mutate({ id: wo.id, action: "release" })}
                            className="rounded border border-sky-300 bg-sky-50 px-2.5 py-1 text-xs font-medium text-sky-700 hover:bg-sky-100"
                          >
                            Release
                          </button>
                          <button
                            type="button"
                            onClick={() => woActionMutation.mutate({ id: wo.id, action: "consume" })}
                            className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800 hover:bg-amber-100"
                          >
                            Consume
                          </button>
                          <button
                            type="button"
                            onClick={() => setOutputWoId(wo.id)}
                            className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700"
                          >
                            Record Output
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Record Production Output Panel */}
        {outputWoId && (
          <section className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-6 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">
              Record Production Output (Places Batch in Quarantine)
            </h2>
            <div className="mt-4 grid gap-3 sm:grid-cols-4">
              <select
                value={outputBinId}
                onChange={(e) => setOutputBinId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select output bin</option>
                {(binsQ.data?.items ?? []).map((b) => (
                  <option key={b.id} value={b.id}>{b.code}</option>
                ))}
              </select>
              <input
                value={outputBatch}
                onChange={(e) => setOutputBatch(e.target.value)}
                placeholder="Batch # (e.g. BATCH-FG-101)"
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              />
              <input
                type="number"
                min={1}
                value={outputQty}
                onChange={(e) => setOutputQty(Number(e.target.value))}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              />
              <button
                type="button"
                disabled={!outputBinId || !outputBatch || outputMutation.isPending}
                onClick={() => outputMutation.mutate()}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                Submit Output
              </button>
            </div>
          </section>
        )}
      </div>
    </AuthGuard>
  );
}
