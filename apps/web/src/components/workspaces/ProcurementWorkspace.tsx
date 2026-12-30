"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { apiFetch } from "../../lib/apiClient";
import { useAuth } from "../../lib/authContext";
import { EmptyState, ErrorAlert, LoadingSkeleton, StatusBadge } from "../ui/Feedback";

interface Supplier {
  id: string;
  code: string;
  name: string;
  contactEmail: string;
  status: string;
}

interface PurchaseOrder {
  id: string;
  poNumber: string;
  supplierId: string;
  warehouseId: string;
  status: string;
  totalAmount: number;
  currency: string;
}

const createPoFormSchema = z.object({
  poNumber: z.string().min(3, "PO number is required"),
  supplierId: z.string().uuid("Select a supplier"),
  warehouseId: z.string().uuid("Select a warehouse"),
  itemId: z.string().uuid("Select an item"),
  unitId: z.string().uuid("Select a unit"),
  orderedQty: z.coerce.number().positive("Quantity must be positive"),
  unitPrice: z.coerce.number().min(0, "Price must be non-negative"),
});

type CreatePoFormValues = z.infer<typeof createPoFormSchema>;

export function ProcurementWorkspace() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [actionError, setActionError] = useState<unknown>(null);

  const suppliersQ = useQuery({
    queryKey: ["suppliers"],
    queryFn: () => apiFetch<{ items: Supplier[] }>("/api/v1/suppliers"),
  });

  const posQ = useQuery({
    queryKey: ["purchase-orders", statusFilter],
    queryFn: () =>
      apiFetch<{ items: PurchaseOrder[] }>(
        `/api/v1/purchase-orders${statusFilter ? `?status=${statusFilter}` : ""}`,
      ),
  });

  const warehousesQ = useQuery({
    queryKey: ["warehouses"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string; name: string }> }>("/api/v1/warehouses"),
  });

  const itemsQ = useQuery({
    queryKey: ["items"],
    queryFn: () =>
      apiFetch<{ items: Array<{ id: string; sku: string; name: string; baseUnitId: string }> }>(
        "/api/v1/items",
      ),
  });

  const unitsQ = useQuery({
    queryKey: ["units"],
    queryFn: () => apiFetch<{ items: Array<{ id: string; code: string }> }>("/api/v1/units"),
  });

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<CreatePoFormValues>({
    resolver: zodResolver(createPoFormSchema),
  });

  const createPoMutation = useMutation({
    mutationFn: (values: CreatePoFormValues) =>
      apiFetch("/api/v1/purchase-orders", {
        method: "POST",
        body: JSON.stringify({
          poNumber: values.poNumber,
          supplierId: values.supplierId,
          warehouseId: values.warehouseId,
          lines: [
            {
              itemId: values.itemId,
              unitId: values.unitId,
              orderedQty: values.orderedQty,
              unitPrice: values.unitPrice,
            },
          ],
        }),
      }),
    onSuccess: () => {
      setActionError(null);
      reset();
      void queryClient.invalidateQueries({ queryKey: ["purchase-orders"] });
    },
    onError: (err) => setActionError(err),
  });

  const transitionMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: "submit" | "approve" | "close" }) =>
      apiFetch(`/api/v1/purchase-orders/${id}/${action}`, { method: "POST" }),
    onSuccess: () => {
      setActionError(null);
      void queryClient.invalidateQueries({ queryKey: ["purchase-orders"] });
    },
    onError: (err) => setActionError(err),
  });

  const canApprove = user?.role === "procurement_officer" || user?.role === "finance_officer";
  const approvalLimitHint =
    user?.role === "procurement_officer"
      ? "Approval limit: ₹10,000 INR"
      : user?.role === "finance_officer"
        ? "Approval limit: ₹50,000 INR"
        : "Approval restricted to Procurement/Finance Officers";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Procurement &amp; Suppliers</h1>
          <p className="mt-1 text-sm text-slate-600">{approvalLimitHint}</p>
        </div>
        <select
          aria-label="Filter purchase orders by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="">All Statuses</option>
          <option value="draft">Draft</option>
          <option value="pending_approval">Pending Approval</option>
          <option value="approved">Approved</option>
          <option value="partially_received">Partially Received</option>
          <option value="received">Received</option>
          <option value="closed">Closed</option>
        </select>
      </div>

      {actionError !== null && <ErrorAlert error={actionError} />}

      {user?.role !== "supplier" && (
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Create Purchase Order</h2>
          <form
            onSubmit={handleSubmit((vals) => createPoMutation.mutate(vals))}
            className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
          >
            <div>
              <label className="block text-xs font-medium text-slate-700">PO Number</label>
              <input
                {...register("poNumber")}
                placeholder="PO-2026-1001"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {errors.poNumber && <p className="mt-1 text-xs text-rose-600">{errors.poNumber.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Supplier</label>
              <select
                {...register("supplierId")}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select supplier</option>
                {(suppliersQ.data?.items ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.code} - {s.name}
                  </option>
                ))}
              </select>
              {errors.supplierId && <p className="mt-1 text-xs text-rose-600">{errors.supplierId.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Warehouse</label>
              <select
                {...register("warehouseId")}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select warehouse</option>
                {(warehousesQ.data?.items ?? []).map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} - {w.name}
                  </option>
                ))}
              </select>
              {errors.warehouseId && <p className="mt-1 text-xs text-rose-600">{errors.warehouseId.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Item</label>
              <select
                {...register("itemId")}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select item</option>
                {(itemsQ.data?.items ?? []).map((i) => (
                  <option key={i.id} value={i.id}>
                    {i.sku} - {i.name}
                  </option>
                ))}
              </select>
              {errors.itemId && <p className="mt-1 text-xs text-rose-600">{errors.itemId.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Unit</label>
              <select
                {...register("unitId")}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Select unit</option>
                {(unitsQ.data?.items ?? []).map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.code}
                  </option>
                ))}
              </select>
              {errors.unitId && <p className="mt-1 text-xs text-rose-600">{errors.unitId.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Ordered Qty</label>
              <input
                type="number"
                step="0.01"
                {...register("orderedQty")}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {errors.orderedQty && <p className="mt-1 text-xs text-rose-600">{errors.orderedQty.message}</p>}
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Unit Price (INR)</label>
              <input
                type="number"
                step="0.01"
                {...register("unitPrice")}
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
              />
              {errors.unitPrice && <p className="mt-1 text-xs text-rose-600">{errors.unitPrice.message}</p>}
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={isSubmitting || createPoMutation.isPending}
                className="w-full rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-60"
              >
                Create PO
              </button>
            </div>
          </form>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Purchase Orders</h2>
        {posQ.isLoading ? (
          <div className="mt-4">
            <LoadingSkeleton rows={3} />
          </div>
        ) : posQ.error ? (
          <div className="mt-4">
            <ErrorAlert error={posQ.error} />
          </div>
        ) : !posQ.data?.items.length ? (
          <div className="mt-4">
            <EmptyState title="No purchase orders" description="Create a purchase order to begin procurement." />
          </div>
        ) : (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase text-slate-500">
                <tr>
                  <th className="py-2">PO Number</th>
                  <th className="py-2">Total</th>
                  <th className="py-2">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {posQ.data.items.map((po) => (
                  <tr key={po.id}>
                    <td className="py-3 font-medium text-slate-900">{po.poNumber}</td>
                    <td className="py-3 text-slate-600">
                      {po.currency} {po.totalAmount.toLocaleString("en-IN")}
                    </td>
                    <td className="py-3">
                      <StatusBadge status={po.status} />
                    </td>
                    <td className="py-3 text-right">
                      <div className="inline-flex gap-2">
                        {po.status === "draft" && (
                          <button
                            type="button"
                            onClick={() => transitionMutation.mutate({ id: po.id, action: "submit" })}
                            className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Submit
                          </button>
                        )}
                        {(po.status === "draft" || po.status === "pending_approval") && (
                          <button
                            type="button"
                            disabled={!canApprove || transitionMutation.isPending}
                            onClick={() => transitionMutation.mutate({ id: po.id, action: "approve" })}
                            className="rounded-md bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            Approve
                          </button>
                        )}
                        {["approved", "partially_received", "received"].includes(po.status) && (
                          <button
                            type="button"
                            onClick={() => transitionMutation.mutate({ id: po.id, action: "close" })}
                            className="rounded-md border border-slate-300 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                          >
                            Close
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
