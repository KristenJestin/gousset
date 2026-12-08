import type { AccountCredits } from "@gousset/core";
import { describe, expect, test } from "vite-plus/test";

import {
  benefitCreditsOf,
  creditExpiryTag,
  creditOrderLabel,
  expiringFigure,
} from "./benefit-credits";

const eur = (minor: number) => ({ minor, currency: "EUR" });

const CREDITS: AccountCredits = {
  order: "oldest_first",
  open: [
    {
      lineId: null,
      creditedOn: null,
      label: null,
      amount: eur(2000),
      left: eur(500),
      expiresOn: null,
    },
    {
      lineId: "0b6f1c1e-6f0e-4d4e-9f6a-1a2b3c4d5e6f",
      creditedOn: "2026-10-01",
      label: "MEALCARD CREDIT",
      amount: eur(8000),
      left: eur(8000),
      expiresOn: "2026-11-30",
    },
  ],
  expiring: [
    { day: "2026-10-15", amount: eur(1200) },
    { day: "2026-11-30", amount: eur(8000) },
  ],
  uncovered: eur(0),
};

describe("benefit-credits", () => {
  test("words each order of use", () => {
    expect(creditOrderLabel("oldest_first")).toBe("Oldest first");
    expect(creditOrderLabel("expiring_first")).toBe("Soonest expiry first, as the issuer does");
  });

  test("gives the opening balance its own id and words, and each credit its days", () => {
    const shown = benefitCreditsOf(CREDITS, "2026-10-31", "en");

    expect(shown.credits).toEqual([
      {
        id: "opening",
        credited: "Opening balance",
        amount: eur(2000),
        left: eur(500),
        expires: null,
        expired: false,
      },
      {
        id: "0b6f1c1e-6f0e-4d4e-9f6a-1a2b3c4d5e6f",
        credited: "Oct 1, 2026",
        amount: eur(8000),
        left: eur(8000),
        expires: "Nov 30, 2026",
        expired: false,
      },
    ]);
  });

  test("marks a credit whose expiry day is past as expired", () => {
    const shown = benefitCreditsOf(CREDITS, "2026-12-01", "en");

    expect(shown.credits.map((credit) => credit.expired)).toEqual([false, true]);
  });

  // #509, decision 6: when the money expires, said once.
  test("says when the money expires once: the soonest day ahead, then what follows", () => {
    expect(expiringFigure(CREDITS, eur(8500), "2026-10-31", "en")).toEqual({
      text: "€80.00 by Nov 30, 2026",
      why: "the rest does not expire",
    });

    expect(expiringFigure(CREDITS, eur(8000), "2026-10-31", "en")?.why).toBe("all of what is left");

    expect(expiringFigure(CREDITS, eur(9200), "2026-10-15", "en")).toEqual({
      text: "€12.00 by Oct 15, 2026",
      why: "then €80.00 by Nov 30, 2026",
    });

    expect(expiringFigure(CREDITS, eur(8000), "2026-12-01", "en")).toBeUndefined();
  });

  test("gives what is uncovered only when there is some", () => {
    expect(benefitCreditsOf(CREDITS, "2026-10-31", "en").uncovered).toBeUndefined();

    expect(
      benefitCreditsOf({ ...CREDITS, uncovered: eur(300) }, "2026-10-31", "en").uncovered,
    ).toEqual(eur(300));
  });

  test("tags a credit line with its expiry, and no other line", () => {
    expect(creditExpiryTag("2026-12-31", "2026-10-31", "en")).toBe("expires Dec 31");
    expect(creditExpiryTag("2026-10-15", "2026-10-31", "en")).toBe(
      "Expired on Oct 15, still counted",
    );
    expect(creditExpiryTag(null, "2026-10-31", "en")).toBeUndefined();
  });
});
