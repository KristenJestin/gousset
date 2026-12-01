import type { Locator, Page } from "@playwright/test";
import { expect, test } from "@playwright/test";

// The subjects' components (#37): the tree, a subject's figures, what a dated subject proposes,
// what attaches it, and its sheet; their behaviour and their motion, in every browser of the
// config. Their reference screenshots are `stories.e2e.ts`'s, drawn by CI only.

const story = (component: string, name: string) =>
  `/iframe.html?id=subjects-${component}--${name}&viewMode=story`;

/** The longest transition of an element, in seconds, as the browser computes it. */
async function transitionSeconds(element: Locator) {
  const durations = await element.evaluate((node) => getComputedStyle(node).transitionDuration);

  return Math.max(...durations.split(",").map((value) => Number.parseFloat(value)));
}

/**
 * What to read at each frame: whether a digit of the element `slot` rolls (an animation of the
 * page's, running), the opacity of the proposal whose text holds `title` ("gone" once it is), or the
 * width of the bar of the group's row whose text holds `title` (#300).
 */
type Reading =
  | { kind: "rolling"; slot: string }
  | { kind: "opacity"; title: string }
  | { kind: "width"; title: string };

/** Samples `reading` at every frame for `forMs` from the press on `trigger`. */
async function framesFromPress(page: Page, trigger: Locator, reading: Reading, forMs = 700) {
  const frames = page.evaluate(
    ({ wanted, duration }) => {
      // Runs in the page: everything it needs is in its arguments.
      const readNow = () => {
        if (wanted.kind === "rolling") {
          const digits = document.querySelectorAll(
            `[data-slot="${wanted.slot}"] [data-slot="rolling-digit"] *`,
          );

          return String(
            [...digits].some((digit) =>
              digit.getAnimations().some((animation) => animation.playState === "running"),
            ),
          );
        }

        if (wanted.kind === "width") {
          const bar = [...document.querySelectorAll('[data-slot="subject-group-row"]')]
            .find((each) => (each.textContent ?? "").includes(wanted.title))
            ?.querySelector('[data-slot="subject-group-fill"]');

          return bar?.getAttribute("width") ?? "none";
        }

        const row = [...document.querySelectorAll('[data-slot="subject-proposal"]')].find((each) =>
          (each.textContent ?? "").includes(wanted.title),
        );

        return row === undefined ? "gone" : getComputedStyle(row).opacity;
      };

      return new Promise<Array<string>>((resolve) => {
        const seen: Array<string> = [];

        document.addEventListener(
          "pointerdown",
          () => {
            const start = performance.now();

            const sample = () => {
              seen.push(readNow());

              if (performance.now() - start < duration) {
                requestAnimationFrame(sample);
              } else {
                resolve(seen);
              }
            };

            requestAnimationFrame(sample);
          },
          { once: true, capture: true },
        );
      });
    },
    { wanted: reading, duration: forMs },
  );

  await trigger.click();

  return frames;
}

const ROLLING_COST: Reading = { kind: "rolling", slot: "subject-cost" };

const proposalRows = (page: Page) => page.locator('[data-slot="subject-proposal"]');

/** How many proposals are left, as screen readers hear it (the rolling digits are hidden). */
const left = (page: Page) =>
  page.locator('[data-slot="proposals-count"] [data-slot="count"] > span').first();

const sheet = (page: Page, name = "New subject") => page.getByRole("dialog", { name });

