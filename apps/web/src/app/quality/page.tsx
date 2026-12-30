"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { AuthGuard } from "../../components/AuthGuard";
import { EmptyState, ErrorAlert, LoadingSkeleton, StatusBadge } from "../../components/ui/Feedback";
import { apiFetch } from "../../lib/apiClient";

interface Inspection {
  id: string;
  inspectionNumber: string;
  referenceType: string;
  batchId: string | null;
  status: string;
  notes: string;
}

export default function QualityPage() {
  const queryClient = useQueryClient();
  const [actionError, setActionError] = useState<unknown>(null);
  const [traceBatchId, setTraceBatchId] = useState("");
  const [traceData, setTraceData] = useState<{
    batch: { batchNumber: string; sku: string; itemName: string; qcStatus: string };
    movements: Array<{ id: string; movementType: string; deltaQty: number; createdAt: string }>;
  } | null>(null);

  const inspectionsQ = useQuery({
    queryKey: ["quality-inspections"],
    queryFn: () => apiFetch<{ items: Inspection[] }>("/api/v1/quality-inspections"),
  });

  const decideMutation = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "released" | "rejected" | "scrap" }) =>
      apiFetch(`/api/v1/quality-inspections/${id}/decide`, {
        method: "POST",
        body: JSON.stringify({ decision, notes: `Decision recorded: ${decision}` }),
      }),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ["quality-inspections"] });
    },
    onError: (err) => setActionError(err),
  });

  const traceMutation = useMutation({
    mutationFn: (batchId: string) =>
      apiFetch<typeof traceData>(`/api/v1/inventory/batches/${batchId}/trace`),
    onSuccess: (data) => {
      setActionError(null);
      setTraceData(data);
    },
    onError: (err) => setActionError(err),
  });

  return (
    <AuthGuard>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Quality Control &amp; Traceability</h1>
          <p className="mt-1 text-sm text-slate-600">
            Review quarantined batches, record inspection decisions, and trace full lot history.
          </p>
        </div>

        {actionError !== null && <ErrorAlert error={actionError} />}

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Inspection Queue</h2>
          {inspectionsQ.isLoading ? (
            <div className="mt-4"><LoadingSkeleton rows={3} /></div>
          ) : !inspectionsQ.data?.items.length ? (
            <div className="mt-4"><EmptyState title="No inspections" description="Production outputs and receipts requiring QC appear here." /></div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                  <tr>
                    <th className="py-2">Inspection #</th>
                    <th className="py-2">Source</th>
                    <th className="py-2">Status</th>
                    <th className="py-2 text-right">Decisions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inspectionsQ.data.items.map((qc) => (
                    <tr key={qc.id}>
                      <td className="py-3 font-medium text-slate-900">{qc.inspectionNumber}</td>
                      <td className="py-3 text-slate-600">{qc.referenceType}</td>
                      <td className="py-3"><StatusBadge status={qc.status} /></td>
                      <td className="py-3 text-right">
                        <div className="inline-flex gap-2">
                          {qc.batchId && (
                            <button
                              type="button"
                              onClick={() => {
                                setTraceBatchId(qc.batchId!);
                                traceMutation.mutate(qc.batchId!);
                              }}
                              className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            >
                              Trace Batch
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => decideMutation.mutate({ id: qc.id, decision: "released" })}
                            className="rounded bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700"
                          >
                            Release
                          </button>
                          <button
                            type="button"
                            onClick={() => decideMutation.mutate({ id: qc.id, decision: "rejected" })}
                            className="rounded bg-rose-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-rose-700"
                          >
                            Reject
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

        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Batch Traceability Lookup</h2>
          <div className="mt-4 flex gap-3">
            <input
              value={traceBatchId}
              onChange={(e) => setTraceBatchId(e.target.value)}
              placeholder="Enter Batch UUID"
              className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm"
            />
            <button
              type="button"
              disabled={!traceBatchId || traceMutation.isPending}
              onClick={() => traceMutation.mutate(traceBatchId)}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50"
            >
              Trace
            </button>
          </div>
          {traceData && (
            <div className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-900">
                  {traceData.batch.batchNumber} ({traceData.batch.sku})
                </span>
                <StatusBadge status={traceData.batch.qcStatus} />
              </div>
              <ul className="mt-3 space-y-1 text-xs text-slate-600">
                {traceData.movements.map((m) => (
                  <li key={m.id}>
                    {m.movementType}: {m.deltaQty > 0 ? `+${m.deltaQty}` : m.deltaQty}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </AuthGuard>
  );
}
