// What the bank field offers for the text typed (#209): the user's banks whose name holds it, and
// the bank to make when none has that very name. A name that differs from one of theirs only by
// case or accents comes first, before the creation, so that a twin is not made by mistake.

/** One line of the bank field's list: one of the user's banks, or the bank to make. */
export type BankChoice<Bank extends { name: string }> =
  | { kind: "bank"; bank: Bank }
  | { kind: "create"; name: string };

/** A bank's name as it is compared: no case, no accents, its spaces collapsed. */
export function bankKey(name: string): string {
  return name
    .normalize("NFD")
    .replaceAll(/\p{M}/gu, "")
    .toLowerCase()
    .trim()
    .replaceAll(/\s+/gu, " ");
}

/**
 * The banks offered for `typed`, in the order given, those that hold it (case and accents ignored);
 * all of them while nothing is typed. A name none has exactly adds its creation: first, unless a
 * bank differs from it only by case or accents, which then comes first.
 */
export function bankChoices<Bank extends { name: string }>(
  banks: ReadonlyArray<Bank>,
  typed: string,
): Array<BankChoice<Bank>> {
  const name = typed.trim();

  if (name === "") {
    return banks.map((bank): BankChoice<Bank> => ({ kind: "bank", bank }));
  }

  const key = bankKey(name);
  const twins: Array<BankChoice<Bank>> = [];
  const others: Array<BankChoice<Bank>> = [];
  let exact = false;

  for (const bank of banks) {
    const bankName = bankKey(bank.name);

    if (bank.name.trim() === name) {
      exact = true;
    }

    if (bankName === key) {
      twins.push({ kind: "bank", bank });
    } else if (bankName.includes(key)) {
      others.push({ kind: "bank", bank });
    }
  }

  if (exact) {
    return [...twins, ...others];
  }

  return [...twins, { kind: "create", name }, ...others];
}
