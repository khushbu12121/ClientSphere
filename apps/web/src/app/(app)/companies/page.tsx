"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import Link from "next/link";
import { PageHeader, ErrorState, EmptyState, Table, Th, Pagination, TableSkeleton } from "@/components/ui";
import { api, qs, type Page } from "@/lib/api";
import type { Company } from "@/lib/types";

export default function CompaniesPage() {
  const [page, setPage] = useState(1);

  const q = useQuery({
    queryKey: ["companies", page],
    queryFn: () => api<Page<Company>>(`/companies${qs({ page, pageSize: 25 })}`),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader title="Companies" />

      {q.isLoading && <TableSkeleton />}
      {q.error && <ErrorState error={q.error} onRetry={() => q.refetch()} />}

      {q.data?.data.length === 0 && <EmptyState title="No companies found" />}

      {q.data && q.data.data.length > 0 && (
        <>
          <Table>
            <thead>
              <tr>
                <Th>Company</Th>
                <Th>Domain</Th>
                <Th>Industry</Th>
                <Th>Employees</Th>
                <Th>Website</Th>
              </tr>
            </thead>
            <tbody>
              {q.data.data.map((company) => (
                <tr key={company.id}>
                  <td className="px-3 py-3">
                    <Link className="font-medium text-brand-600 hover:underline" href={`/companies/${company.id}`}>
                      {company.name}
                    </Link>
                  </td>
                  <td className="px-3 py-3">{company.domain ?? "—"}</td>
                  <td className="px-3 py-3">{company.industry ?? "—"}</td>
                  <td className="px-3 py-3">{company.employeeCount?.toLocaleString() ?? "—"}</td>
                  <td className="px-3 py-3">
                    {company.website ? (
                      <a href={company.website} target="_blank" rel="noreferrer" className="text-brand-600 hover:underline">
                        Visit
                      </a>
                    ) : "—"}
                  </td>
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
