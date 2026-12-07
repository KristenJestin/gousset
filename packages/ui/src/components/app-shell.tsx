import { domAnimation, domMax, LazyMotion, m } from "motion/react";
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode, Ref } from "react";

import { transition } from "../lib/motion";
import { cn } from "../lib/utils";
import { Avatar } from "./avatar";
import type { AvatarFace } from "./avatar";
import { Brand } from "./brand";
import { Icon } from "./icon";
import type { IconName } from "./icon";

// The app's frame (docs/wireframes, every screen; `mobile` for the phone). From 768 px a sidebar:
// narrow (icons) up to 1024 px, then wide (labels, the wordmark beside the mark). Below 768 px a
// tab bar at the bottom, reaching the screen's edge, its tabs above an installed app's home
// indicator (`pb-safe`). The links are plain anchors here; the app makes them router links with
// TanStack Router's `createLink`, which marks the current one `aria-current="page"`.

export type AppShellProps = {
  /** The app's name, from the messages: the brand's accessible name. */
  brandLabel: string;
  /** The main navigation's accessible name. */
  navigationLabel: string;
  /** `NavLink`s, one per screen. */
  navigation: ReactNode;
  /** At the sidebar's foot: the settings' `NavLink` and the user's menu. */
  footer: ReactNode;
  /** The phone's tab bar: `TabLink`s and the "More" menu. */
  tabBar: ReactNode;
  /** The screen: a `Page`, inside a `ScreenTransition`. */
  children: ReactNode;
};

export function AppShell({
  brandLabel,
  navigationLabel,
  navigation,
  footer,
  tabBar,
  children,
}: AppShellProps) {
  return (
    <div className="flex min-h-svh bg-background">
      <aside className="sticky top-0 hidden h-svh w-16 shrink-0 flex-col gap-6 border-r bg-sidebar p-3 text-sidebar-foreground md:flex lg:w-56">
        <div className="flex h-9 items-center px-1">
          <span className="lg:hidden">
            <Brand label={brandLabel} />
          </span>
          <span className="hidden lg:block">
            <Brand label={brandLabel} wordmark />
          </span>
        </div>
        <nav aria-label={navigationLabel} className="flex flex-1 flex-col gap-1">
          {navigation}
        </nav>
        <div className="flex flex-col gap-1">{footer}</div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col pb-safe-16 md:pb-0">{children}</div>
      <nav
        aria-label={navigationLabel}
        className="fixed inset-x-0 bottom-0 z-10 box-content flex h-16 items-stretch justify-around border-t bg-sidebar px-2 pb-safe md:hidden"
      >
        {tabBar}
      </nav>
    </div>
  );
}

type AnchorProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "className" | "children"> & {
  ref?: Ref<HTMLAnchorElement>;
};

export type NavLinkProps = AnchorProps & {
  icon: IconName;
  label: string;
};

/**
 * A screen in the sidebar: its icon, and its label once the sidebar is wide (said to screen
 * readers always). The current screen's background is one element that slides from the item left
 * to the item reached (Motion's shared layout, 200 ms, ease-out); cut under reduced motion.
 */
export function NavLink({ icon, label, ...props }: NavLinkProps) {
  const current = props["aria-current"] === "page";

  return (
    <a
      {...props}
      className="relative isolate flex h-9 items-center gap-3 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground"
    >
      {current ? <CurrentMark layoutId="nav-current" place="nav" /> : null}
      <Icon name={icon} size="lg" />
      <span className="sr-only lg:not-sr-only">{label}</span>
    </a>
  );
}

const subscribeToNothing = () => () => undefined;

/**
 * The current item's mark, which slides to the item reached (Motion's shared layout). On the
 * server and while hydrating it is a plain element: Motion writes a `style` attribute, which the
 * Content Security Policy refuses in the server's markup.
 *
 * It is drawn under its link's content whatever that content's position: the link isolates its
 * layers, and the mark sits below them. A positioned mark is otherwise painted over the content
 * that is not positioned, as the wide sidebar's label is (`lg:not-sr-only` makes it static).
 */
function CurrentMark({ layoutId, place }: { layoutId: string; place: "nav" | "tab" }) {
  const inBrowser = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );

  const className =
    place === "nav"
      ? "absolute inset-0 -z-10 rounded-md bg-muted"
      : "absolute inset-x-4 top-0 -z-10 h-0.5 rounded-full bg-primary";

  if (!inBrowser) {
    return <span data-slot="current-mark" className={className} />;
  }

  // A shared layout needs layout projection: `domMax`, not `domAnimation`.
  return (
    <LazyMotion features={domMax}>
      <m.span
        data-slot="current-mark"
        layoutId={layoutId}
        transition={transition.base}
        className={className}
      />
    </LazyMotion>
  );
}

type ButtonProps = Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "className" | "children" | "type"
> & { ref?: Ref<HTMLButtonElement> };

export type NavButtonProps = ButtonProps & {
  icon: IconName;
  label: string;
};

