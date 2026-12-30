"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { AuthGuard } from "../../components/AuthGuard";
import { EmptyState, ErrorAlert, LoadingSkeleton, StatusBadge } from "../../components/ui/Feedback";
import { apiFetch, getAccessToken } from "../../lib/apiClient";
import { useAuth } from "../../lib/authContext";

const receiptSchema = z.object({
  receiptNumber: z.string().min(3),
  purchaseOrderId: z.string().uuid(),
  poLineId: z.string().uuid(),
  binId: z.string().uuid(),
  batchNumber: z.string().min(2),
  receivedQty: z.coerce.number().positive(),
});

const adjustmentSchema = z.object({
  itemId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  binId: z.string().uuid(),
  unitId: z.string().uuid(),
  deltaQty: z.coerce.number().refine((v) => v !== 0, "Delta cannot be 0"),
  reason: z.string().min(3),
});

export default function WarehousePage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [ledgerPage, setLedgerPage] = useState(1);
  const [actionError, setActionError] = useState<unknown>(null);
  const [scanCode, setScanCode] = useState("");
  const [scanResult, setScanResult] = useState<Record<string, unknown> | null>(null);
  const [csvText, setCsvText] = useState(
    "sku,name,itemType,unitCode,reorderPoint\nRM-BRASS-01,Industrial Brass Rod,raw_material,kg,100",
  );
  const [importReport, setImportReport] = useState<{
    totalRows: number;
    acceptedCount: number;
    rejectedCount: number;
    errors: Array<{ row: number; sku?: string; message: string }>;
  } | null>(null);

  const canReadStock = user?.permissions.includes("warehouse:stock:read") ?? false;
  const canWriteReceipt = user?.permissions.includes("warehouse:receipt:write") ?? false;
  const canAdjustStock = user?.permissions.includes("warehouse:stock:adjust") ?? false;

  const warehousesQ = useQuery({
    queryKey: ["warehouses"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string; name: string; location: string }> }>("/api/v1/warehouses"),
  });

  const binsQ = useQuery({
    queryKey: ["bins"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; warehouseId: string; code: string; zone: string }> }>("/api/v1/bins"),
  });

  const balancesQ = useQuery({
    queryKey: ["inventory-balances"],
    enabled: canReadStock,
    queryFn: () =>
      apiFetch<{
        items: Array<{
          itemId: string;
          sku: string;
          itemName: string;
          warehouseCode: string;
          onHand: number;
          reserved: number;
          available: number;
        }>;
      }>("/api/v1/inventory/balances"),
  });

  const ledgerQ = useQuery({
    queryKey: ["inventory-ledger", ledgerPage],
    enabled: canReadStock,
    queryFn: () =>
      apiFetch<{
        items: Array<{
          id: string;
          movementType: string;
          deltaQty: number;
          referenceType: string;
          reason: string;
          createdAt: string;
        }>;
        totalPages: number;
      }>(`/api/v1/inventory/ledger?page=${ledgerPage}&limit=10`),
  });

  const itemsQ = useQuery({
    queryKey: ["items"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; sku: string; name: string }> }>("/api/v1/items"),
  });

  const unitsQ = useQuery({
    queryKey: ["units"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string }> }>("/api/v1/units"),
  });

  const receiptForm = useForm<z.infer<typeof receiptSchema>>({
    resolver: zodResolver(receiptSchema),
  });

  const adjForm = useForm<z.infer<typeof adjustmentSchema>>({
    resolver: zodResolver(adjustmentSchema),
  });

  const receiptMutation = useMutation({
    mutationFn: (vals: z.infer<typeof receiptSchema>) =>
      apiFetch("/api/v1/goods-receipts", {
        method: "POST",
        idempotent: true,
        body: JSON.stringify({
          receiptNumber: vals.receiptNumber,
          purchaseOrderId: vals.purchaseOrderId,
          lines: [
            {
              poLineId: vals.poLineId,
              binId: vals.binId,
              batchNumber: vals.batchNumber,
              receivedQty: vals.receivedQty,
            },
          ],
        }),
      }),
    onSuccess: () => {
      setActionError(null);
      receiptForm.reset();
      void queryClient.invalidateQueries({ queryKey: ["inventory-balances"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory-ledger"] });
    },
    onError: (err) => setActionError(err),
  });

  const scanMutation = useMutation({
    mutationFn: (code: string) =>
      apiFetch<Record<string, unknown>>(`/api/v1/warehouse/scan/${encodeURIComponent(code)}`),
    onSuccess: (data) => {
      setActionError(null);
      setScanResult(data);
    },
    onError: (err) => setActionError(err),
  });

  const csvImportMutation = useMutation({
    mutationFn: () =>
      apiFetch<typeof importReport>("/api/v1/integrations/import/items", {
        method: "POST",
        body: JSON.stringify({ csv: csvText }),
      }),
    onSuccess: (data) => {
      setActionError(null);
      setImportReport(data);
      void queryClient.invalidateQueries({ queryKey: ["items"] });
    },
    onError: (err) => setActionError(err),
  });

  const handleExportCsv = async () => {
    try {
      const token = getAccessToken();
      const res = await fetch("/api/v1/integrations/export/inventory", {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "inventory-balances.csv";
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setActionError(err);
    }
  };

  const adjMutation = useMutation({
    mutationFn: (vals: z.infer<typeof adjustmentSchema>) =>
      apiFetch("/api/v1/warehouse/adjustments", {
        method: "POST",
        idempotent: true,
        body: JSON.stringify(vals),
      }),
    onSuccess: () => {
      setActionError(null);
      adjForm.reset();
      void queryClient.invalidateQueries({ queryKey: ["inventory-balances"] });
      void queryClient.invalidateQueries({ queryKey: ["inventory-ledger"] });
    },
    onError: (err) => setActionError(err),
  });

  return (
    <AuthGuard>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Warehouse &amp; Inventory Ledger</h1>
          <p className="mt-1 text-sm text-slate-600">
            Live balances computed from the append-only ledger minus active work-order reservations.
          </p>
        </div>

        {actionError !== null && <ErrorAlert error={actionError} />}

        {/* Warehouses Overview */}
        <section className="grid gap-4 sm:grid-cols-2">
          {(warehousesQ.data?.items ?? []).map((w) => (
            <div key={w.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">{w.name}</span>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-xs font-mono text-slate-700">
                  {w.code}
                </span>
              </div>
              <p className="mt-1 text-sm text-slate-500">{w.location}</p>
              <p className="mt-2 text-xs text-slate-400">
                Bins: {(binsQ.data?.items ?? []).filter((b) => b.warehouseId === w.id).map((b) => b.code).join(", ") || "None"}
              </p>
            </div>
          ))}
        </section>

        {/* Live Inventory Balances */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Inventory Balances</h2>
          {balancesQ.isLoading ? (
            <div className="mt-4"><LoadingSkeleton rows={3} /></div>
          ) : !balancesQ.data?.items.length ? (
            <div className="mt-4"><EmptyState title="No balances" description="Post a goods receipt to populate stock." /></div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2">Warehouse</th>
                    <th className="py-2">SKU</th>
                    <th className="py-2">Item</th>
                    <th className="py-2">On Hand</th>
                    <th className="py-2">Reserved</th>
                    <th className="py-2">Available</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {balancesQ.data.items.map((b, idx) => (
                    <tr key={`${b.warehouseCode}-${b.sku}-${idx}`}>
                      <td className="py-2.5 text-slate-600">{b.warehouseCode}</td>
                      <td className="py-2.5 font-medium text-slate-900">{b.sku}</td>
                      <td className="py-2.5 text-slate-600">{b.itemName}</td>
                      <td className="py-2.5 text-slate-900">{b.onHand}</td>
                      <td className="py-2.5 text-amber-700">{b.reserved}</td>
                      <td className="py-2.5 font-semibold text-emerald-700">{b.available}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Goods Receipt & Stock Adjustment Forms */}
        <section className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Post Goods Receipt (Idempotent)</h2>
            <form
              onSubmit={receiptForm.handleSubmit((v) => receiptMutation.mutate(v))}
              className="mt-4 space-y-3"
            >
              <input {...receiptForm.register("receiptNumber")} placeholder="Receipt # (e.g. GR-2026-009)" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input {...receiptForm.register("purchaseOrderId")} placeholder="Purchase Order UUID" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input {...receiptForm.register("poLineId")} placeholder="PO Line UUID" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <select {...receiptForm.register("binId")} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="">Select target bin</option>
                {(binsQ.data?.items ?? []).map((b) => (
                  <option key={b.id} value={b.id}>{b.code} ({b.zone})</option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-3">
                <input {...receiptForm.register("batchNumber")} placeholder="Batch #" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                <input type="number" step="0.01" {...receiptForm.register("receivedQty")} placeholder="Qty" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <button type="submit" disabled={receiptMutation.isPending} className="w-full rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700">
                Post Goods Receipt
              </button>
            </form>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Audited Stock Adjustment</h2>
            <form
              onSubmit={adjForm.handleSubmit((v) => adjMutation.mutate(v))}
              className="mt-4 space-y-3"
            >
              <select {...adjForm.register("warehouseId")} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="">Select warehouse</option>
                {(warehousesQ.data?.items ?? []).map((w) => (
                  <option key={w.id} value={w.id}>{w.code} - {w.name}</option>
                ))}
              </select>
              <select {...adjForm.register("binId")} className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                <option value="">Select bin</option>
                {(binsQ.data?.items ?? []).map((b) => (
                  <option key={b.id} value={b.id}>{b.code}</option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-3">
                <select {...adjForm.register("itemId")} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                  <option value="">Select item</option>
                  {(itemsQ.data?.items ?? []).map((i) => (
                    <option key={i.id} value={i.id}>{i.sku}</option>
                  ))}
                </select>
                <select {...adjForm.register("unitId")} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm">
                  <option value="">Select unit</option>
                  {(unitsQ.data?.items ?? []).map((u) => (
                    <option key={u.id} value={u.id}>{u.code}</option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <input type="number" step="0.01" {...adjForm.register("deltaQty")} placeholder="Delta (+/-)" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
                <input {...adjForm.register("reason")} placeholder="Audit reason" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              </div>
              <button type="submit" disabled={adjMutation.isPending} className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
                Record Adjustment
              </button>
            </form>
          </div>
        </section>

        {/* Paginated Ledger */}
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-slate-900">Inventory Ledger</h2>
            <div className="flex items-center gap-2 text-sm">
              {canReadStock && (
                <button
                  type="button"
                  onClick={() => void handleExportCsv()}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Export Inventory CSV
                </button>
              )}
              <button
                type="button"
                disabled={ledgerPage <= 1}
                onClick={() => setLedgerPage((p) => Math.max(1, p - 1))}
                className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-50"
              >
                Prev
              </button>
              <span className="text-slate-600">
                Page {ledgerPage} of {ledgerQ.data?.totalPages ?? 1}
              </span>
              <button
                type="button"
                disabled={ledgerPage >= (ledgerQ.data?.totalPages ?? 1)}
                onClick={() => setLedgerPage((p) => p + 1)}
                className="rounded border border-slate-300 px-2.5 py-1 disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2">Movement</th>
                  <th className="py-2">Delta</th>
                  <th className="py-2">Reference</th>
                  <th className="py-2">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(ledgerQ.data?.items ?? []).map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2.5"><StatusBadge status={entry.movementType} /></td>
                    <td className={`py-2.5 font-semibold ${entry.deltaQty > 0 ? "text-emerald-700" : "text-rose-700"}`}>
                      {entry.deltaQty > 0 ? `+${entry.deltaQty}` : entry.deltaQty}
                    </td>
                    <td className="py-2.5 text-slate-600">{entry.referenceType}</td>
                    <td className="py-2.5 text-slate-600">{entry.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        {/* Barcode / QR Scan & CSV Import */}
        <section className="grid gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">Barcode / QR Scan Lookup</h2>
            <p className="mt-1 text-xs text-slate-500">
              Scan an item SKU (e.g. RM-AL-6061), batch (BATCH-AL-2026-001), or bin code (N-A1-01).
            </p>
            <div className="mt-3 flex gap-2">
              <input
                value={scanCode}
                onChange={(e) => setScanCode(e.target.value)}
                placeholder="Enter SKU, Batch #, or Bin Code"
                className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              <button
                type="button"
                disabled={!scanCode.trim() || scanMutation.isPending}
                onClick={() => scanMutation.mutate(scanCode.trim())}
                className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50"
              >
                Scan
              </button>
            </div>
            {scanResult && (
              <pre className="mt-3 max-h-44 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">
                {JSON.stringify(scanResult, null, 2)}
              </pre>
            )}
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
            <h2 className="text-base font-semibold text-slate-900">CSV Item Import (Validated)</h2>
            <textarea
              rows={4}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              className="mt-3 w-full rounded-lg border border-slate-300 p-2.5 font-mono text-xs"
            />
            <button
              type="button"
              disabled={!csvText.trim() || csvImportMutation.isPending}
              onClick={() => csvImportMutation.mutate()}
              className="mt-2 rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Import CSV Rows
            </button>
            {importReport && (
              <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-700">
                Total: {importReport.totalRows} | Accepted: <strong>{importReport.acceptedCount}</strong> | Rejected:{" "}
                <strong>{importReport.rejectedCount}</strong>
              </div>
            )}
          </div>
        </section>
      </div>
    </AuthGuard>
  );
}
