# Sidebar Navigation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the dark top bar with a left sidebar that folds to an icon strip, and use a menu on narrow screens.

**Architecture:** A new `Sidebar` component holds the brand, the page links and the fold button. It replaces `TopBar`
in `App.tsx`, and the app becomes a two-column shell: the sidebar, then the page. The fold state is read from and
saved to local storage by a small pure module, like `lib/units.ts`. On narrow screens CSS swaps the sidebar for a
slim bar with a menu button, which opens the links as a panel.

**Tech Stack:** React 19 + TypeScript, react-router-dom 6, Vitest with Testing Library and jsdom (per-file
`// @vitest-environment jsdom`).

**Spec:** `docs/superpowers/specs/2026-12-08-sidebar-nav-design.md`

## Global Constraints

- Pages in order: New plan (`/`, plus icon), Runs (`/history`, list icon, also active on `/runs/*`), Principal
  settings (`/settings`, existing `settings` icon).
- Fold state key `orderplan.sidebar`, values `folded` / `open`. It starts open.
- The fold button reads "Collapse" when open and shows only a chevron when folded. It carries `aria-expanded` and an
  `aria-label` ("Collapse sidebar" / "Expand sidebar").
- Folded links keep their names for screen readers and show them on hover (`title`).
- Narrow screens are 720px and below. They get a slim bar with the brand and a menu button, and no fold button. The
  panel closes when you pick a page.
- The SKU detail drawer goes full height (`top: 0`).
- Keep the top bar's colours: `--ink` background, `--on-dark-muted` links, white and `--ink-2` for active.
- No width animation when the person prefers reduced motion.
- Do not run Prettier.

## Review Focus

- A stored value that isn't `folded` or `open` (or no storage at all) opens the sidebar rather than breaking.
  Covered by `readFolded` tests.
- Runs stays active on a run's sub-pages such as `/runs/12/commits`. Covered by a Sidebar test.
- The narrow-screen menu panel closes after picking a page, so it doesn't stay over the new page. Covered by a
  Sidebar test.
- The plan table keeps its sideways scroll inside the page column and doesn't push the page wider than the window.
  Checked in the app.
- Sticky parts of pages (the plan table header, settings side panel) still stick at the top. Checked in the app.

---

### Task 1: Fold state and the Sidebar component

**Files:**
- Create: `frontend/src/lib/sidebar.ts`, `frontend/src/lib/sidebar.test.ts`
- Create: `frontend/src/components/Sidebar.tsx`, `frontend/src/components/Sidebar.test.tsx`
- Modify: `frontend/src/components/Icon.tsx` (add `plus`, `list`, `chevronLeft`, `menu` to `PATHS`)

**Interfaces:**
- Produces: `SIDEBAR_KEY = 'orderplan.sidebar'`; `readFolded(raw: string | null): boolean` (true only for
  `'folded'`); `foldedValue(folded: boolean): 'folded' | 'open'`.
- Produces: `export default function Sidebar(): JSX.Element`, rendering `<aside className="sidebar">` with
  `data-folded` set when folded, and the menu panel open state in `data-menu-open`.

- [ ] **Step 1: Write the failing tests.** `sidebar.test.ts`: `readFolded('folded')` is true; `readFolded('open')`,
  `readFolded(null)` and `readFolded('junk')` are false; `foldedValue(true) === 'folded'`.
  `Sidebar.test.tsx` (jsdom, rendered in a `MemoryRouter`):
  - shows links named "New plan", "Runs", "Principal settings";
  - at `/runs/12/commits` the Runs link has class `active`;
  - clicking "Collapse sidebar" sets `aria-expanded="false"`, stores `folded`, and the button becomes "Expand sidebar";
  - with `folded` stored, it starts folded and each link has a `title` equal to its name;
  - clicking "Open menu" sets `data-menu-open`, and clicking "Runs" clears it.
- [ ] **Step 2: Run** `npx vitest run src/lib/sidebar.test.ts src/components/Sidebar.test.tsx` from `frontend`.
  Expected: FAIL, the modules don't exist.
- [ ] **Step 3: Implement** `lib/sidebar.ts`, the icons and `Sidebar.tsx`. Move `TopBar`'s Runs-active rule into it.
  Close the menu in an effect on `pathname`.
- [ ] **Step 4: Run** the same command. Expected: PASS.

### Task 2: Shell layout, styles, drawer and README

**Files:**
- Modify: `frontend/src/App.tsx` (render `<div className="shell"><Sidebar /><div className="shell-main">…routes…</div></div>`; remove `TopBar`)
- Modify: `frontend/src/styles/base.css` (replace the `.topbar` rules with `.shell`, `.sidebar` rules and the 720px menu rules)
- Modify: `frontend/src/styles/drawer.css:2-7` (`top: 0`, comment updated)
- Modify: `README.md` (where the top bar is described, if anywhere)

- [ ] **Step 1: Implement the layout.** `.shell` is a two-column flex row. `.sidebar` is sticky, `top: 0`,
  `height: 100vh`, 210px wide open and 60px folded. `.shell-main` has `flex: 1; min-width: 0`. At 720px and below the
  shell stacks: the sidebar becomes a sticky bar and the links show only when `data-menu-open` is set.
- [ ] **Step 2: Run** `npx vitest run; npm run build; npm run lint` from `frontend`. Expected: all pass, eslint clean.
- [ ] **Step 3: Check in the app** at 1500×900, folded and open, on the plan page (table scrolls sideways inside the
  page, table header sticks, drawer is full height), Runs and Principal settings. Then check the mobile size: the
  menu opens and closes on picking a page.
