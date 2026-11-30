
"use client";

import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Link from "next/link";
import {
  Button,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Modal,
  PageHeader,
  Pagination,
  Select,
  Table,
  TableSkeleton,
  Th,
  errorMessage,
  useToast,
} from "@/components/ui";
import { api, qs, type Page } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import type { Lead } from "@/lib/types";

type LeadForm = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  companyName: string;
  jobTitle: string;
  source: string;
};

const EMPTY_FORM: LeadForm = {
  firstName: "",
  lastName: "",
  email: "",
  phone: "",
  companyName: "",
  jobTitle: "",
  source: "manual",
};

export default function LeadsPage() {
  const [page, setPage] = useState(1);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<LeadForm>({ ...EMPTY_FORM });
  const [formError, setFormError] = useState<string>();
  const qc = useQueryClient();
  const router = useRouter();
  const toast = useToast();
  const { can } = useAuth();

  const q = useQuery({
    queryKey: ["leads", page],
    queryFn: () => api<Page<Lead>>(`/leads${qs({ page, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });

  const create = useMutation({
    mutationFn: () =>
      api<{ data: Lead }>("/leads", {
        method: "POST",
        json: {
          firstName: form.firstName.trim(),
          lastName: form.lastName.trim(),
          email: form.email.trim() || undefined,
          phone: form.phone.trim() || undefined,
          companyName: form.companyName.trim() || undefined,
          jobTitle: form.jobTitle.trim() || undefined,
          source: form.source,
        },
      }),
    onSuccess: (result) => {
      qc.invalidateQueries({ queryKey: ["leads"] });
      toast("success", "Lead created");
      setCreating(false);
      setForm({ ...EMPTY_FORM });
      setFormError(undefined);
      router.push(`/leads/${result.data.id}`);
    },
    onError: (error) => {
      setFormError(errorMessage(error));
    },
  });

  const bind = (key: keyof LeadForm) => ({
    value: form[key],
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
      setForm((previous) => ({ ...previous, [key]: e.target.value }));
      setFormError(undefined);
    },
  });

  const submit = () => {
    if (!form.firstName.trim()) return setFormError("First name is required");
    if (!form.lastName.trim()) return setFormError("Last name is required");
    if (!form.email.trim() && !form.phone.trim()) {
      return setFormError("Either email or phone is required");
    }
    setFormError(undefined);
    create.mutate();
  };

  const closeModal = () => {
    setCreating(false);
    setFormError(undefined);
  };

  return (
    <>
      <PageHeader
        title="Leads"
        actions={
          can("lead:write") && (
            <Button onClick={() => setCreating(true)}>
              New lead
            </Button>
          )
        }
      />

      {q.isLoading && <TableSkeleton />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}
      {q.data?.data.length === 0 && <EmptyState title="No leads found" />}

      {q.data && q.data.data.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Email</Th>
                <Th>Company</Th>
                <Th>Status</Th>
                <Th>Score</Th>
              </tr>
            </thead>
            <tbody>
              {q.data.data.map((lead) => (
                <tr key={lead.id}>
                  <td className="px-3 py-3">
                    <Link
                      className="font-medium text-brand-600 hover:underline"
                      href={`/leads/${lead.id}`}
                    >
                      {lead.firstName} {lead.lastName}
                    </Link>
                  </td>
                  <td className="px-3 py-3">{lead.email ?? "—"}</td>
                  <td className="px-3 py-3">{lead.companyName ?? "—"}</td>
                  <td className="px-3 py-3">{lead.status}</td>
                  <td className="px-3 py-3">{lead.score}</td>
                </tr>
              ))}
            </tbody>
          </Table>

          <Pagination
            page={q.data.meta.page}
            totalPages={q.data.meta.totalPages}
            total={q.data.meta.total}
            onPage={setPage}
          />
        </>
      )}

      <Modal
        open={creating}
        onClose={closeModal}
        title="New lead"
        footer={
          <>
            <Button variant="secondary" onClick={closeModal}>
              Cancel
            </Button>
            <Button loading={create.isPending} onClick={submit}>
              Create lead
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="First name" required>
            {(id) => <Input id={id} {...bind("firstName")} />}
          </Field>

          <Field label="Last name" required>
            {(id) => <Input id={id} {...bind("lastName")} />}
          </Field>

          <Field label="Email">
            {(id) => <Input id={id} type="email" {...bind("email")} />}
          </Field>

          <Field label="Phone">
            {(id) => <Input id={id} {...bind("phone")} />}
          </Field>

          <Field label="Company">
            {(id) => <Input id={id} {...bind("companyName")} />}
          </Field>

          <Field label="Job title">
            {(id) => <Input id={id} {...bind("jobTitle")} />}
          </Field>

          <Field label="Source">
            {(id) => (
              <Select id={id} {...bind("source")}>
                <option value="manual">Manual</option>
                <option value="website">Website</option>
                <option value="referral">Referral</option>
                <option value="linkedin">LinkedIn</option>
                <option value="trade_show">Trade show</option>
                <option value="lead_capture">Lead capture</option>
              </Select>
            )}
          </Field>
        </div>

        {formError && (
          <p role="alert" className="mt-4 text-sm text-red-600">
            {formError}
          </p>
        )}
      </Modal>
    </>
  );
}
