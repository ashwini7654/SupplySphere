"use client";

import { AuthGuard } from "../../components/AuthGuard";
import { ProcurementWorkspace } from "../../components/workspaces/ProcurementWorkspace";

export default function ProcurementPage() {
  return (
    <AuthGuard>
      <ProcurementWorkspace />
    </AuthGuard>
  );
}
