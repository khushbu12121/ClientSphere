import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { KanbanBoard, moveCard } from "@/components/kanban";
import { LoginForm } from "@/components/login-form";
import { ErrorState, Pagination, SortHeader, ToastProvider } from "@/components/ui";
import { ApiError } from "@/lib/api";
import { readHeaders } from "@/lib/csv";
import { fmtDate } from "@/lib/format";
import type { Board } from "@/lib/types";

const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace, push: vi.fn() }), usePathname: () => "/", useSearchParams: () => new URLSearchParams() }));
const login = vi.fn();
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ login }) }));

function wrap(ui: ReactNode) {
  return render(<QueryClientProvider client={new QueryClient()}><ToastProvider>{ui}</ToastProvider></QueryClientProvider>);
}

const board: Board = {
  pipeline: { id: "p", name: "Sales" },
  columns: [
    { stage: { id: "s1", name: "Prospecting", position: 0, stageType: "OPEN", defaultProbability: 10, pipelineId: "p" }, count: 1, totalAmount: 1000,
      cards: [{ id: "o1", name: "Deal A", amount: 1000, probability: 10, expectedCloseDate: "2026-12-15", stageId: "s1", version: 1, ownerId: "u", ownerName: "Riya", companyName: "Acme" }] },
    { stage: { id: "s2", name: "Proposal", position: 1, stageType: "OPEN", defaultProbability: 50, pipelineId: "p" }, count: 0, totalAmount: 0, cards: [] },
    { stage: { id: "s3", name: "Lost", position: 2, stageType: "LOST", defaultProbability: 0, pipelineId: "p" }, count: 0, totalAmount: 0, cards: [] },
  ],
};

describe("LoginForm", () => {
  beforeEach(() => { login.mockReset(); replace.mockReset(); });

  it("shows field errors and does not call the API when empty or invalid", async () => {
    const user = userEvent.setup();
    wrap(<LoginForm />);
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Email is required")).toBeInTheDocument();
    expect(screen.getByText("Password is required")).toBeInTheDocument();
    await user.type(screen.getByLabelText(/Email/), "not-an-email");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByText("Enter a valid email address")).toBeInTheDocument();
    expect(login).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/Email/)).toHaveAttribute("aria-invalid", "true");
  });

  it("shows a safe message for wrong credentials and a lockout message", async () => {
    const user = userEvent.setup();
    login.mockRejectedValueOnce(new ApiError(401, { code: "INVALID_CREDENTIALS", message: "x" }));
    wrap(<LoginForm />);
    await user.type(screen.getByLabelText(/Email/), "rep1@clientsphere.local");
    await user.type(screen.getByLabelText(/Password/), "wrong");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Email or password is incorrect.");
    login.mockRejectedValueOnce(new ApiError(423, { code: "ACCOUNT_LOCKED", message: "x" }));
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("locked for 15 minutes");
  });

  it("logs in and goes to the dashboard", async () => {
    const user = userEvent.setup();
    login.mockResolvedValueOnce(undefined);
    wrap(<LoginForm />);
    await user.type(screen.getByLabelText(/Email/), "rep1@clientsphere.local");
    await user.type(screen.getByLabelText(/Password/), "Demo@12345");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(login).toHaveBeenCalledWith("rep1@clientsphere.local", "Demo@12345");
    expect(replace).toHaveBeenCalledWith("/dashboard");
  });
});

describe("Kanban", () => {
  it("moveCard moves a card and updates counts/totals without mutating the input", () => {
    const next = moveCard(board, "o1", "s2");
    expect(next.columns[0]).toMatchObject({ count: 0, totalAmount: 0, cards: [] });
    expect(next.columns[1]).toMatchObject({ count: 1, totalAmount: 1000 });
    expect(next.columns[1]!.cards[0]).toMatchObject({ id: "o1", stageId: "s2" });
    expect(board.columns[0]!.cards).toHaveLength(1); // original untouched
    expect(moveCard(board, "o1", "s1")).toBe(board); // same stage = no-op
    expect(moveCard(board, "missing", "s2")).toBe(board);
  });

  it("keyboard users can move a card with the per-card stage menu", async () => {
    const onMove = vi.fn();
    const user = userEvent.setup();
    render(<KanbanBoard board={board} canMove onMove={onMove} />);
    await user.selectOptions(screen.getByRole("combobox", { name: "Move Deal A to stage" }), "s2");
    expect(onMove).toHaveBeenCalledWith(expect.objectContaining({ id: "o1" }), "s2");
  });

  it("read-only users get no drag handles or move menus", () => {
    render(<KanbanBoard board={board} canMove={false} onMove={vi.fn()} />);
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
    const deals = within(screen.getByRole("list", { name: "Deals in Prospecting" })).getAllByRole("listitem");
    expect(deals[0]).toHaveAttribute("draggable", "false");
  });

  it("shows amounts, owner, company, and an empty-column message", () => {
    render(<KanbanBoard board={board} canMove={false} onMove={vi.fn()} />);
    expect(screen.getByText("$1,000")).toBeInTheDocument();
    expect(screen.getByText("Acme · Riya")).toBeInTheDocument();
    expect(screen.getAllByText("No deals")).toHaveLength(2);
  });
});

describe("table helpers and states", () => {
  it("SortHeader toggles direction and exposes aria-sort", async () => {
    const onSort = vi.fn();
    const user = userEvent.setup();
    const { rerender } = render(<table><thead><tr><SortHeader label="Name" field="lastName" sort="lastName:asc" onSort={onSort} /></tr></thead></table>);
    expect(screen.getByRole("columnheader")).toHaveAttribute("aria-sort", "ascending");
    await user.click(screen.getByRole("button", { name: "Name" }));
    expect(onSort).toHaveBeenCalledWith("lastName:desc");
    rerender(<table><thead><tr><SortHeader label="Name" field="lastName" sort="score:asc" onSort={onSort} /></tr></thead></table>);
    expect(screen.getByRole("columnheader")).toHaveAttribute("aria-sort", "none");
  });

  it("Pagination disables buttons at the edges", () => {
    render(<Pagination page={1} totalPages={1} total={3} onPage={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
    expect(screen.getByText(/3 results/)).toBeInTheDocument();
  });

  it("ErrorState explains 404s without confirming access and shows the request id", () => {
    render(<ErrorState error={new ApiError(404, { code: "NOT_FOUND", message: "Lead not found", requestId: "req-42" })} />);
    expect(screen.getByRole("alert")).toHaveTextContent("Not found — it may not exist, or you may not have access.");
    expect(screen.getByText("Request id: req-42")).toBeInTheDocument();
  });
});

describe("utilities", () => {
  it("readHeaders handles BOM, quoted commas and semicolons", () => {
    expect(readHeaders('﻿First Name,"Company, Inc",Email\nA,B,C')).toEqual(["First Name", "Company, Inc", "Email"]);
    expect(readHeaders("a;b;c\n1;2;3")).toEqual(["a", "b", "c"]);
  });
  it("fmtDate never shifts a calendar date (timezone-proof)", () => {
    expect(fmtDate("2026-12-15")).toBe("15 Dec 2026");
    expect(fmtDate(null)).toBe("—");
  });
});
