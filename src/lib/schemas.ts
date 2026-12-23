import { z } from "zod";
import { isValidTimeZone } from "@/lib/timezone";

export const activityTypeSchema = z.enum([
  "PRODUCTIVE",
  "RESTORATIVE",
  "ESSENTIAL",
  "ENTERTAINMENT",
]);

export const recurrenceRuleSchema = z.enum(["NONE", "DAILY", "WEEKLY"]);
export const recurrenceDaysSchema = z.array(z.number().int().min(0).max(6)).max(7);
export const subtaskInputSchema = z.object({
  id: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1, "Subtask title is required").max(160),
  completed: z.boolean().optional(),
});

export const subtaskChangesSchema = z.object({
  add: z.array(subtaskInputSchema.omit({ id: true })).max(30).optional(),
  update: z
    .array(
      z
        .object({
          id: z.string().trim().min(1),
          title: z.string().trim().min(1, "Subtask title is required").max(160).optional(),
          completed: z.boolean().optional(),
        })
        .refine(
          (v) => v.title !== undefined || v.completed !== undefined,
          "Provide title or completed when updating a subtask"
        )
    )
    .max(30)
    .optional(),
  deleteIds: z.array(z.string().trim().min(1)).max(30).optional(),
});

export const loginSchema = z.object({
  password: z.string().min(1, "Enter your password").max(200),
});

export const createActivitySchema = z.object({
  title: z.string().trim().min(1, "Activity title is required").max(140),
  category: z.string().trim().max(80).optional(),
  type: activityTypeSchema.optional(),
  predictedType: activityTypeSchema.optional(),
  predictionConfidence: z.number().min(0).max(1).optional(),
  priority: z.number().finite().optional(),
  estimateMin: z.number().finite().optional(),
  deadline: z.string().nullable().optional(),
  recurrence: recurrenceRuleSchema.optional(),
  recurrenceDays: recurrenceDaysSchema.optional(),
  isBreak: z.boolean().optional(),
  subtasks: z.array(subtaskInputSchema).max(30).optional(),
});

export const updateActivityBodySchema = z.union([
  z.object({
    restore: z.literal(true),
  }),
  z.object({
    restore: z.literal(false).optional(),
    title: z.string().trim().min(1, "Activity title cannot be empty").max(140).optional(),
    category: z.string().trim().max(80).optional(),
    type: activityTypeSchema.optional(),
    priority: z.number().finite().optional(),
    estimateMin: z.number().finite().optional(),
    deadline: z.string().nullable().optional(),
    recurrence: recurrenceRuleSchema.optional(),
    recurrenceDays: recurrenceDaysSchema.optional(),
    subtasks: z.array(subtaskInputSchema).max(30).optional(),
    subtaskChanges: subtaskChangesSchema.optional(),
  }),
]);

export const subtaskActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("add"),
    title: z.string().trim().min(1, "Subtask title is required").max(160),
  }),
  z.object({
    action: z.literal("toggle"),
    subtaskId: z.string().trim().min(1, "subtaskId is required"),
    completed: z.boolean(),
  }),
  z.object({
    action: z.literal("delete"),
    subtaskId: z.string().trim().min(1, "subtaskId is required"),
  }),
]);

export const queueActionSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("rotate") }),
  z.object({ action: z.literal("smartRotate") }),
  z.object({ action: z.literal("prioritize") }),
  z.object({ action: z.literal("syncRecurring") }),
  z.object({ action: z.literal("complete") }),
  z.object({ action: z.literal("pause"), id: z.string().trim().min(1, "Activity id is required") }),
  z.object({ action: z.literal("resume"), id: z.string().trim().min(1, "Activity id is required") }),
  z.object({
    action: z.literal("reorder"),
    id: z.string().trim().min(1, "Activity id is required"),
    newIndex: z.number().int().min(0),
  }),
]);

export const timerActionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("start"),
    activityId: z.string().trim().min(1).optional(),
    durationMs: z.number().finite().optional(),
  }),
  z.object({ action: z.literal("pause") }),
  z.object({ action: z.literal("reset") }),
  z.object({
    action: z.literal("setDuration"),
    durationMs: z.number().finite(),
  }),
  z.object({ action: z.literal("completeSession") }),
]);

export const profileUpdateSchema = z
  .object({
    dailyGoal: z.number().finite().optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .refine((tz) => isValidTimeZone(tz), "Invalid IANA timezone")
      .optional(),
  })
  .refine(
    (v) => v.dailyGoal !== undefined || v.timezone !== undefined,
    "Provide dailyGoal or timezone to update"
  );

export const mlPredictSchema = z.object({
  title: z.string().trim().min(1, "Activity title is required for classification").max(200),
  category: z.string().trim().max(100).optional(),
});

export const mlFeedbackSchema = z.object({
  title: z.string().trim().min(1, "Activity title is required").max(200),
  category: z.string().trim().max(100).optional(),
  predictedType: activityTypeSchema.optional(),
  correctedType: activityTypeSchema,
  confidence: z.number().min(0).max(1).optional(),
  isCorrection: z.boolean().optional(),
});

export const sessionNoteSchema = z.object({
  note: z.string().trim().max(500, "Session note must be 500 characters or fewer"),
});
