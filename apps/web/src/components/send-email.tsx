"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge, Button, Field, Input, Modal, Textarea, errorMessage, useToast } from "@/components/ui";
import { api } from "@/lib/api";

export function SendEmailModal({ open, onClose, recipient, to }: { open: boolean; onClose: () => void; recipient: { contactId?: string; leadId?: string }; to: string }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  // One key per opened dialog: double-clicking "Send" can never send twice.
  const [idemKey] = useState(() => `email-${crypto.randomUUID()}`);
  const send = useMutation({
    mutationFn: () => api("/integrations/email/send", { method: "POST", json: { ...recipient, subject, body }, headers: { "idempotency-key": idemKey } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["activities"] }); toast("success", "Email recorded in the sandbox outbox (not delivered)"); onClose(); },
    onError: (e) => toast("error", errorMessage(e)),
  });
  return (
    <Modal open={open} onClose={onClose} title="Send email" footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button disabled={!subject.trim()} loading={send.isPending} onClick={() => send.mutate()}>Send</Button></>}>
      <div className="space-y-4">
        <p className="text-sm"><Badge tone="amber">Sandbox</Badge> <span className="text-slate-600 dark:text-slate-300">Stored and logged as an activity; nothing is delivered.</span></p>
        <p className="text-sm text-slate-500">To: {to}</p>
        <Field label="Subject" required>{(id) => <Input id={id} value={subject} onChange={(e) => setSubject(e.target.value)} />}</Field>
        <Field label="Message">{(id) => <Textarea id={id} rows={6} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}
