# Weeks of the month — design and plan

**Asked for (21 Dec 2026):** "I don't want to use monday week anymore." Week 1 starts on the 1st of the month and the
month's last week ends on its last day. Approved rule: fixed 7-day blocks counted from the 1st, whatever the weekday.

| Week | Days |
|---|---|
| W1 | 1–7 |
| W2 | 8–14 |
| W3 | 15–21 |
| W4 | 22–28 |
| W5 | 29 – last day (none in a 28-day February) |

## Where it applies (one rule everywhere)

- **Weekly forecast file:** its "IMS week n" columns are these blocks (was Sunday-to-Saturday blocks). A month needs 5
  columns, a 28-day February 4.
- **Stock in Transit file:** "Dec W3 Arrival" lands on that week's first day (15 Dec). Was the Monday of a
  Monday-to-Sunday week. "Feb W5" in a 28-day February does not exist: it lands on Feb W4 with a warning, so no stock is
  lost.
- **Commits:** an arrival date counts in the week holding it and lands on that week's first day. Not before the plan
  date's week.
- **Plan page Weeks view:** one column per week of each plan month, under its month, headed "1–7 Dec".
- **Copy:** templates, notes, errors and help text stop mentioning Monday.

## Rulings

- Sundays still carry no weekly-forecast demand (the forecast file gives Sundays no working days). That is about
  working days, not where weeks start; unchanged.
- Saved commits dated on old Mondays are moved to the week holding them when read (a model validator), so old plans
  open, their editor shows valid weeks, and recalculating works.
- Old saved plans keep their numbers until recalculated. Their stored SIT arrival days stay as calculated; the Weeks
  view puts each into the new week holding it.
- Recalculating an old plan re-reads its stored weekly forecast values by position onto the new week days (the
  original file's columns are the same "week 1..5", only the days each covers change).

## Tasks

1. **Backend week rule** — `app/weeks.py`: `month_weeks(year, month) -> list[tuple[date, date]]`,
   `week_start(d) -> date`, `week_end(d) -> date`. `weekly.forecast_weeks` uses it. Tests: `tests/test_weeks.py`,
   `test_weekly.py` updated.
2. **SIT and commits** — `sit.week_start_day(month, week, mtd_month)`, the Feb W5 warning; `Commit.arrival_week`
   snapped by a validator; `commits._check` against `week_start(plan_date)`; `commit_file` uses `week_start`.
   Tests: `test_sit.py`, `test_commits.py`, `test_commit_file.py`.
3. **Templates and copy (backend)** — SIT template has W5 only for months over 28 days; notes for forecast, SIT and
   commit templates; error texts. Tests: `test_templates.py`, `test_replace_file.py`, helpers.
4. **Frontend** — `lib/mode.ts`: `weekStart`, `weekEnd`, `nextWeek`, `weekRangeLabel`, `planWeeks`, `weekLabel`
   ("Dec W3"), `commitWeeks` (`{ start, label }`), `ordersByWeek`, `arrivalsByWeek`; `stockByWeek.ts`
   `stockAtWeekStarts`, `orderLandingsByWeek`; `ledger.ts`; `PlanPage.tsx` week columns; `CommitEditor`,
   `CommitsPanel`, `UploadPage`, `SkuDetail` copy. Tests: `mode.test.ts`, `stockByWeek.test.ts`, `ledger.test.ts`.
5. **Check** — full backend and frontend suites, browser check on scratch data, final review.

## Review Focus

1. A plan date mid-week (e.g. 12 Dec): the first Weeks column is 8–14 Dec and commits may arrive that week.
2. February in a common year (4 weeks) and a leap year (5 weeks: 29 Feb alone).
3. Old saved plans with Monday commits and Monday SIT arrivals open, edit and recalculate.
4. SIT file year choice near a year end (Dec file with Jan W1) still lands in the right year.
5. Weekly forecast months with 4 values against 5 weeks (or 5 against 4) — no crash, nothing silently doubled.
