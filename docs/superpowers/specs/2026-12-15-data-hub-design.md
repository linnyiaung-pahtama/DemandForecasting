# Data hub — design (short)

**Why:** brought over from the coworker's app (`public/data.js`), the last of the features the planner asked to add
("add all", 15 Dec 2026). Built while the planner was away; the calls below are mine and open to change.

**What:** a sidebar page (`/data`) with three cards:
- **Sales history**: series and months held, and an import of a longer ERP sales export (same layout as the Actual
  Sales file, e.g. 24 months) into `sales_history` (`POST /api/history`, `app/history_import.py`).
- **Templates**: the four blank input templates the New plan page already offers.
- **Stored**: counts of plans, purchase orders, principals and audit trail lines.

**Calls made**
- Pieces become cartons with the latest plan's packing sizes; items not in that plan, or without a packing size,
  are left out and counted in the reply. No plan yet: the import is refused.
- When the latest plan is split by Yangon and Mandalay the export must have the BranchName column (branches map to
  regions as for a plan's sales file); otherwise the months are kept combined.
- The current month (Myanmar time) is not complete and is left out. A month already in the history is replaced by
  the import, as a newer plan's sales file replaces an older one's.
- The import is written to the audit trail.
- Left out from his page: clearing all data and restoring backups (destructive, and backups are handled outside the
  app), uploads of master data and stock files outside a plan (those come with each plan here), his JSON export.