test.describe("SubjectTree", () => {
  test("each subject is a link, the one shown marked, a child indented, an archived one said so", async ({
    page,
  }) => {
    await page.goto(story("subjecttree", "default"));

    const tree = page.getByRole("navigation", { name: "Your subjects" });

    const row = (name: string) =>
      tree
        .locator('[data-slot="subject-row"]')
        .filter({ has: page.getByText(name, { exact: true }) });

    await expect(tree.getByRole("link")).toHaveCount(6);
    await expect(row("Van")).toHaveAttribute("aria-current", "page");
    await expect(row("Van")).toContainText("€165/month");
    await expect(row("Alps 2028")).toContainText("3–17 Jul. 2028");
    await expect(row("Garden shed")).toHaveAttribute("data-depth", "1");

    const indent = async (name: string) =>
      row(name).evaluate((node) => Number.parseFloat(getComputedStyle(node).paddingInlineStart));

    expect(await indent("Garden shed")).toBeGreaterThan(await indent("House"));
    await expect(row("Dog")).toHaveAttribute("data-archived", "");
    await expect(row("Dog")).toContainText("archived");
    await expect(tree.getByRole("button", { name: "New" })).toBeVisible();
  });

  test("a group has a folder and its name in bold, says what it is, and its subjects hang from its line", async ({
    page,
  }) => {
    await page.goto(story("subjecttree", "groups"));

    const tree = page.getByRole("navigation", { name: "Your subjects" });

    const row = (name: string) =>
      tree
        .locator('[data-slot="subject-row"]')
        .filter({ has: page.getByText(name, { exact: true }) });

    const rails = (name: string) => row(name).locator('[data-slot="subject-row-rail"]');

    await expect(row("Vehicles")).toHaveAttribute("data-group", "");
    await expect(row("Vehicles")).toHaveAccessibleName(/group of 3/);
    await expect(row("Vehicles")).toContainText("€68/month in all");
    await expect(row("Van")).not.toHaveAttribute("data-group");
    await expect(row("Old hatchback")).toContainText("last Jun 2022");

    const weight = await row("Vehicles")
      .locator('[data-slot="subject-row-name"]')
      .evaluate((node) => Number(getComputedStyle(node).fontWeight));

    expect(weight).toBeGreaterThanOrEqual(600);

    // One line per group above a row, each under its group's folder.
    await expect(rails("Alps 2028")).toHaveCount(0);
    await expect(rails("Van")).toHaveCount(1);
    await expect(rails("Cargo bike")).toHaveCount(2);

    const folder = await row("Bikes").locator("svg").boundingBox();
    const line = await rails("Cargo bike").nth(1).boundingBox();
    const middle = (folder?.x ?? 0) + (folder?.width ?? 0) / 2;

    expect(Math.abs((line?.x ?? 0) - middle)).toBeLessThan(1.5);
  });

  test("in French, an archived subject is “archivé”, its own word", async ({ page }) => {
    await page.goto(story("subjecttree", "french"));

    await expect(page.locator('[data-slot="subject-row"][data-archived]')).toContainText("archivé");
    await expect(page.locator('[data-slot="subject-row"][data-archived]')).not.toContainText(
      "archivée",
    );
  });

  test("on a phone, the tree comes first and the subject's page under it", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(story("subjecttree", "phone"));

    const tree = await page.getByRole("navigation", { name: "Your subjects" }).boundingBox();
    const subject = await page.getByText("Van’s page").boundingBox();

    expect(subject?.y ?? 0).toBeGreaterThan((tree?.y ?? 0) + (tree?.height ?? 0) - 1);
  });

  test("long names: the column widens to its rows; a name still cut shows whole on hover and on focus", async ({
    page,
  }) => {
    test.skip((page.viewportSize()?.width ?? 0) < 1024, "The column widens from 1024 px on");

    await page.goto(story("subjecttree", "long-names"));

    const tree = page.getByRole("navigation", { name: "Your subjects" });

    const row = (name: string) =>
      tree
        .locator('[data-slot="subject-row"]')
        .filter({ has: page.getByText(name, { exact: true }) });

    /** Whether the row's name is cut: wider or taller than its box. */
    const cut = (name: string) =>
      row(name)
        .locator('[data-slot="subject-row-name"]')
        .evaluate(
          (node) => node.scrollWidth > node.clientWidth || node.scrollHeight > node.clientHeight,
        );

    const column = await page.locator('[data-slot="subjects-column"]').boundingBox();

    // Wider than the 256 px it had, so that a dated subject's name holds beside its dates.
    expect(column?.width ?? 0).toBeGreaterThan(256);
    expect(await cut("Moving house")).toBe(false);
    expect(await cut("Sale of the flat")).toBe(false);

    // Too long for any column: cut, then whole while hovered, cut again once left.
    const attic = "Attic insulation and the new roof windows";

    expect(await cut(attic)).toBe(true);
    await row(attic).hover();
    await expect.poll(() => cut(attic)).toBe(false);
    await page.mouse.move(0, 0);
    await expect.poll(() => cut(attic)).toBe(true);

    // Reached by the keyboard: whole while focused.
    await row("Moving house").focus();
    await page.keyboard.press("Tab");
    await expect(row(attic)).toBeFocused();
    await expect.poll(() => cut(attic)).toBe(false);
  });
});