/** A button that sits among the sidebar's links, like the user's menu's trigger. */
export function NavButton({ icon, label, ...props }: NavButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className="flex h-9 w-full cursor-pointer items-center gap-3 rounded-md px-2.5 text-left text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-popup-open:bg-muted data-popup-open:text-foreground"
    >
      <Icon name={icon} size="lg" />
      <span className="sr-only truncate lg:not-sr-only">{label}</span>
    </button>
  );
}

/**
 * A screen in the phone's tab bar: its icon above its label. The current one's mark slides to the
 * tab reached, as in the sidebar.
 */
export function TabLink({ icon, label, ...props }: NavLinkProps) {
  const current = props["aria-current"] === "page";

  return (
    <a
      {...props}
      className="relative isolate flex flex-1 flex-col items-center justify-center gap-1 text-xs text-muted-foreground aria-[current=page]:font-medium aria-[current=page]:text-foreground"
    >
      {current ? <CurrentMark layoutId="tab-current" place="tab" /> : null}
      <Icon name={icon} size="lg" />
      <span>{label}</span>
    </a>
  );
}

/** The tab bar's last place: a button opening the menu of the other screens. */
export function TabButton({ icon, label, ...props }: NavButtonProps) {
  return (
    <button
      type="button"
      {...props}
      className="relative flex flex-1 cursor-pointer flex-col items-center justify-center gap-1 text-xs text-muted-foreground data-popup-open:text-foreground"
    >
      <Icon name={icon} size="lg" />
      <span>{label}</span>
    </button>
  );
}

/**
 * Moving between screens is one transition: the screen reached fades in (200 ms, ease-out), the
 * frame staying in place. The first screen of a visit shows at once, as the server drew it. `id`
 * names the screen (its path); a change inside a screen (its month) does not fade it. Cut under
 * reduced motion.
 */
export function ScreenTransition({ id, children }: { id: string; children: ReactNode }) {
  const [first, setFirst] = useState<string | null>(id);

  if (first !== null && first !== id) {
    setFirst(null);
  }

  // The first screen is a plain element: Motion would write `style="opacity:1"` into the server's
  // markup, which the Content Security Policy refuses.
  if (first === id) {
    return (
      <div data-slot="screen" className="flex min-w-0 flex-1 flex-col">
        {children}
      </div>
    );
  }

  return (
    <LazyMotion features={domAnimation}>
      <m.div
        key={id}
        data-slot="screen"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={transition.base}
        className="flex min-w-0 flex-1 flex-col"
      >
        {children}
      </m.div>
    </LazyMotion>
  );
}

export type PageProps = {
  /** The screen's name: its only `h1`. */
  title: string;
  /** A sentence under the title, about the whole screen ("Made-up data…"). */
  description?: string;
  /**
   * Someone with a face the screen's subject names (a planned payment's merchant, #484), after the
   * sentence and on its line when there is room: its logo or initials (24 px), then its name.
   */
  who?: AvatarFace;
  /** Beside the title: a screen's main action. */
  actions?: ReactNode;
  /**
   * The month switcher of a month's screen: beside the title on a wide screen; on a phone across
   * the screen under it, a line of its own (the `mobile` wireframe).
   */
  month?: ReactNode;
  /**
   * The screen takes the window's height, down to the tab bar on a phone: its last block
   * (`OperationsLayout`) takes the height left and scrolls in itself, the page staying put (#289).
   * A window too short for that block's least height scrolls the screen itself, above the tab bar:
   * there, two things scroll, the screen and then its block; in a window of any usual size, one.
   */
  fill?: boolean;
  children: ReactNode;
};

/**
 * A screen of the app: its title and the sentence under it, what sits beside them, then its
 * blocks one under the other. The page scrolls when they are taller than the window; with `fill`,
 * the screen scrolls in itself, only when its last block, at its least height, does not fit.
 */
export function Page({
  title,
  description,
  who,
  actions,
  month,
  fill = false,
  children,
}: PageProps) {
  // The frame's column keeps a phone's tab bar clear below the screen (`pb-safe-16`): a screen that
  // fills the window ends above it there. Content past it (a window too short for it) scrolls inside
  // the screen rather than overflow under that bar, out of reach.
  const height = fill ? "h-svh-safe-16 flex-none overflow-y-auto md:h-svh" : "flex-1";

  return (
    <main className={cn("mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-8", height)}>
      <header className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-xl font-semibold">{title}</h1>
          {who === undefined ? (
            description === undefined ? null : (
              <p className="text-sm text-muted-foreground">{description}</p>
            )
          ) : (
            <p className="flex flex-wrap items-center gap-x-1 gap-y-1 text-sm text-muted-foreground">
              {description === undefined ? null : <span>{description} ·</span>}
              <span data-slot="page-who" className="flex min-w-0 items-center gap-1.5">
                <Avatar name={who.name} src={who.src} color={who.color} size="sm" />
                <span className="min-w-0 break-words">{who.name}</span>
              </span>
            </p>
          )}
        </div>
        {month === undefined ? null : (
          // A phone: the switcher spans its line, its arrows at the ends (the `mobile` wireframe).
          <div className="flex max-md:w-full max-md:*:flex-1 max-md:*:justify-between">{month}</div>
        )}
        {actions === undefined ? null : <div className="flex items-center gap-2">{actions}</div>}
      </header>
      {children}
    </main>
  );
}

