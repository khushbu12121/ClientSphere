import { Badge, type Tone } from "@/components/ui";
import { titleCase } from "@/lib/format";

const leadTone: Record<string, Tone> = { NEW: "blue", CONTACTED: "purple", QUALIFIED: "green", UNQUALIFIED: "gray", CONVERTED: "amber" };
const stageTone: Record<string, Tone> = { OPEN: "blue", WON: "green", LOST: "red" };
const priorityTone: Record<string, Tone> = { LOW: "gray", MEDIUM: "blue", HIGH: "amber", URGENT: "red" };
const execTone: Record<string, Tone> = { PENDING: "blue", RUNNING: "blue", SUCCEEDED: "green", FAILED: "amber", SKIPPED: "gray", DEAD: "red" };

export const LeadStatusBadge = ({ status }: { status: string }) => <Badge tone={leadTone[status] ?? "gray"}>{titleCase(status)}</Badge>;
export const StageBadge = ({ name, type }: { name: string; type?: string }) => <Badge tone={stageTone[type ?? "OPEN"] ?? "blue"}>{name}</Badge>;
export const PriorityBadge = ({ priority }: { priority: string }) => <Badge tone={priorityTone[priority] ?? "gray"}>{titleCase(priority)}</Badge>;
export const ExecutionBadge = ({ status }: { status: string }) => <Badge tone={execTone[status] ?? "gray"}>{titleCase(status)}</Badge>;
export function ScoreBadge({ score }: { score: number }) {
  return <Badge tone={score >= 75 ? "green" : score >= 50 ? "amber" : "gray"}>{score}</Badge>;
}
