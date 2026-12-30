"use client";

import { Lock } from "lucide-react";
import Link from "next/link";
import React from "react";
import { useAuth } from "../lib/authContext";
import { LoadingSkeleton } from "./ui/Feedback";

export function AuthGuard({ children }: { children: React.ReactNode }) {
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return <LoadingSkeleton rows={4} />;
  }

  if (!isAuthenticated) {
    return (
      <div className="mx-auto my-12 max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center shadow-sm">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-sky-50 text-sky-600">
          <Lock className="h-6 w-6" />
        </div>
        <h2 className="mt-4 text-lg font-semibold text-slate-900">
          Sign in required
        </h2>
        <p className="mt-2 text-sm text-slate-600">
          Authenticate with a SupplySphere operator account to access this operational workspace.
        </p>
        <div className="mt-6 flex justify-center gap-3">
          <Link
            href="/login"
            className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
          >
            Sign In
          </Link>
          <Link
            href="/register"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Create Account
          </Link>
        </div>
      </div>
    );
  }

  return <>{children}</>;
}