test.describe("SubjectFigures", () => {
  test("value, owed and owned appear only for a subject that has a value; other currencies apart", async ({
    page,
  }) => {
    await page.goto(story("subjectfigures", "with-loan"));
    await expect(page.locator('[data-slot="subject-value"]')).toContainText("€320,000");
    await expect(page.locator('[data-slot="subject-owed"]')).toContainText("€184,500");
    await expect(page.locator('[data-slot="subject-owed"]')).toContainText("Harbor Savings loan");
    await expect(page.locator('[data-slot="subject-owned"]')).toContainText("€135,500");

    // #295: a home loan and a zero-rate loan, owed together and counted.
    await page.goto(story("subjectfigures", "with-loans"));
    await expect(page.locator('[data-slot="subject-owed"]')).toContainText("€110,000");
    await expect(page.locator('[data-slot="subject-owed"]')).toContainText("on its 2 loans");
    await expect(page.locator('[data-slot="subject-owned"]')).toContainText("€40,000");

    // A loan in another currency, said apart, never converted.
    await page.goto(story("subjectfigures", "loan-elsewhere"));
    await expect(page.locator('[data-slot="subject-owed"]')).toContainText(/and \$5,000\.00/);
    await expect(page.locator('[data-slot="subject-owned"]')).toContainText(/and −\$5,000\.00/);

    await page.goto(story("subjectfigures", "dated"));
    await expect(page.locator('[data-slot="subject-cost"]')).toContainText("€1,240");
    await expect(page.locator('[data-slot="subject-value"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="subject-owed"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="subject-owned"]')).toHaveCount(0);
    await expect(page.locator('[data-slot="subject-elsewhere"]')).toHaveText(
      /^Also CHF\s180\.00, not converted\.$/,
    );
  });

  test("changing the period rolls the amounts in 200 ms", async ({ page }) => {
    await page.goto(story("subjectfigures", "changing-period"));
    await expect(page.locator('[data-slot="subject-cost"]')).toContainText("€1,980");

    const frames = await framesFromPress(
      page,
      page.getByRole("button", { name: "Show all time" }),
      ROLLING_COST,
    );

    const rolling = frames.filter((each) => each === "true");

    expect(rolling.length).toBeGreaterThan(1);
    expect(frames.at(-1)).toBe("false");
    await expect(page.locator('[data-slot="subject-cost"]')).toContainText("€7,425");
  });

  test("under reduced motion, the amounts change at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(story("subjectfigures", "changing-period"));
    await expect(page.locator('[data-slot="subject-cost"]')).toContainText("€1,980");

    const frames = await framesFromPress(
      page,
      page.getByRole("button", { name: "Show all time" }),
      ROLLING_COST,
    );

    expect(frames.filter((each) => each === "true")).toEqual([]);
    await expect(page.locator('[data-slot="subject-cost"]')).toContainText("€7,425");
  });
});

