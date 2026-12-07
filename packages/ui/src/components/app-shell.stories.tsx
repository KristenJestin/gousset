import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";

import {
  AppShell,
  Block,
  NavLink,
  Page,
  ScreenBlock,
  ScreenTransition,
  SectionLayout,
  SectionLink,
  TabButton,
  TabLink,
} from "./app-shell";
import { Button } from "./button";
import { ColorSchemePicker } from "./color-scheme-picker";
import { Dialog } from "./dialog";
import { EmptyState } from "./empty-state";
import type { IconName } from "./icon";
import { NO_OPERATIONS_FILTERS } from "../lib/operations";
import { ACCOUNTS, MADE_UP_LOGO, madeUpOperations } from "../stories/made-up";
import { List, ListItem } from "./list";
import { MenuItem } from "./menu";
import { MonthSwitcher } from "./month-switcher";
import { OperationsFilters } from "./operations-filters";
import { OperationsLayout } from "./operations-layout";
import { OperationsList } from "./operations-list";
import { Actions } from "./screen";
import { SegmentedChoice } from "./segmented-choice";
import { StatusMessage } from "./status-message";
import { Switch } from "./switch";
import { TextField } from "./text-field";
import { UserMenu } from "./user-menu";

const SCREENS: ReadonlyArray<{ id: string; icon: IconName; label: string }> = [
  { id: "review", icon: "review", label: "Review" },
  { id: "operations", icon: "operations", label: "Operations" },
  { id: "accounts", icon: "accounts", label: "Accounts" },
  { id: "investments", icon: "investments", label: "Investments" },
  { id: "subjects", icon: "subjects", label: "Subjects" },
  { id: "import", icon: "import", label: "Import" },
];

const OPERATIONS = madeUpOperations(60);

const ACCOUNT_CHOICES = ACCOUNTS.map((account) => ({ value: account.id, label: account.name }));

/** A screen whose last block fills the window and scrolls in itself: the operations (#289). */
function FilledScreen() {
  return (
    <Page title="Operations" fill>
      <OperationsLayout
        filters={
          <OperationsFilters
            values={NO_OPERATIONS_FILTERS}
            onChange={() => undefined}
            accounts={ACCOUNT_CHOICES}
          />
        }
        count={OPERATIONS.length}
        list={
          <OperationsList
            rows={OPERATIONS}
            total={OPERATIONS.length}
            onOpen={() => undefined}
            label="Operations"
          />
        }
      />
    </Page>
  );
}

/**
 * The frame as the app composes it, its links switching screens in place of the router; `filled`,
 * on the operations, whose page fills the window.
 */
function Frame({ initial = "review", filled = false }: { initial?: string; filled?: boolean }) {
  const [current, setCurrent] = useState(initial);
  const [month, setMonth] = useState({ year: 2026, month: 10 });

  const link = (id: string) => ({
    href: `#${id}`,
    "aria-current": current === id ? ("page" as const) : undefined,
    onClick: () => setCurrent(id),
  });

  const screen = SCREENS.find((item) => item.id === current) ?? { label: "Settings" };

  return (
    <AppShell
      brandLabel="Gousset"
      navigationLabel="Main"
      navigation={SCREENS.map((item) => (
        <NavLink key={item.id} icon={item.icon} label={item.label} {...link(item.id)} />
      ))}
      footer={
        <>
          <NavLink icon="settings" label="Settings" {...link("settings")} />
          <UserMenu name="Ada Example" email="ada@example.com">
            <MenuItem icon="settings">Settings</MenuItem>
            <MenuItem icon="shortcuts">Keyboard shortcuts</MenuItem>
            <MenuItem icon="signOut">Sign out</MenuItem>
          </UserMenu>
        </>
      }
      tabBar={
        <>
          {SCREENS.slice(0, 3).map((item) => (
            <TabLink key={item.id} icon={item.icon} label={item.label} {...link(item.id)} />
          ))}
          <TabButton icon="more" label="More" />
        </>
      }
    >
      <ScreenTransition id={current}>
        {filled ? (
          <FilledScreen />
        ) : (
          <Page
            title={screen.label}
            month={<MonthSwitcher value={month} onChange={setMonth} latest={month} />}
          >
            <ScreenBlock>
              <EmptyState
                title="Nothing to show yet"
                description="Import your bank statements: what fills this screen will show here."
              />
            </ScreenBlock>
          </Page>
        )}
      </ScreenTransition>
    </AppShell>
  );
}

