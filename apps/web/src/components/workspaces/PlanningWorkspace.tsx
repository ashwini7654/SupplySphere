"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { apiFetch } from "../../lib/apiClient";
import { ErrorAlert, StatusBadge } from "../ui/Feedback";

const mrpFormSchema = z.object({
  itemId: z.string().min(1, "Item ID is required"),
  sku: z.string().min(1, "SKU is required"),
  requiredQty: z.coerce.number().positive("Required qty must be > 0"),
  onHandQty: z.coerce.number().min(0),
  reservedQty: z.coerce.number().min(0),
  openPoQty: z.coerce.number().min(0),
  safetyStock: z.coerce.number().min(0),
  reorderPoint: z.coerce.number().min(0),
});

const forecastFormSchema = z.object({
  sku: z.string().min(1, "SKU is required"),
  historyCsv: z.string().min(3, "Enter at least 3 comma-separated demand numbers"),
  method: z.enum(["moving_average", "weighted_average"]),
  windowSize: z.coerce.number().int().min(2).max(24),
  seasonalityMultiplier: z.coerce.number().positive().max(5),
});

const capacityFormSchema = z.object({
  workCenterName: z.string().min(2),
  availableHours: z.coerce.number().min(0),
  maxUnits: z.coerce.number().min(0),
  plannedUnits: z.coerce.number().positive(),
  hoursPerUnit: z.coerce.number().positive(),
});

