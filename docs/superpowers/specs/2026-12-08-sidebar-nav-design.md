# Sidebar navigation

## Why

The dark top bar has room for three links. More pages are coming, and a sidebar has room for them: they are added
as more rows. It has to fold away, because the plan table is the widest thing in the app and needs the width.

## Goals

- The top bar becomes a sidebar on the left of every page, with the brand at the top and each page as an icon and
  its name.
- A button folds it to a strip of icons only, and unfolds it again. The app remembers the choice in the browser.
- Folded, every page is still one click away, and you can see which page you're on.

## Non-goals

- New pages or groups of pages. The sidebar only has to leave room for them.
- A keyboard shortcut for folding.
- Unfolding when the mouse hovers over it.

## Anti-goals

- The plan table losing more width than it has to. Folded, the sidebar is about 60px.
- A sidebar that hides which page you're on, or takes two clicks to reach a page.

## Approaches

1. **Labels that fold to an icon strip (picked).** About 210px with icons and names. Folded, it's about 60px with
   icons only, and each icon names its page on hover. It saves almost as much width as 2 without hiding where you
   are, and grows naturally as pages are added.
2. **Hide it completely**, with a menu button to bring it back over the page. It gives the most width, but every
   move between pages takes two clicks and nothing on screen shows which page you're on.
3. **An icon strip that widens on hover.** It needs no button, but it opens when you just pass the mouse over it,
   which gets in the way next to a table you scroll sideways. It also does nothing on touch screens.

## Design

- **Layout.** The sidebar and the page sit side by side. The sidebar stays in place, full height, while the page
  scrolls. The page takes the rest of the width and keeps its current maximum width, centred.
- **Look.** It keeps the top bar's dark background, text colours, and active and hover styles. At the top is the
  brand: the mark and "Order Plan" unfolded, the mark only folded.
- **Pages, in order.**
  - New plan, with a plus icon.
  - Runs, with a list icon. It's the active item on a run's pages too, as today.
  - Principal settings, with the existing settings icon.
- **Folding.** A button at the bottom says "Collapse" with a chevron when unfolded, and shows only the chevron when
  folded. Screen readers hear its name, "Collapse sidebar" or "Expand sidebar".
  - Folded, each link keeps its name for screen readers and shows it on hover as a tooltip.
  - The choice is saved in local storage under `orderplan.sidebar` and starts unfolded.
- **SKU detail drawer.** It now opens full height from the top of the window. Today it sits under the 56px top bar,
  in `drawer.css`.
- **Narrow screens (720px and below).** There's no room for a sidebar. A slim top bar shows the brand and a menu
  button. The button opens the links as a panel over the page. The panel closes when you pick a page, press Esc or
  click outside it. The folding button isn't shown at this width.
- **Popovers** on the plan page (the explanation and the Columns menu) slide back out from under the sidebar, not
  just inside the window.

## Left to the builder

- The exact widths, spacing and the width animation (none if the person prefers reduced motion).
- The new icons' paths, drawn in the existing `Icon` style.
- Whether the sidebar's markup lives in `App.tsx` or its own component.

## My calls

- It starts unfolded the first time. Everyone has the bar today, so unfolded is the smallest surprise.
- On narrow screens it becomes a menu instead of a sidebar.
- The drawer opens full height, since nothing sits above it any more.
- Two layouts that switched on the window width now switch on the room beside the sidebar: the Principal settings
  change log (beside the table once the layout is 1104px wide) and the New plan checklist (under the steps at 936px
  and below). At 1280px the change log sits beside the table only with the sidebar folded.
- The New plan checklist and the settings change log stick 24px and 20px from the top, no longer leaving room for
  the old 56px bar.
