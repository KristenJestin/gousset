import { daysBetween } from "./value";

// How long a return is measured over (#511): from the first day money moved to the day it is read,
// in years and whole months, to the nearest month, so that 23 months read "1 year and 11 months"
// rather than "a year" (docs/design/inventory.md, "Annualised return"). The page and the MCP door
// both say it.

/** A period in years and months, months from 0 to 11. */
export type Period = { readonly years: number; readonly months: number };

/** The average month, in days: a year of 365.25 days over twelve. */
const MONTH_DAYS = 365.25 / 12;

/** From `from` to `to`, both `YYYY-MM-DD`, in years and whole months, to the nearest month. */
export function periodBetween(from: string, to: string): Period {
  const months = Math.max(Math.round(daysBetween(from, to) / MONTH_DAYS), 0);

  return { years: Math.trunc(months / 12), months: months % 12 };
}