export function PlanningWorkspace() {
  const [error, setError] = useState<unknown>(null);
  const [mrpResult, setMrpResult] = useState<{
    shortage_count: number;
    assumptions_applied: string[];
    items: Array<{
      sku: string;
      gross_requirement: number;
      available_stock: number;
      net_requirement: number;
      is_shortage: boolean;
      explanation: string;
    }>;
  } | null>(null);

  const [forecastResult, setForecastResult] = useState<{
    base_demand: number;
    seasonality_adjusted_demand: number;
    methodology_notes: string;
  } | null>(null);

  const [capacityResult, setCapacityResult] = useState<{
    overloaded_count: number;
    evaluations: Array<{
      name: string;
      planned_hours: number;
      available_hours: number;
      utilization_pct: number;
      is_overloaded: boolean;
      overload_reasons: string[];
    }>;
  } | null>(null);

  const mrpForm = useForm<z.infer<typeof mrpFormSchema>>({
    resolver: zodResolver(mrpFormSchema),
    defaultValues: {
      itemId: "item-rm-al-6061",
      sku: "RM-AL-6061",
      requiredQty: 50,
      onHandQty: 30,
      reservedQty: 5,
      openPoQty: 10,
      safetyStock: 10,
      reorderPoint: 20,
    },
  });

  const forecastForm = useForm<z.infer<typeof forecastFormSchema>>({
    resolver: zodResolver(forecastFormSchema),
    defaultValues: {
      sku: "FG-PUMP-X1",
      historyCsv: "12, 15, 18, 21",
      method: "weighted_average",
      windowSize: 3,
      seasonalityMultiplier: 1.15,
    },
  });

  const capacityForm = useForm<z.infer<typeof capacityFormSchema>>({
    resolver: zodResolver(capacityFormSchema),
    defaultValues: {
      workCenterName: "CNC Cell A",
      availableHours: 40,
      maxUnits: 100,
      plannedUnits: 35,
      hoursPerUnit: 1.25,
    },
  });

  const mrpMutation = useMutation({
    mutationFn: (v: z.infer<typeof mrpFormSchema>) =>
      apiFetch<typeof mrpResult>("/planning/v1/mrp/run", {
        method: "POST",
        body: JSON.stringify({
          demands: [{ item_id: v.itemId, sku: v.sku, required_qty: v.requiredQty }],
          inventory: [
            {
              item_id: v.itemId,
              sku: v.sku,
              on_hand_qty: v.onHandQty,
              reserved_qty: v.reservedQty,
              open_po_qty: v.openPoQty,
              safety_stock: v.safetyStock,
              reorder_point: v.reorderPoint,
            },
          ],
        }),
      }),
    onSuccess: (data) => {
      setError(null);
      setMrpResult(data);
    },
    onError: (err) => setError(err),
  });

  const forecastMutation = useMutation({
    mutationFn: (v: z.infer<typeof forecastFormSchema>) => {
      const parsed = v.historyCsv
        .split(",")
        .map((s) => Number(s.trim()))
        .filter((n) => !Number.isNaN(n));
      return apiFetch<typeof forecastResult>("/planning/v1/forecast/baseline", {
        method: "POST",
        body: JSON.stringify({
          item_id: "forecast-item",
          sku: v.sku,
          historical_demand: parsed,
          method: v.method,
          window_size: v.windowSize,
          seasonality_multiplier: v.seasonalityMultiplier,
          periods_ahead: 3,
        }),
      });
    },
    onSuccess: (data) => {
      setError(null);
      setForecastResult(data);
    },
    onError: (err) => setError(err),
  });

  const capacityMutation = useMutation({
    mutationFn: (v: z.infer<typeof capacityFormSchema>) =>
      apiFetch<typeof capacityResult>("/planning/v1/capacity/check", {
        method: "POST",
        body: JSON.stringify({
          work_centers: [
            {
              work_center_id: "wc-1",
              name: v.workCenterName,
              available_hours: v.availableHours,
              max_units: v.maxUnits,
            },
          ],
          planned_orders: [
            {
              work_order_id: "wo-sim-1",
              work_center_id: "wc-1",
              planned_units: v.plannedUnits,
              hours_per_unit: v.hoursPerUnit,
            },
          ],
        }),
      }),
    onSuccess: (data) => {
      setError(null);
      setCapacityResult(data);
    },
    onError: (err) => setError(err),
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">MRP, Forecasting &amp; Capacity Planning</h1>
        <p className="mt-1 text-sm text-slate-600">
          Interactive planning simulations powered by the FastAPI MRP engine.
        </p>
      </div>

      {error !== null && <ErrorAlert error={error} />}

      <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-base font-semibold text-slate-900">Interactive MRP Runner</h2>
        <form
          onSubmit={mrpForm.handleSubmit((v) => mrpMutation.mutate(v))}
          className="mt-4 grid gap-3 sm:grid-cols-4"
        >
          <div>
            <label className="block text-xs font-medium text-slate-700">SKU</label>
            <input {...mrpForm.register("sku")} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            {mrpForm.formState.errors.sku && <p className="mt-1 text-xs text-rose-600">{mrpForm.formState.errors.sku.message}</p>}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Required Qty</label>
            <input type="number" step="0.01" {...mrpForm.register("requiredQty")} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            {mrpForm.formState.errors.requiredQty && <p className="mt-1 text-xs text-rose-600">{mrpForm.formState.errors.requiredQty.message}</p>}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">On Hand Qty</label>
            <input type="number" step="0.01" {...mrpForm.register("onHandQty")} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700">Safety Stock</label>
            <input type="number" step="0.01" {...mrpForm.register("safetyStock")} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div className="sm:col-span-4">
            <button type="submit" disabled={mrpMutation.isPending} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700">
              Calculate Net Requirements
            </button>
          </div>
        </form>

        {mrpResult && (
          <div className="mt-4 space-y-3 border-t border-slate-200 pt-4">
            <p className="text-xs text-slate-500">
              Assumptions: {mrpResult.assumptions_applied.join(" | ")}
            </p>
            {mrpResult.items.map((item) => (
              <div key={item.sku} className="rounded-lg border border-slate-100 bg-slate-50 p-4 text-sm">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-900">{item.sku}</span>
                  <StatusBadge status={item.is_shortage ? "rejected" : "released"} />
                </div>
                <p className="mt-1 text-slate-700">
                  Gross: {item.gross_requirement} | Available: {item.available_stock} | Net Shortage:{" "}
                  <strong>{item.net_requirement}</strong>
                </p>
                <p className="mt-1 text-xs text-slate-500">{item.explanation}</p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Baseline Demand Forecast</h2>
          <form onSubmit={forecastForm.handleSubmit((v) => forecastMutation.mutate(v))} className="mt-4 space-y-3">
            <input {...forecastForm.register("sku")} placeholder="SKU" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <input {...forecastForm.register("historyCsv")} placeholder="10, 15, 20, 25" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <div className="grid grid-cols-3 gap-2">
              <select {...forecastForm.register("method")} className="rounded-lg border border-slate-300 bg-white px-2 py-2 text-sm">
                <option value="weighted_average">Weighted</option>
                <option value="moving_average">Moving Avg</option>
              </select>
              <input type="number" {...forecastForm.register("windowSize")} placeholder="Window" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input type="number" step="0.05" {...forecastForm.register("seasonalityMultiplier")} placeholder="Seasonality" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <button type="submit" className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
              Compute Forecast
            </button>
          </form>
          {forecastResult && (
            <div className="mt-4 rounded-lg bg-slate-50 p-3 text-sm">
              <p>Base: <strong>{forecastResult.base_demand}</strong> | Adjusted: <strong>{forecastResult.seasonality_adjusted_demand}</strong></p>
              <p className="mt-1 text-xs text-slate-500">{forecastResult.methodology_notes}</p>
            </div>
          )}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-base font-semibold text-slate-900">Capacity Overload Checker</h2>
          <form onSubmit={capacityForm.handleSubmit((v) => capacityMutation.mutate(v))} className="mt-4 space-y-3">
            <input {...capacityForm.register("workCenterName")} placeholder="Work center name" className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            <div className="grid grid-cols-2 gap-3">
              <input type="number" {...capacityForm.register("availableHours")} placeholder="Available hours" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input type="number" {...capacityForm.register("maxUnits")} placeholder="Max units" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input type="number" {...capacityForm.register("plannedUnits")} placeholder="Planned units" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
              <input type="number" step="0.1" {...capacityForm.register("hoursPerUnit")} placeholder="Hours/unit" className="rounded-lg border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <button type="submit" className="w-full rounded-lg bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800">
              Check Capacity
            </button>
          </form>
          {capacityResult && (
            <div className="mt-4 space-y-2">
              {capacityResult.evaluations.map((ev) => (
                <div key={ev.name} className="rounded-lg bg-slate-50 p-3 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">{ev.name}</span>
                    <StatusBadge status={ev.is_overloaded ? "rejected" : "released"} />
                  </div>
                  <p className="mt-1 text-xs text-slate-600">
                    Utilization: {ev.utilization_pct}% ({ev.planned_hours}h / {ev.available_hours}h)
                  </p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
