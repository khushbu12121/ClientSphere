
"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import Link from "next/link";
import { PageHeader, ErrorState, EmptyState, Table, Th, Pagination, TableSkeleton } from "@/components/ui";
import { api, qs, type Page } from "@/lib/api";
import type { Contact } from "@/lib/types";

export default function ContactsPage() {
  const [page, setPage] = useState(1);

  const q = useQuery({
    queryKey: ["contacts", page],
    queryFn: () => api<Page<Contact>>(`/contacts${qs({ page, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader title="Contacts" />

      {q.isLoading && <TableSkeleton />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}

      {q.data?.data.length === 0 && <EmptyState title="No contacts found" />}

      {q.data && q.data.data.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Name</Th>
                <Th>Email</Th>
                <Th>Phone</Th>
                <Th>Job Title</Th>
              </tr>
            </thead>
            <tbody>
              {q.data.data.map((contact) => (
                <tr key={contact.id}>
                  <td className="px-3 py-3">
                    <Link className="font-medium text-brand-600 hover:underline" href={`/contacts/${contact.id}`}>
                      {contact.firstName} {contact.lastName}
                    </Link>
                  </td>
                  <td className="px-3 py-3">{contact.email ?? "—"}</td>
                  <td className="px-3 py-3">{contact.phone ?? "—"}</td>
                  <td className="px-3 py-3">{contact.jobTitle ?? "—"}</td>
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
    </>
  );
}