/**
 * The app's frame (docs/wireframes): from 768 px a sidebar, narrow (icons) up to 1024 px and wide
 * after, with the mark (and the wordmark when wide), the screens, then the settings and the user's
 * menu at its foot; below 768 px a tab bar (Review, Operations, Accounts, More), above an installed
 * app's home indicator. A `Page` inside gives the screen its title and what sits beside it; a
 * month's screen its month switcher, across the screen under the title on a phone. A `Page` with
 * `fill` (the operations, #289) takes the window's height, down to the tab bar on a phone, and its
 * last block the height left, which scrolls in itself: the page stays put. A window too short for
 * that block's least height scrolls the screen in itself, above the tab bar.
 *
 * Motion: the screen reached fades in (200 ms, ease-out); the current item's background slides to
 * the item reached (shared layout, 200 ms); an empty screen's block fades in. Cut under reduced
 * motion.
 *
 * Don't: put a second navigation in a page, a block inside a block, or more than four places in
 * the tab bar (the rest goes in "More"), or give `fill` to a page whose last block does not scroll
 * in itself.
 */
const meta = {
  title: "Layout/App shell",
  component: Frame,
  parameters: { layout: "fullscreen" },
} satisfies Meta<typeof Frame>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Desktop: Story = {};

/** Between 768 and 1024 px: the narrow sidebar, icons only (their names still said). */
export const Narrow: Story = {
  globals: { viewport: { value: "tablet", isRotated: false } },
};

