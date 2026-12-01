# Domain assumptions (for the domain expert to confirm)

Every item below can be set per contract. The **default** is what Tidemark uses when a contract doesn't say otherwise. Please mark each one ✅ (correct), ❌ (wrong; please give the right convention) or ❓ (it depends; please explain).

## How days are counted

| # | Question | Default | Confirm |
|---|---|---|---|
| A1 | Are days counted in the port's local time (IST for Indian ports), not UTC? | Port-local time | |
| A2 | Is the day of discharge (or gate-out, for detention) day 1? | Yes (`START_DAY_COUNTS`). Option: `NEXT_DAY_COUNTS`. | |
| A3 | Does any part of a calendar day count as a full day? | Yes (`FULL_DAY`). Option: pro-rate by the hour. | |
| A4 | If a container leaves at exactly 00:00, is that day charged? | No: an end at exactly midnight doesn't touch the new day. | |
| A5 | Are free days calendar days (Sundays and holidays count)? | Yes (`CALENDAR`). Option: `WORKING` days. | |
| A6 | With working-day counting, which days are off? | Sunday only. Configurable, e.g. Friday + Saturday. | |
| A7 | Once free time is over, are Sundays and holidays charged ("once on demurrage, always on demurrage")? | Yes, charged. Option: keep excluding them. | |
| A8 | If a Sunday falls inside free time under working-day counting, does it extend the free time? | Yes: it isn't counted and doesn't use up a free day. | |

## Tariffs

| # | Question | Default | Confirm |
|---|---|---|---|
| A9 | Does "days 6–10 at ₹X" count from discharge (day 6 since discharge)? | Yes (`ABSOLUTE`). Option: count from the first chargeable day. | |
| A10 | Is each day charged at its own tier's rate (slab-wise), not the whole stay at the highest tier reached? | Slab-wise | |
| A11 | Do rates depend on container type (20GP, 40HC, reefers…)? | Yes, a separate tier table per type | |

## Clocks

| # | Question | Default | Confirm |
|---|---|---|---|
| A12 | Import demurrage runs from discharge to gate-out full. | — | |
| A13 | Import detention runs from gate-out full to empty return at the line's depot. | — | |
| A14 | With separate demurrage and detention, the gate-out day counts as a demurrage day **and** a detention day. | Yes (both clocks include it) | |
| A15 | With combined ("merged") free time, one clock runs from discharge to empty return. | — | |
| A16 | Pro-rated part days are rounded to the nearest paisa, with halves rounded up. | — | |

## Billing

| # | Question | Default | Confirm |
|---|---|---|---|
| A17 | "At actuals" customers are billed exactly what the line charges; the only gap is cash timing. | — | |
| A18 | Which terms apply: a contract with that party for that port, then a contract for all ports, then the port tariff, then a default. | — | |

## Data

| # | Question | Default | Confirm |
|---|---|---|---|
| A19 | Holiday tables in the demo are illustrative, not official port holiday lists. | — | |
| A20 | If event data is wrong (missing discharge, gate-out before discharge), nothing is charged for that clock until it's corrected, and the ledger is marked PARTIAL. | — | |

## Money and cash flow (Layer 2)

| # | Question | Default | Confirm |
|---|---|---|---|
| A21 | Does the forwarder pay the line's D&D within 0-2 days of the empty return (so the release isn't blocked)? | Yes | |
| A22 | Is the customer invoiced about 2 days after the empty return, and does the credit period start from the invoice date? | Yes | |
| A23 | Is a 12% annual cost of capital a fair default for the financing cost of the float? | 12% | |
| A24 | Do customers usually pay the undisputed part of an invoice and hold back the disputed days? | Yes | |
| A25 | Is "early warning" most useful at 72 hours before free time ends? | 72 h | |
| A26 | Is a customer dispute raised against an invoiced charge (not against days that are still accruing)? | Yes: days on a container become disputable once it is invoiced | |
| A27 | Should customers only hear about days they themselves will pay for? (Telling them when the line starts charging would reveal the forwarder's terms.) | Yes | |
| A28 | Is one JSM organization per customer company the right way to say which customer a portal user belongs to? | Yes | |
| A29 | When a dispute is accepted, is the full disputed amount credited (no partial acceptance)? | Full credit; partial acceptance later if needed | |
| A30 | Does a billing snapshot cover the customer-side ledger only (what the customer is invoiced), not the line's charges? | Customer side only | |
| A31 | NEEDS EXPERT CONFIRMATION. When charges are in several currencies, should Exposure report in the currency most charges use and list the others separately (current), or convert everything at a set FX rate? | Most-used currency; others listed, never added | |
| A32 | NEEDS EXPERT CONFIRMATION. Is ₹100 crore (1,000,000,000.00) a day a safe upper limit for any D&D rate? Higher rates are rejected. | Yes | |
| A33 | NEEDS EXPERT CONFIRMATION. A rule with impossible numbers (e.g. negative free days) is skipped with a warning and the other rules still calculate. Should the whole ledger stop instead? | Skip that rule, warn | |
| A34 | NEEDS EXPERT CONFIRMATION. If two people edit the same customer terms at once, the second save is refused and asked to reload (current), rather than merged. | Refuse and reload | |
| A35 | NEEDS EXPERT CONFIRMATION. After a dispute is decided, may the customer dispute the same days again (e.g. with new evidence)? | Yes, once the earlier dispute is decided | |