test.describe("SubjectGroup", () => {
  const HATCHBACK: Reading = { kind: "width", title: "Old hatchback" };

  test("each subject leads to its page with its cost; the group's own expenses lead nowhere", async ({
    page,
  }) => {
    await page.goto(story("subjectgroup", "with-itself"));

    const list = page.getByRole("list", { name: "In this group" });

    await expect(list.getByRole("link")).toHaveCount(2);
    await expect(list.getByRole("link", { name: /Van/ })).toContainText("€816");
    await expect(list.getByRole("link", { name: /Old hatchback/ })).toContainText("archived");
    await expect(page.locator('[data-slot="subject-group-own"]')).toContainText("Vehicles itself");
    await expect(page.locator('[data-slot="subject-group-own"]')).toContainText("€80");
    await expect(page.locator('[data-slot="subject-group-footnote"]')).toHaveText(
      "An expense on several of them counts once in Vehicles.",
    );
  });

  test("changing the period moves the bars to their new widths", async ({ page }) => {
    await page.goto(story("subjectgroup", "changing-period"));
    await expect(page.getByRole("link", { name: /Van/ })).toContainText("€816");

    const frames = await framesFromPress(
      page,
      page.getByRole("button", { name: "Show all time" }),
      HATCHBACK,
    );

    const widths = [...new Set(frames)];

    expect(widths.at(0)).toBe("0%");
    expect(widths.slice(1, -1).length).toBeGreaterThan(1);
    await expect(page.getByRole("link", { name: /Old hatchback/ })).toContainText("€450");
  });

  test("under reduced motion, the bars take their new widths at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(story("subjectgroup", "changing-period"));
    await expect(page.getByRole("link", { name: /Van/ })).toContainText("€816");

    const frames = await framesFromPress(
      page,
      page.getByRole("button", { name: "Show all time" }),
      HATCHBACK,
    );

    const widths = [...new Set(frames)];

    expect(widths.at(0)).toBe("0%");
    expect(widths.slice(1, -1)).toEqual([]);
    await expect(page.getByRole("link", { name: /Old hatchback/ })).toContainText("€450");
  });
});

test.describe("SubjectProposals", () => {
  const rows = proposalRows;
  const LODGE: Reading = { kind: "opacity", title: "Alpine Lodge" };

  test("nothing is selected; each row, a selection or all of them are attached or declined", async ({
    page,
  }) => {
    await page.goto(story("subjectproposals", "default"));
    await expect(rows(page)).toHaveCount(4);
    await expect(left(page)).toHaveText("4");

    for (const box of await page.getByRole("checkbox").all()) {
      await expect(box).not.toBeChecked();
    }

    await expect(page.getByRole("button", { name: "Attach selected" })).toBeDisabled();

    await page.getByRole("button", { name: "Attach Fuelstop, 3 Jul." }).click();
    await expect(page.getByTestId("said")).toHaveText("Attached: 1");
    await expect(rows(page)).toHaveCount(3);
    await expect(left(page)).toHaveText("3");

    await page.getByRole("checkbox", { name: "Select Alpine Lodge, 4 Jul." }).click();
    await page.getByRole("checkbox", { name: "Select Summit Café, 6 Jul." }).click();
    await page.getByRole("button", { name: "Not for this subject", exact: true }).click();
    await expect(page.getByTestId("said")).toHaveText("Declined: 2, 3");
    await expect(rows(page)).toHaveCount(1);

    await page.getByRole("button", { name: "Attach all" }).click();
    await expect(page.getByTestId("said")).toHaveText("Attached: 4");
    await expect(rows(page)).toHaveCount(0);
    await expect(page.getByText("Nothing to confirm")).toBeVisible();
  });

  test("a refused attachment puts the rows back", async ({ page }) => {
    await page.goto(story("subjectproposals", "refused"));
    await page.getByRole("button", { name: "Attach Fuelstop, 3 Jul." }).click();
    await expect(page.getByTestId("said")).toHaveText("Refused: the rows come back");
    await expect(rows(page)).toHaveCount(4);
    await expect(left(page)).toHaveText("4");
  });

  test("a row attached folds away, fading out in 200 ms", async ({ page }) => {
    await page.goto(story("subjectproposals", "default"));
    await expect(rows(page)).toHaveCount(4);

    const frames = await framesFromPress(
      page,
      page.getByRole("button", { name: "Attach Alpine Lodge, 4 Jul." }),
      LODGE,
    );

    const fading = frames.filter(
      (opacity) => opacity !== "gone" && Number(opacity) > 0 && Number(opacity) < 1,
    );

    expect(fading.length).toBeGreaterThan(1);
    expect(frames.at(-1)).toBe("gone");
  });

  test("under reduced motion, a row attached is gone at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(story("subjectproposals", "default"));
    await expect(rows(page)).toHaveCount(4);

    const frames = await framesFromPress(
      page,
      page.getByRole("button", { name: "Attach Alpine Lodge, 4 Jul." }),
      LODGE,
    );

    expect(
      frames.filter((opacity) => opacity !== "gone" && Number(opacity) > 0 && Number(opacity) < 1),
    ).toEqual([]);
    expect(frames.at(-1)).toBe("gone");
  });
});