export const Phone: Story = {
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A page with `fill`: its list takes the height left and ends at the window's bottom (#289). */
export const FilledPage: Story = {
  args: { initial: "operations", filled: true },
};

/** On a phone, a page with `fill` ends above the tab bar, its list scrolling in itself. */
export const FilledPageOnPhone: Story = {
  args: { initial: "operations", filled: true },
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** A sentence under the title, about the whole screen. */
export const WithDescription: Story = {
  render: () => (
    <Page
      title="Monthly review"
      description="Made-up data: every account, line and amount here is invented."
    >
      <ScreenBlock>
        <EmptyState
          title="Nothing to show yet"
          description="Import your bank statements: what fills this screen will show here."
        />
      </ScreenBlock>
    </Page>
  ),
};

/** A planned payment's header (#484): after what it is, who pays it, by logo or initials. */
export const WithWho: Story = {
  render: () => (
    <Page
      title="Salary - Example Corp"
      description="income · Everyday account · Salary › Pay"
      who={{ name: "Example Corp" }}
    >
      <ScreenBlock>
        <EmptyState title="Nothing to show yet" description="Its occurrences would be here." />
      </ScreenBlock>
    </Page>
  ),
};

/** A screen in sections, like the settings, with its blocks under their headings. */
export const Sections: Story = {
  render: () => (
    <Page title="Settings">
      <SectionLayout
        label="Settings"
        navigation={
          <>
            <SectionLink href="#general" label="General" aria-current="page" />
            <SectionLink href="#categories" label="Categories" />
            <SectionLink href="#rules" label="Rules" />
          </>
        }
      >
        <Block title="Language" description="The language of the interface on this device.">
          <p className="text-sm">English</p>
        </Block>
      </SectionLayout>
    </Page>
  ),
};

/** The settings' sections as the app lists them, `current` marked. */
function SettingsSections({ current }: { current: "general" | "account" }) {
  return (
    <>
      <SectionLink
        href="#general"
        label="General"
        aria-current={current === "general" ? "page" : undefined}
      />
      <SectionLink
        href="#account"
        label="Account"
        aria-current={current === "account" ? "page" : undefined}
      />
      <SectionLink href="#categories" label="Categories" />
      <SectionLink href="#rules" label="Rules" />
    </>
  );
}

function GeneralSettings() {
  const [language, setLanguage] = useState<"en" | "fr">("en");

  return (
    <Page title="Settings">
      <SectionLayout label="Settings" navigation={<SettingsSections current="general" />}>
        <Block
          title="Language"
          description="The language of the interface on this device. It follows your browser until you choose one."
        >
          <SegmentedChoice
            label="Language"
            value={language}
            choices={[
              { value: "en", label: "English" },
              { value: "fr", label: "Français" },
            ]}
            onChange={setLanguage}
          />
        </Block>
        <Block
          title="Colour scheme"
          description="Follow the system, or keep the interface light or dark."
        >
          <ColorSchemePicker
            label="Colour scheme"
            choices={{ system: "System", light: "Light", dark: "Dark" }}
          />
        </Block>
        <Block title="Keyboard shortcuts">
          <Switch
            label="Single-key shortcuts"
            description="Shortcuts made of one key, like ? for the list of shortcuts."
            defaultChecked
          />
        </Block>
      </SectionLayout>
    </Page>
  );
}

/**
 * The general section of the settings, as the app composes it (#105): what applies at once stays
 * inline, the language and the colour scheme, rather than in the user's menu.
 */
export const GeneralSection: Story = { render: () => <GeneralSettings /> };

/** Changing one's password: a button beside the block's title, opening the form in a dialog. */
function ChangePassword() {
  return (
    <Dialog
      trigger={<Button variant="secondary">Change password</Button>}
      title="Change your password"
      description="Other devices signed in to your account will be signed out."
      onSubmit={(event) => event.preventDefault()}
      actions={<Button type="submit">Change the password</Button>}
    >
      <TextField
        label="Current password"
        name="currentPassword"
        type="password"
        autoComplete="current-password"
      />
      <TextField
        label="New password"
        name="newPassword"
        type="password"
        autoComplete="new-password"
        description="8 to 128 characters."
      />
    </Dialog>
  );
}

/**
 * The user's own account in the settings (#105): beside the password block's title, the button
 * that opens changing it in a dialog (a sheet on a phone); the block says so once it is changed.
 */
export const AccountSection: Story = {
  render: () => (
    <Page title="Settings">
      <SectionLayout label="Settings" navigation={<SettingsSections current="account" />}>
        <Block
          title="Password"
          description="The password you sign in with. Changing it signs out your other devices."
          actions={<ChangePassword />}
        >
          <StatusMessage message="Your password was changed." />
        </Block>
      </SectionLayout>
    </Page>
  ),
};

/**
 * A block about someone with a face (a merchant's page, #204): its logo or initials (40 px) before
 * its heading, its actions beside it; on a phone the actions go under the heading.
 */
export const BlockWithAvatar: Story = {
  render: () => (
    <div className="flex flex-col gap-6">
      <Block
        title="Greenmarket"
        description="3 labels"
        avatar={{ name: "Greenmarket", src: MADE_UP_LOGO }}
        actions={
          <Button variant="secondary" icon="edit">
            Edit
          </Button>
        }
      >
        <StatusMessage message="Greenmarket is saved." />
      </Block>
      <Block
        title="Harbor Books"
        description="1 label"
        avatar={{ name: "Harbor Books", color: "teal" }}
      >
        <StatusMessage message="No logo: its initials on the colour picked." />
      </Block>
    </div>
  ),
};

/** The labels that name the merchant of `MerchantSection`: seventeen, all made up. */
const EXAMPLE_SHOP_LABELS = Array.from(
  { length: 17 },
  (_, index) => `EXAMPLE SHOP ${String(101 + index * 7)}`,
);

/** A merchant's page in the settings, as the app composes it (#24, #204, #297). */
function MerchantSettings() {
  return (
    <Page title="Settings">
      <SectionLayout
        label="Settings"
        navigation={
          <>
            <SectionLink href="#general" label="General" />
            <SectionLink href="#account" label="Account" />
            <SectionLink href="#users" label="Users" />
            <SectionLink href="#categories" label="Categories" />
            <SectionLink href="#merchants" label="Merchants" aria-current="page" />
            <SectionLink href="#rules" label="Rules" />
            <SectionLink href="#data" label="Data" />
          </>
        }
      >
        <Block
          title="Example Shop"
          description="17 labels"
          avatar={{ name: "Example Shop", color: "teal" }}
        >
          <Actions>
            <Button variant="secondary" icon="edit">
              Edit
            </Button>
            <Button variant="secondary">Merge into…</Button>
          </Actions>
        </Block>
        <Block
          title="Default category"
          description="The category this merchant's expenses, or incomes, go in by default."
        >
          <List label="Default category">
            <ListItem title="Groceries › Bakery" description="Expense" />
          </List>
        </Block>
        <Block
          title="Labels"
          description="The bank labels that name this merchant, as Gousset cleans them. A label that belongs to another shop can be moved there."
        >
          <List label="Labels">
            {EXAMPLE_SHOP_LABELS.map((label) => (
              <ListItem
                key={label}
                title={label}
                action={
                  <Button variant="secondary" aria-label={`Move ${label} to another merchant`}>
                    Move
                  </Button>
                }
              />
            ))}
          </List>
        </Block>
      </SectionLayout>
    </Page>
  );
}

/**
 * A merchant's page in the settings (#297): its header holds the merchant's actions alone, which
 * wrap under its name on a phone. No way back of its own: the settings' Merchants section, marked
 * current, leads back to the list (docs/design.md, "A detail's way back"). No motion of its own.
 */
export const MerchantSection: Story = { render: () => <MerchantSettings /> };

/**
 * The same page at the narrowest phone (320 px): an administrator's sections a row across the top,
 * scrolled at once to show Merchants, the current one, whole; the actions wrapped.
 */
export const MerchantSectionOnPhone: Story = {
  render: () => <MerchantSettings />,
  globals: { viewport: { value: "mobile1", isRotated: false } },
};

/** Creating a user: a button beside the list's title, opening the form in a dialog. */
function CreateUser() {
  return (
    <Dialog
      trigger={<Button icon="add">Create a user</Button>}
      title="Create a user"
      description="They will choose their own password at their first sign-in."
      onSubmit={(event) => event.preventDefault()}
      actions={<Button type="submit">Create the user</Button>}
    >
      <TextField label="Name" name="name" autoComplete="off" />
      <TextField label="E-mail" name="email" type="email" autoComplete="off" />
      <TextField
        label="Temporary password"
        name="password"
        type="text"
        autoComplete="off"
        description="8 to 128 characters."
      />
    </Dialog>
  );
}

/**
 * The administrator's section of the settings, as the app composes it: who has an account, and
 * beside the list's title the button that opens creating a user in a dialog (a sheet on a phone).
 * No card alone on the page, no way back of its own: the frame is the way.
 */
export const UsersSection: Story = {
  render: () => (
    <Page title="Settings">
      <SectionLayout
        label="Settings"
        navigation={
          <>
            <SectionLink href="#general" label="General" />
            <SectionLink href="#users" label="Users" aria-current="page" />
            <SectionLink href="#categories" label="Categories" />
            <SectionLink href="#rules" label="Rules" />
          </>
        }
      >
        <Block
          title="Users"
          description="Everyone with an account on this installation."
          actions={<CreateUser />}
        >
          <List label="Users">
            <ListItem title="Ada Example" description="ada@example.com" tags={["Administrator"]} />
            <ListItem
              title="Grace Example"
              description="grace@example.com"
              tags={["Temporary password"]}
            />
            <ListItem title="Alan Example" description="alan@example.com" />
          </List>
        </Block>
      </SectionLayout>
    </Page>
  ),
};
