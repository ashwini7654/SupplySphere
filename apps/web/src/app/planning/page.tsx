"use client";

import { AuthGuard } from "../../components/AuthGuard";
import { PlanningWorkspace } from "../../components/workspaces/PlanningWorkspace";

export default function PlanningPage() {
  return (
    <AuthGuard>
      <PlanningWorkspace />
    </AuthGuard>
  );
}
