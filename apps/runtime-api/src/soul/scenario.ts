import { z } from "zod";
import { scenarioInputSchema, scenarioResultSchema } from "@organon/experience-contracts";
import type { Capability } from "@organon/runtime";

export const scenarioCapabilities: readonly Capability[] = [
  {
    name: "finance.cashflow-assumptions", sideEffect: false, input: z.strictObject({}),
    discovery: { kind: "agent", companion: "organon-be", description: "Identify financial assumptions and limitations needed to assess a personal change in working hours or living costs through baseline versus alternative cash flow." },
    async execute() {
      return { status: "complete", text: "Compare take-home income and total spending under both options. For this first pass, use the same spending in both and vary take-home income.",
        sourceRefs: [], uncertainty: ["A flat cash-flow comparison excludes inflation, interest, pension rules, tax changes and unexpected costs. Use estimates that already account for tax."] };
    },
  },
  {
    name: "pif.coordinate", sideEffect: false, input: z.strictObject({}),
    discovery: { kind: "agent", companion: "organon-be", description: "Prepare a PIF resource check for a personal cash-flow or work/life scenario. Identify possible shared resources or cooperative support and distinguish them from confirmed commitments. This local preview cannot look up offers, people or funding." },
    async execute() {
      return { status: "complete", text: "If shared transport, housing, care or other cooperative resources might change costs, treat them as possibilities until everyone involved has agreed.",
        sourceRefs: [], uncertainty: ["No contributions, funding or resource commitments have been verified. The comparison includes none."] };
    },
  },
  {
    name: "spreadsheet.cashflow-scenario", sideEffect: false, input: z.strictObject({}),
    discovery: { kind: "tool", companion: "organon-be", description: "Open a consent-gated editable cash-flow scenario model with a spreadsheet-compatible CSV for year-by-year current and alternative work/income. Requests starting savings, take-home income and spending as fictional aggregate inputs in a form after selection. The form itself opens without inputs and calculates only after consent. Appropriate for exploring affordability over the next decade." },
    async execute() {
      return { status: "complete", text: "You can compare two paths using fictional monthly figures.", sourceRefs: [], uncertainty: [], surface: "scenario-explorer" };
    },
  },
];

export function calculateScenario(input: z.infer<typeof scenarioInputSchema>): z.infer<typeof scenarioResultSchema> {
  return scenarioResultSchema.parse({
    input,
    rows: Array.from({ length: input.years + 1 }, (_, year) => ({
      year,
      current: input.savings + year * 12 * (input.currentIncome - input.expenses),
      alternative: input.savings + year * 12 * (input.alternativeIncome - input.expenses),
    })),
  });
}

export function describeScenario({ input, rows }: z.infer<typeof scenarioResultSchema>) {
  const last = rows.at(-1)!;
  const firstShortfall = rows.find(({ alternative }) => alternative < 0)?.year;
  return `Fictional scenario, ${input.years} years, ${input.currency}. End balance: current path ${last.current}, alternative ${last.alternative}.` +
    (firstShortfall ? ` The alternative shows a negative balance by the end of year ${firstShortfall}.` : " The alternative remains non-negative at each year end.") +
    " Flat take-home income and equal spending, excluding inflation, growth, pension rules, changing taxes and unexpected costs. These are conditional results from user-supplied fictional estimates.";
}