export type SectionLayoutProps = {
  /** The sections' navigation's accessible name ("Settings"). */
  label: string;
  /** `SectionLink`s, one per section. */
  navigation: ReactNode;
  children: ReactNode;
};

/**
 * Keeps a row of links scrolled sideways so that its current one shows whole: from the start,
 * whenever another becomes current, and whenever the row or a link changes size (a phone turned;
 * the font, come after the first layout, widening the links). At once, never animated, and along
 * the row only, so the page never jumps. Nothing moves while the current one already shows.
 * Returns what stops it.
 */
function followCurrentLink(row: HTMLElement): () => void {
  const reveal = () => {
    const current = row.querySelector('[aria-current="page"]');

    if (current === null) {
      return;
    }

    const shown = row.getBoundingClientRect();
    const link = current.getBoundingClientRect();

    if (link.left < shown.left) {
      row.scrollLeft -= shown.left - link.left;
    } else if (link.right > shown.right) {
      row.scrollLeft += link.right - shown.right;
    }
  };

  reveal();

  const changed = new MutationObserver(reveal);
  const resized = new ResizeObserver(reveal);

  changed.observe(row, { subtree: true, attributeFilter: ["aria-current"] });
  resized.observe(row);

  for (const link of row.children) {
    resized.observe(link);
  }

  return () => {
    changed.disconnect();
    resized.disconnect();
  };
}

/**
 * A screen in sections, like the settings: their links in a column beside the section shown, or
 * in a row above it on a phone. That row scrolls sideways when they do not fit, and shows the
 * current section whole, at once, without motion (#297): a detail in a section (a merchant's page)
 * has no way back but it.
 */
export function SectionLayout({ label, navigation, children }: SectionLayoutProps) {
  const row = useRef<HTMLElement>(null);

  // Before the paint when the screen is reached by navigating; on the first load of a visit, at
  // hydration, the server's page having shown the row unscrolled for a moment.
  useLayoutEffect(() => (row.current === null ? undefined : followCurrentLink(row.current)), []);

  return (
    <div className="flex flex-col gap-6 md:flex-row">
      <nav
        ref={row}
        aria-label={label}
        className="flex shrink-0 gap-1 overflow-x-auto md:w-44 md:flex-col md:overflow-visible"
      >
        {navigation}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-6">{children}</div>
    </div>
  );
}

/** A section's link: the current one stands out (`aria-current="page"`, set by the router). */
export function SectionLink({ label, ...props }: AnchorProps & { label: string }) {
  return (
    <a
      {...props}
      className="flex h-8 items-center rounded-md px-2.5 text-sm whitespace-nowrap text-muted-foreground transition-colors hover:text-foreground aria-[current=page]:bg-muted aria-[current=page]:font-medium aria-[current=page]:text-foreground"
    >
      {label}
    </a>
  );
}

/**
 * A block of a screen under its own heading: a group of settings, say. What it lets the user do
 * sits beside its title (`actions`): a button opening a `Dialog` or a `Sheet`, never a form inside
 * the block (docs/design.md, "Actions and forms"). A block about someone with a face (a merchant's
 * page, #204) shows its `avatar` (40 px) before its heading. No motion of its own.
 */
export function Block({
  title,
  description,
  actions,
  avatar,
  children,
}: {
  title: string;
  description?: string;
  /** Beside the title: the block's actions, `Button`s ("Create a user"). */
  actions?: ReactNode;
  /** Before the title: who the block is about, by its logo or initials; hidden from screen readers. */
  avatar?: AvatarFace;
  children: ReactNode;
}) {
  const heading = (
    <div className="flex flex-col gap-1">
      <h2 className="text-base font-semibold">{title}</h2>
      {description === undefined ? null : (
        <p className="text-sm text-muted-foreground">{description}</p>
      )}
    </div>
  );

  return (
    <section className="flex flex-col gap-4 rounded-lg border bg-card p-5 text-card-foreground">
      <header className="flex flex-wrap items-start justify-between gap-3">
        {avatar === undefined ? (
          heading
        ) : (
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={avatar.name} src={avatar.src} color={avatar.color} size="lg" />
            {heading}
          </div>
        )}
        {actions === undefined ? null : <div className="flex items-center gap-2">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

/**
 * A screen with nothing to show yet, in one block: what will fill it. It fades in (200 ms,
 * ease-out), drawn by CSS so the server's first paint fades in too; cut under reduced motion.
 */
export function ScreenBlock({ children }: { children: ReactNode }) {
  return (
    <section
      data-slot="screen-block"
      className="rounded-lg border bg-card text-card-foreground duration-200 ease-out animate-in fade-in"
    >
      {children}
    </section>
  );
}