test.describe("SubjectMerchants", () => {
  test("the merchants as chips, then how many other rules attach it", async ({ page }) => {
    await page.goto(story("subjectmerchants", "with-other-rules"));
    await expect(page.locator('[data-slot="subject-merchants"] li')).toHaveCount(3);
    await expect(page.getByText("and 2 other rules")).toBeVisible();

    await page.goto(story("subjectmerchants", "nothing"));
    await expect(
      page.getByText("No merchant attaches its expenses here automatically."),
    ).toBeVisible();

    await page.goto(story("subjectmerchants", "french"));
    await expect(page.getByText("et 1 autre règle")).toBeVisible();
  });
});

test.describe("SubjectEditor", () => {
  test("it opens on its name; its merchants are added and taken off, their past offered", async ({
    page,
  }) => {
    await page.goto(story("subjecteditor", "default"));

    const editor = sheet(page);

    await expect(editor.getByRole("textbox", { name: "Name" })).toBeFocused();
    await expect(editor.getByRole("checkbox", { name: "Archived" })).toHaveCount(0);
    await expect(editor.locator('[data-slot="subject-past"]')).toHaveText(
      "9 expenses match (€486).",
    );
    await expect(editor.getByRole("checkbox", { name: "Attach them" })).toBeChecked();

    await editor.getByRole("button", { name: "Merchant", exact: true }).click();

    const picker = editor.getByRole("combobox", { name: "Merchant to attach" });

    await expect(picker).toBeFocused();
    await picker.pressSequentially("Fuel");
    await page.getByRole("option", { name: "Fuelstop", exact: true }).click();
    await expect(editor.getByRole("button", { name: "Remove Fuelstop" })).toBeVisible();

    for (const name of ["Cycle Hub", "Pedal Cover insurance", "Fuelstop"]) {
      await editor.getByRole("button", { name: `Remove ${name}` }).click();
    }

    await expect(editor.getByText("Add a merchant to find its past expenses.")).toBeVisible();
  });

  // #295: the loans ticked are not offered among the linked accounts, and come back once unticked.
  test("its loans are ticked apart, and left out of the linked accounts", async ({ page }) => {
    await page.goto(story("subjecteditor", "with-loans"));

    const editor = sheet(page, "Edit Flat");
    const loans = editor.locator('[data-slot="subject-loans"]');
    const linked = editor.locator('[data-slot="subject-accounts"]');

    await expect(loans.getByRole("checkbox", { name: "Harbor Savings loan" })).toBeChecked();
    await expect(loans.getByRole("checkbox", { name: "Zero-rate loan" })).toBeChecked();
    await expect(linked.getByRole("checkbox")).toHaveCount(2);
    await expect(linked.getByRole("checkbox", { name: "Zero-rate loan" })).toHaveCount(0);

    await loans.getByRole("checkbox", { name: "Zero-rate loan" }).click();
    await expect(linked.getByRole("checkbox", { name: "Zero-rate loan" })).not.toBeChecked();
    await expect(linked.getByRole("checkbox", { name: "Harbor Savings loan" })).toHaveCount(0);
  });

  test("while it is sent it stays open, its button busy; then it closes", async ({ page }) => {
    await page.goto(story("subjecteditor", "default"));

    const editor = sheet(page);
    const create = editor.getByRole("button", { name: "Create the subject" });

    await create.click();
    await expect(create).toHaveAttribute("aria-busy", "true");
    await page.keyboard.press("Escape");
    await expect(editor).toBeVisible();
    await expect(editor).toBeHidden();
    await expect(page.getByTestId("saved")).toContainText('"name":"Bicycle"');
  });

  test("a saved one may be archived; a refusal is said under its field", async ({ page }) => {
    await page.goto(story("subjecteditor", "saved"));
    await expect(
      sheet(page, "Edit Alps 2028").getByRole("checkbox", { name: "Archived" }),
    ).toBeVisible();

    await page.goto(story("subjecteditor", "refused"));

    const inside = sheet(page, "Edit House").getByRole("combobox", { name: "Inside", exact: true });

    await expect(inside).toHaveAccessibleDescription(
      /A subject cannot go inside itself, nor inside one of its own\./,
    );
  });

  test("it slides in from the right in 300 ms over a backdrop fading in 200 ms; from the bottom on a phone", async ({
    page,
  }) => {
    await page.goto(story("subjecteditor", "default"));

    const content = page.locator('[data-slot="dialog-content"]');

    await expect(content).toBeVisible();
    expect(await transitionSeconds(content)).toBe(0.3);
    expect(await transitionSeconds(page.locator('[data-slot="dialog-backdrop"]'))).toBe(0.2);

    const wide = (page.viewportSize()?.width ?? 0) >= 768;

    await expect(content).toHaveAttribute("data-side", wide ? "right" : "bottom");
  });

  test("under reduced motion it is there at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(story("subjecteditor", "default"));

    const content = page.locator('[data-slot="dialog-content"]');

    await expect(content).toBeVisible();
    expect(await transitionSeconds(content)).toBe(0);
    expect(await transitionSeconds(page.locator('[data-slot="dialog-backdrop"]'))).toBe(0);
  });
});

