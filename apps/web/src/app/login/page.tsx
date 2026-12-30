"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { ErrorAlert } from "../../components/ui/Feedback";
import { useAuth } from "../../lib/authContext";

const loginSchema = z.object({
  email: z.string().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

type LoginFormValues = z.infer<typeof loginSchema>;

export default function LoginPage() {
  const router = useRouter();
  const { login } = useAuth();
  const [serverError, setServerError] = useState<unknown>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginFormValues>({
    resolver: zodResolver(loginSchema),
  });

  const onSubmit = async (values: LoginFormValues) => {
    setServerError(null);
    try {
      await login(values.email, values.password);
      router.push("/");
    } catch (err) {
      setServerError(err);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 px-4 py-10">
      <div className="grid w-full max-w-4xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-lg md:grid-cols-2">
        <div className="relative hidden flex-col justify-between bg-slate-900 p-8 text-white md:flex">
          <img
            src="/images/india-hub-hero.svg"
            alt="SupplySphere India Industrial Network"
            className="absolute inset-0 h-full w-full object-cover opacity-50"
          />
          <div className="relative z-10">
            <span className="rounded-full bg-amber-500/20 px-3 py-1 text-xs font-semibold text-amber-300 ring-1 ring-amber-400/30">
              SupplySphere India
            </span>
            <h2 className="mt-4 text-2xl font-bold leading-snug">
              Unified Procurement, Warehouse &amp; MRP Control
            </h2>
            <p className="mt-2 text-sm text-slate-200">
              Connecting Chakan (Pune), Sriperumbudur (Chennai), and national freight corridors in real time.
            </p>
          </div>
          <div className="relative z-10 rounded-xl bg-slate-950/70 p-4 text-xs text-slate-300 backdrop-blur">
            <p className="font-semibold text-white">Enterprise Operations Platform</p>
            <p className="mt-1">
              Append-only inventory ledger, deterministic MRP planning, and lot-level quality traceability.
            </p>
          </div>
        </div>

        <div className="p-8">
          <div className="mb-6">
            <Link href="/" className="inline-flex items-center gap-2.5 text-xl font-bold text-slate-900">
              <img src="/images/supplysphere-logo.svg" alt="SupplySphere" className="h-8 w-8" />
              <span>
                Supply<span className="text-sky-600">Sphere</span>
              </span>
            </Link>
            <h1 className="mt-4 text-2xl font-bold text-slate-900">Sign in to your account</h1>
            <p className="mt-1 text-sm text-slate-600">
              Access procurement, warehouse, production, quality, and dispatch operations.
            </p>
          </div>

          {serverError !== null && (
            <div className="mb-4">
              <ErrorAlert error={serverError} />
            </div>
          )}

          <form onSubmit={handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div>
              <label htmlFor="email" className="block text-sm font-medium text-slate-700">
                Email address
              </label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                {...register("email")}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
              />
              {errors.email && (
                <p className="mt-1 text-xs text-rose-600">{errors.email.message}</p>
              )}
            </div>

            <div>
              <label htmlFor="password" className="block text-sm font-medium text-slate-700">
                Password
              </label>
              <input
                id="password"
                type="password"
                autoComplete="current-password"
                {...register("password")}
                className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm shadow-sm focus:border-sky-500 focus:outline-none focus:ring-1 focus:ring-sky-500"
              />
              {errors.password && (
                <p className="mt-1 text-xs text-rose-600">{errors.password.message}</p>
              )}
            </div>

            <button
              type="submit"
              disabled={isSubmitting}
              className="w-full rounded-lg bg-sky-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-sky-700 disabled:opacity-60"
            >
              {isSubmitting ? "Signing in..." : "Sign In"}
            </button>
          </form>

          <p className="mt-6 text-center text-sm text-slate-600">
            Need an account?{" "}
            <Link href="/register" className="font-medium text-sky-600 hover:underline">
              Register
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
}
