import { describe, expect, test } from "vite-plus/test";

import { merchantKey } from "./labels";
import { ownLabels } from "./own-labels";

// Issue #403: a cleaned label that names the user (their name, either way round) or one of their own
// accounts (their name, then the account's or its bank's name) makes no merchant. Every name is
// invented.

const alex = ownLabels({
  name: "Alex Martin",
  accounts: ["Compte chèque", "Livret A", "Livret Jeune", "Northbank"],
});

describe("a cleaned label of the user's own", () => {
  test.each([
    "ALEX MARTIN",
    "MARTIN ALEX",
    "ALEX MARTIN COMPTE CHEQUE",
    "ALEX MARTIN LIVRET A",
    "ALEX MARTIN LIVRET JEUNE",
    "MARTIN ALEX LIVRET A",
    "ALEX MARTIN NORTHBANK",
  ])("%s names the user", (key) => {
    expect(alex(key)).toBe(true);
  });

  test.each([
    // Someone else, of the same family or the same first name.
    "ROSE MARTIN",
    "ROSE MARTIN COMPTE CHEQUE",
    "ALEX DURAND",
    // The user's name, then words no account of theirs has: a shop of that name.
    "ALEX MARTIN PLOMBERIE",
    "ALEX MARTIN LIVRET",
    // Their name inside another's.
    "PIZZA ALEX MARTIN",
    "ALEX",
    "MARTIN",
    "LIVRET A",
  ])("%s does not", (key) => {
    expect(alex(key)).toBe(false);
  });

  test("a name of one word names no label: it would be any shop's word", () => {
    const alone = ownLabels({ name: "Alex", accounts: ["Livret A"] });

    expect(alone("ALEX")).toBe(false);
    expect(alone("ALEX LIVRET A")).toBe(false);
  });

  test("accents, case and repeated spaces of the name and accounts are a label's", () => {
    const zoe = ownLabels({ name: "  Zoé  d'Arcy-Lune ", accounts: ["Épargne logement"] });

    expect(zoe("ZOE D'ARCY LUNE")).toBe(true);
    expect(zoe("ZOE D'ARCY LUNE EPARGNE LOGEMENT")).toBe(true);
  });

  test("no name: nothing is the user's", () => {
    expect(ownLabels({ name: null, accounts: ["Livret A"] })("LIVRET A")).toBe(false);
  });
});

describe("the issue's labels, cleaned as an import cleans them", () => {
  test.each([
    "ALEX MARTIN",
    "MARTIN ALEX",
    "ALEX MARTIN COMPTE CHEQUE 12/10",
    "ALEX MARTIN LIVRET A",
    "Alex Martin Livret Jeune",
  ])("%s makes no merchant", (label) => {
    const key = merchantKey(label, null);

    expect(key === null || alex(key), String(key)).toBe(true);
  });

  test.each([
    ["CLOTURE LIVRET JEUNE", null],
    ["VIR Rose Martin COMPTE CHEQUE", null],
    ["CB PIZZA NOVA 10/10", "PIZZA NOVA"],
  ])("%s cleans to %s", (label, key) => {
    expect(merchantKey(label, null)).toBe(key);
  });
});