/** What came back through a paid-back subject's subjects (#357), a row each. */
const through = (page: Page) => page.getByRole("list", { name: "Through its subjects" });

/** What a row's background moves by, as the browser computes it: none under reduced motion. */
const backgroundTransition = (row: Locator) =>
  row.evaluate((node) => {
    const style = getComputedStyle(node);

    return { property: style.transitionProperty, duration: style.transitionDuration };
  });

test.describe("SubjectPayback through its subjects", () => {
  test("says what came through its subjects, a row each leading to its page, then its own lines", async ({
    page,
  }) => {
    await page.goto(story("subjectpayback", "through-its-subjects"));

    await expect(page.locator('[data-slot="payback-paid-back"]')).toContainText("€450.00");
    await expect(page.locator('[data-slot="payback-through-sum"]')).toHaveText(
      "€350.00 through its subjects",
    );
    await expect(through(page).getByRole("link")).toHaveCount(2);

    const lyon = through(page).getByRole("link").nth(0);
    const hotel = through(page).getByRole("link").nth(1);

    await expect(lyon).toHaveAttribute("href", "#lyon");
    await expect(lyon).toContainText("Lyon");
    await expect(lyon).toContainText("1 payback line");
    await expect(lyon).toContainText("€300.00");
    await expect(hotel).toContainText("Lyon › Hotel");
    await expect(hotel).toContainText("2 payback lines");
    await expect(hotel).toContainText("€50.00");
    await expect(page.getByRole("heading", { name: "Work's own lines" })).toBeVisible();

    const own = page.getByRole("list", { name: "Work's own lines" });

    await expect(own.locator('[data-slot="payback-line"]')).toHaveCount(1);
    await expect(own).toContainText("VIR EXAMPLE CORP EXPENSES");
  });

  test("a row shows its background on hover in 150 ms", async ({ page }) => {
    await page.goto(story("subjectpayback", "through-its-subjects"));

    const row = through(page).getByRole("link").first();
    const transition = await backgroundTransition(row);

    expect(transition.property).toContain("background-color");
    expect(await transitionSeconds(row)).toBe(0.15);

    // A phone has no hover: its rows keep their background, the press leads to the page.
    const hovers = await page.evaluate(() => matchMedia("(hover: hover)").matches);

    if (hovers) {
      const before = await row.evaluate((node) => getComputedStyle(node).backgroundColor);

      await row.hover();
      await expect
        .poll(() => row.evaluate((node) => getComputedStyle(node).backgroundColor))
        .not.toBe(before);
    }
  });

  test("under reduced motion, a row's background changes at once", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(story("subjectpayback", "through-its-subjects"));

    const row = through(page).getByRole("link").first();

    expect((await backgroundTransition(row)).property).toBe("none");
  });
});
