# Edit a submitted plan — design (short)

**Why:** brought over from the coworker's app (`lib/engine.js` "edits on a submitted plan"), second of the features
the planner asked to add ("add all", 15 Dec 2026). Built while the planner was away; the calls below are mine,
following the coworker's app, and open to change.

**What:** a submitted plan stays frozen as submitted, but its order quantities can be changed. Edits are stored
apart (`plan_edits`, plus `plan_edit_log` for every change) and laid on top to give the "updated order plan".

**Calls made**
- Only submitted plans (409 otherwise); any planned order of a row with holding set; whole cartons, 0 or more.
  All changes in one request are checked first: all or nothing.
- Later orders are not re-simulated; each month's closing and the next opening follow the edited quantities.
  An edited order's MOQ flag is cleared; the log records whether the new quantity is below the MOQ.
- Setting an order back to its submitted quantity removes the edit (and is logged).
- The updated plan is the default everywhere once there are edits (plan page, summary, Excel, Command Center, new
  POs); `?version=original` shows the plan as submitted. While the submitted version is shown, nothing is editable
  and Create POs is off (POs are made from the updated plan); Excel exports the version on screen.
- Editing happens in the SKU drawer's 12 months tab (not in the plan table itself); an Edits tab lists the log.

**Approaches considered:** edit cells in the plan table (as the coworker's app) vs in the SKU drawer. The drawer
was chosen: the plan table is the app's most complex page, and the drawer already lists each order by date.
