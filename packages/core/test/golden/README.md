# Golden cases

Each `G*.json` file is one hand-calculated case. Its `arithmetic` lines show the working, so a person can check it without running code. The files are generated from `build_cases.py`, which holds the hand-calculated numbers. The engine is never used to produce expected values.

## Defaults the loader fills in (see `golden.test.ts`)
- **Port:** `INNSA` (Nhava Sheva, `Asia/Kolkata`, UTC+05:30, no DST). DST cases use `USNYC` (`America/New_York`).
- **Container:** `CSQU3054383`. The type comes from `containerType` (default `40HC`).
- **Terms:** id `T`, name `Golden Line tariff`, party LINE, kind PORT_TARIFF, all ports, valid from `2026-01-01` (override with `validFrom`). `mode` can also be overridden.
- **Rule:** `startEvent` and `endEvent` come from the scope:
  - DEMURRAGE: DISCHARGED→GATE_OUT_FULL
  - DETENTION: GATE_OUT_FULL→GATE_IN_EMPTY
  - COMBINED: DISCHARGED→GATE_IN_EMPTY

  Currency is INR. Every other field uses the schema defaults: CALENDAR counting, Sunday as the weekly off-day, START_DAY_COUNTS, FULL_DAY, ABSOLUTE tier numbering, and exclusions not applied after free time.
- **asOf:** `2027-12-31T00:00:00+05:30` unless the case gives one.
- **Money:** integers in paise. ₹1,000 = 100000.

## Calendar used (December 2026)
Tue 1, Wed 2, Thu 3, Fri 4, Sat 5, **Sun 6**, Mon 7 … **Sun 13**, **Sun 20**, Mon 21, Tue 22, Wed 23, Thu 24, **Fri 25** (a holiday in the cases that set it), Sat 26, **Sun 27**, Mon 28, Tue 29.

## Day pattern letters
- `F` free
- `C` chargeable
- `X` excluded weekly off-day
- `H` excluded holiday
- `U` chargeable but unpriced (no tariff)

## Base tariffs
- `BASE40` (40HC): days 1–3 ₹0, days 4–6 ₹1,000/day (100000), day 7+ ₹2,000/day (200000)
- `BASE20` (20GP): days 1–3 ₹0, days 4–6 ₹500/day, day 7+ ₹1,000/day
