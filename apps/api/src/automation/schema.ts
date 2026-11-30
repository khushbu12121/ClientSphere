/** Workflow configuration schema — shared by the workflows API (validation on save) and the engine. */
import { z } from "zod";

export const TRIGGERS = ["LEAD_CREATED", "LEAD_STATUS_CHANGED", "OPPORTUNITY_CREATED", "OPPORTUNITY_STAGE_CHANGED", "TASK_OVERDUE", "ACTIVITY_CREATED"] as const;

const scalar = z.union([z.string().max(200), z.number(), z.boolean()]);

export const conditionSchema = z.discriminatedUnion("op", [
  z.object({ field: z.string().min(1).max(60), op: z.enum(["eq", "neq"]), value: scalar.nullable() }),
  z.object({ field: z.string().min(1).max(60), op: z.enum(["gt", "gte", "lt", "lte"]), value: z.number() }),
  z.object({ field: z.string().min(1).max(60), op: z.enum(["in", "not_in"]), value: z.array(scalar).min(1).max(50) }),
  z.object({ field: z.string().min(1).max(60), op: z.literal("contains"), value: z.string().min(1).max(200) }),
  z.object({ field: z.string().min(1).max(60), op: z.enum(["is_empty", "is_not_empty"]) }),
]);
export type Condition = z.infer<typeof conditionSchema>;

const delay = { delayMinutes: z.number().int().min(1).max(60 * 24 * 30).optional() };
export const actionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("assign_owner"), userId: z.string().uuid(), ...delay }),
  z.object({ type: z.literal("change_status"), status: z.enum(["NEW", "CONTACTED", "QUALIFIED", "UNQUALIFIED"]), ...delay }),
  z.object({
    type: z.literal("create_task"),
    title: z.string().trim().min(1).max(200),
    dueInHours: z.number().min(0).max(24 * 365).default(24),
    priority: z.enum(["LOW", "MEDIUM", "HIGH", "URGENT"]).default("MEDIUM"),
    assignTo: z.union([z.literal("owner"), z.string().uuid()]).default("owner"),
    ...delay,
  }),
  z.object({
    type: z.literal("send_sandbox_email"),
    to: z.union([z.literal("owner"), z.literal("record"), z.string().email()]),
    subject: z.string().trim().min(1).max(200),
    body: z.string().max(5000).optional(),
    ...delay,
  }),
  z.object({
    // A delayed follow-up task: runs `delayMinutes` after the trigger.
    type: z.literal("schedule_follow_up"),
    delayMinutes: z.number().int().min(1).max(60 * 24 * 30),
    title: z.string().trim().min(1).max(200),
    dueInHours: z.number().min(0).max(24 * 365).default(24),
  }),
  z.object({ type: z.literal("create_activity"), activityType: z.enum(["CALL", "MEETING", "EMAIL", "NOTE", "FOLLOW_UP"]), subject: z.string().trim().min(1).max(200), ...delay }),
]);
export type Action = z.infer<typeof actionSchema>;

export const workflowSchema = z.object({
  name: z.string().trim().min(1).max(120),
  trigger: z.enum(TRIGGERS),
  conditions: z.array(conditionSchema).max(20).default([]),
  actions: z.array(actionSchema).min(1).max(10),
  isActive: z.boolean().default(true),
  maxExecutionsPerRecord: z.number().int().min(1).max(100).default(5),
});

/** Which actions make sense for which trigger's entity. */
export const ACTIONS_FOR_ENTITY: Record<string, Action["type"][]> = {
  LEAD: ["assign_owner", "change_status", "create_task", "send_sandbox_email", "schedule_follow_up", "create_activity"],
  OPPORTUNITY: ["assign_owner", "create_task", "send_sandbox_email", "schedule_follow_up", "create_activity"],
  TASK: ["create_task", "send_sandbox_email", "schedule_follow_up"],
  ACTIVITY: ["create_task", "send_sandbox_email", "schedule_follow_up"],
};
export const ENTITY_FOR_TRIGGER: Record<(typeof TRIGGERS)[number], "LEAD" | "OPPORTUNITY" | "TASK" | "ACTIVITY"> = {
  LEAD_CREATED: "LEAD", LEAD_STATUS_CHANGED: "LEAD", OPPORTUNITY_CREATED: "OPPORTUNITY",
  OPPORTUNITY_STAGE_CHANGED: "OPPORTUNITY", TASK_OVERDUE: "TASK", ACTIVITY_CREATED: "ACTIVITY",
};
