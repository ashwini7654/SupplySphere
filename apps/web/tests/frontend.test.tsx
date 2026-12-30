import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import LoginPage from "../src/app/login/page";
import { PlanningWorkspace } from "../src/components/workspaces/PlanningWorkspace";
import { ProcurementWorkspace } from "../src/components/workspaces/ProcurementWorkspace";
import * as authContext from "../src/lib/authContext";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderWithQuery(ui: React.ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

describe("SupplySphere Frontend Component Tests", () => {
  it("validates login form inputs before submitting", async () => {
    const loginMock = vi.fn();
    vi.spyOn(authContext, "useAuth").mockReturnValue({
      user: null,
      isLoading: false,
      isAuthenticated: false,
      login: loginMock,
      register: vi.fn(),
      logout: vi.fn(),
      refreshProfile: vi.fn(),
    });

    const user = userEvent.setup();
    renderWithQuery(<LoginPage />);

    await user.type(screen.getByLabelText(/email address/i), "not-an-email");
    await user.type(screen.getByLabelText(/password/i), "short");
    await user.click(screen.getByRole("button", { name: /sign in/i }));

    expect(await screen.findByText(/enter a valid email address/i)).toBeInTheDocument();
    expect(await screen.findByText(/at least 8 characters/i)).toBeInTheDocument();
    expect(loginMock).not.toHaveBeenCalled();
  });

  it("disables PO Approve button for supplier and enables for finance_officer", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/purchase-orders")) {
        return new Response(
          JSON.stringify({
            items: [
              {
                id: "po-1",
                poNumber: "PO-2026-0002",
                supplierId: "sup-1",
                warehouseId: "wh-1",
                status: "pending_approval",
                totalAmount: 32000,
                currency: "USD",
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      return new Response(JSON.stringify({ items: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    });

    // 1. Supplier role -> Approve disabled
    vi.spyOn(authContext, "useAuth").mockReturnValue({
      user: {
        id: "u-1",
        email: "supplier@apexmetals.io",
        fullName: "Marcus Sterling",
        role: "supplier",
        permissions: ["procurement:po:read"],
        scopes: [],
      },
      isLoading: false,
      isAuthenticated: true,
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
      refreshProfile: vi.fn(),
    });

    const { unmount } = renderWithQuery(<ProcurementWorkspace />);
    const supplierApproveBtn = await screen.findByRole("button", { name: /approve/i });
    expect(supplierApproveBtn).toBeDisabled();
    unmount();

    // 2. Finance officer -> Approve enabled + $50,000 limit hint
    vi.spyOn(authContext, "useAuth").mockReturnValue({
      user: {
        id: "u-2",
        email: "finance@supplysphere.io",
        fullName: "Claire Moreau",
        role: "finance_officer",
        permissions: ["procurement:po:read", "procurement:po:approve"],
        scopes: [],
      },
      isLoading: false,
      isAuthenticated: true,
      login: vi.fn(),
      register: vi.fn(),
      logout: vi.fn(),
      refreshProfile: vi.fn(),
    });

    renderWithQuery(<ProcurementWorkspace />);
    expect(screen.getByText(/approval limit: ₹50,000 inr/i)).toBeInTheDocument();
    const financeApproveBtn = await screen.findByRole("button", { name: /approve/i });
    expect(financeApproveBtn).toBeEnabled();
  });

  it("validates MRP runner required quantity must be positive", async () => {
    const user = userEvent.setup();
    renderWithQuery(<PlanningWorkspace />);

    const qtyInput = screen.getByDisplayValue("50");
    await user.clear(qtyInput);
    await user.type(qtyInput, "0");
    await user.click(screen.getByRole("button", { name: /calculate net requirements/i }));

    await waitFor(() => {
      expect(screen.getByText(/required qty must be > 0/i)).toBeInTheDocument();
    });
  });
});
