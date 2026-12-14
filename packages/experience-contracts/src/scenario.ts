import { z } from "zod";

const amount = z.number().int().min(0).max(1_000_000);
export const scenarioInputSchema = z.strictObject({
  consent: z.literal(true),
  currency: z.enum(["GBP", "EUR", "USD"]),
  years: z.number().int().min(1).max(10),
  savings: amount,
  currentIncome: amount,
  alternativeIncome: amount,
  expenses: amount,
});
const balance = z.number().int().min(-120_000_000).max(121_000_000);
export const scenarioResultSchema = z.strictObject({
  input: scenarioInputSchema,
  rows: z.array(z.strictObject({ year: z.number().int().min(0).max(10), current: balance, alternative: balance })).min(2).max(11),
});
export const scenarioSurfaceSchema = z.strictObject({
  calculateActionId: z.uuid(),
  shareActionId: z.uuid().optional(),
  result: scenarioResultSchema.optional(),
});
