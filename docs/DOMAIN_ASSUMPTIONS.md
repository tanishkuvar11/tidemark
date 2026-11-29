# Domain assumptions (for the domain expert to confirm)

Each item is configurable in data. The default shown is what Tidemark uses when a contract doesn't say otherwise. Please mark each ✅ (correct), ❌ (wrong; please give the right convention) or ❓.

| # | Assumption | Default | Confirm |
|---|---|---|---|
| A1 | Days are counted in the port's local time zone (Asia/Kolkata for Indian ports). | Port-local | |
| A2 | The day of the start event (e.g. discharge) counts as day 1. | `START_DAY_COUNTS` | |
| A3 | Any part of a calendar day counts as a full day. | `FULL_DAY` | |
| A4 | Free days are counted in calendar days (Sundays and holidays included). | `CALENDAR` | |
| A5 | When counting in working days, the weekly off-day is Sunday. | `[0]` (Sunday) | |
| A6 | Once charges start, Sundays and holidays are charged as normal ("once on demurrage, always on demurrage"). | `exclusionsApplyAfterFreeTime=false` | |
| A7 | Tier day numbers in tariffs count from the start event ("days 6–10" = day 6 since discharge). | `ABSOLUTE` | |
| A8 | Import demurrage runs from discharge to gate-out full; detention runs from gate-out full to empty return. | — | |
| A9 | "At actuals" customers are billed exactly the line's charge; the only gap is cash timing. | — | |
| A10 | Holiday tables in demo data are illustrative, not official. | — | |

_More will be added during Layer 1._
