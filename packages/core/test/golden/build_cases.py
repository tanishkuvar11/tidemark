# Writes the golden JSON files. Every expected number here is hand-calculated (see each case's
# "arithmetic" lines); the engine is never used to produce them.
# Run: python packages/core/test/golden/build_cases.py
import json, os

HERE=os.path.dirname(os.path.abspath(__file__))
BASE40=[{"fromDay":1,"toDay":3,"ratePerDayMinor":0},{"fromDay":4,"toDay":6,"ratePerDayMinor":100000},{"fromDay":7,"toDay":None,"ratePerDayMinor":200000}]
BASE20=[{"fromDay":1,"toDay":3,"ratePerDayMinor":0},{"fromDay":4,"toDay":6,"ratePerDayMinor":50000},{"fromDay":7,"toDay":None,"ratePerDayMinor":100000}]

def dem(**kw):
    r={"scope":"DEMURRAGE","freeDays":3,"tiersByContainerType":{"40HC":BASE40,"20GP":BASE20}}
    r.update(kw)
    return r

def ev(kind,at):
    return {"kind":kind,"at":at}

def D(d,t="10:00"): return ev("DISCHARGED",f"2026-12-{d:02d}T{t}:00+05:30")
def GO(d,t="10:00"): return ev("GATE_OUT_FULL",f"2026-12-{d:02d}T{t}:00+05:30")
def GI(d,t="10:00"): return ev("GATE_IN_EMPTY",f"2026-12-{d:02d}T{t}:00+05:30")

def ch(scope,pattern,total,status="CLOSED",**kw):
    c={"scope":scope,"status":status,"pattern":pattern,"totalMinor":total}
    c.update(kw)
    return c

XMAS=[{"date":"2026-12-25","name":"Christmas"}]
cases=[]

def case(id,title,arith,rules,events,charges,warnings=(),confidence="COMPLETE",explanations=None,**kw):
    c={"id":id,"title":title,"arithmetic":arith,"rules":rules,"events":events,
       "expect":{"confidence":confidence,"warnings":sorted(warnings),"charges":charges}}
    if explanations: c["expect"]["explanations"]=explanations
    c.update(kw)
    cases.append(c)

case("G01","Within free time (calendar days)",
 ["Discharged Tue 1 Dec 10:00, gated out Thu 3 Dec 15:00.",
  "START_DAY_COUNTS: Dec 1, 2, 3 = days 1-3, all within 3 free days.",
  "Total 0."],
 [dem()],[D(1),GO(3,"15:00")],[ch("DEMURRAGE","FFF",0)])

case("G02","Last free day, then the first chargeable day",
 ["Discharged Tue 1 Dec, gated out Fri 4 Dec 09:00.",
  "Days 1-3 (Dec 1-3) free.",
  "Day 4 (Dec 4) is in tier 2 (days 4-6) at Rs 1,000.",
  "Total Rs 1,000 = 100000 paise."],
 [dem()],[D(1),GO(4,"09:00")],[ch("DEMURRAGE","FFFC",100000,amounts=[0,0,0,100000])],
 clauseRefs={"DEMURRAGE.freeDays":"§4.1","DEMURRAGE.tiers":"§4.2"},
 explanations={"0":"Day 1 of demurrage (Tue 1 Dec 2026): free — day 1 of 3 free days under Golden Line tariff §4.1.",
               "3":"Day 4 of demurrage (Fri 4 Dec 2026): tier 2 (days 4–6) at ₹1,000/day under Golden Line tariff §4.2."})

case("G03","Last day of tier 2",
 ["Dec 1-6 = 6 days. Days 1-3 free; days 4, 5, 6 in tier 2 at Rs 1,000.",
  "3 x 100000 = 300000."],
 [dem()],[D(1),GO(6,"18:00")],[ch("DEMURRAGE","FFFCCC",300000)])

case("G04","First day of tier 3",
 ["Dec 1-7 = 7 days. Days 4-6 at Rs 1,000 = 300000; day 7 starts tier 3 at Rs 2,000 = 200000.",
  "Total 500000."],
 [dem()],[D(1),GO(7,"08:00")],[ch("DEMURRAGE","FFFCCCC",500000,amounts=[0,0,0,100000,100000,100000,200000])])

case("G05","Deep into tier 3",
 ["Dec 1-15 = 15 days.",
  "Days 4-6: 3 x 100000 = 300000.",
  "Days 7-15: 9 x 200000 = 1800000.",
  "Total 2100000 (Rs 21,000)."],
 [dem()],[D(1),GO(15,"11:00")],[ch("DEMURRAGE","FFF"+"C"*12,2100000)])

case("G06","NEXT_DAY_COUNTS: the discharge day is not counted",
 ["Discharged Tue 1 Dec 10:00; counting starts Wed 2 Dec.",
  "Gate-out Mon 7 Dec: Dec 2-7 = 6 days.",
  "Days 4-6 = Dec 5, 6, 7 at Rs 1,000 = 300000."],
 [dem(firstDayConvention="NEXT_DAY_COUNTS")],[D(1),GO(7)],[ch("DEMURRAGE","FFFCCC",300000)])

case("G07","NEXT_DAY_COUNTS with same-day gate-out",
 ["Discharged and gated out on Tue 1 Dec. Counting would start Dec 2, after the end.",
  "No days, 0."],
 [dem(firstDayConvention="NEXT_DAY_COUNTS")],[D(1,"08:00"),GO(1,"20:00")],[ch("DEMURRAGE","",0)])

case("G08","Days are counted in port-local time, not UTC",
 ["Discharged 2026-12-01T20:00Z = Wed 2 Dec 01:30 IST.",
  "Gate-out Sat 5 Dec 10:00 IST: Dec 2-5 = 4 local days (UTC dates would give 5).",
  "Day 4 = Dec 5 at Rs 1,000 = 100000."],
 [dem()],[ev("DISCHARGED","2026-12-01T20:00:00Z"),GO(5)],[ch("DEMURRAGE","FFFC",100000)])

case("G09","An end exactly at local midnight does not touch that date",
 ["Discharged Tue 1 Dec 10:00, gated out 2026-12-05T00:00 IST (the start of Dec 5).",
  "Dates touched: Dec 1-4 = 4 days. Day 4 at Rs 1,000 = 100000."],
 [dem()],[D(1),ev("GATE_OUT_FULL","2026-12-05T00:00:00+05:30")],[ch("DEMURRAGE","FFFC",100000)])

case("G10","WORKING days: a Sunday inside free time is excluded",
 ["Discharged Fri 4 Dec. Fri 4 = day 1, Sat 5 = day 2.",
  "Sun 6: only 2 of 3 free days used, so it is excluded (X).",
  "Mon 7 = day 3 (free). Tue 8 = day 4 and Wed 9 = day 5, both tier 2 at Rs 1,000.",
  "Total 200000."],
 [dem(dayCounting="WORKING")],[D(4),GO(9)],[ch("DEMURRAGE","FFXFCC",200000)])

case("G11","WORKING days: a Sunday after free time is charged (default)",
 ["Discharged Wed 2 Dec: Dec 2, 3, 4 = days 1-3 free.",
  "Sat 5 = day 4. Sun 6: free time is used up and exclusionsApplyAfterFreeTime=false, so it counts as day 5 and is charged.",
  "Mon 7 = day 6 (Rs 1,000). Tue 8 = day 7, tier 3 (Rs 2,000).",
  "Days 4, 5, 6: 3 x 100000, plus day 7: 200000 = 500000."],
 [dem(dayCounting="WORKING")],[D(2),GO(8)],[ch("DEMURRAGE","FFFCCCC",500000)],
 explanations={"4":"Day 5 of demurrage (Sun 6 Dec 2026): tier 2 (days 4–6) at ₹1,000/day under Golden Line tariff. This weekly off-day (Sunday) is charged because free time has ended."})

case("G12","WORKING days: exclusions also apply after free time",
 ["Same events as G11, with exclusionsApplyAfterFreeTime=true.",
  "Sun 6 is excluded. Mon 7 = day 5, Tue 8 = day 6.",
  "Days 4, 5, 6 at Rs 1,000 = 300000."],
 [dem(dayCounting="WORKING",exclusionsApplyAfterFreeTime=True)],[D(2),GO(8)],[ch("DEMURRAGE","FFFCXCC",300000)])

case("G13","WORKING days: a holiday and a Sunday inside free time",
 ["Holiday Fri 25 Dec (Christmas, illustrative). Discharged Thu 24 Dec = day 1.",
  "Fri 25: holiday during free time, so H. Sat 26 = day 2. Sun 27: off-day during free time, so X.",
  "Mon 28 = day 3 (free). Tue 29 = day 4 at Rs 1,000.",
  "Total 100000."],
 [dem(dayCounting="WORKING")],[D(24),GO(29)],[ch("DEMURRAGE","FHFXFC",100000)],holidays=XMAS,
 explanations={"1":"Fri 25 Dec 2026 is not counted for demurrage: holiday (Christmas), not counted during free time under Golden Line tariff."})

case("G14","WORKING days: a holiday after free time is charged (default)",
 ["Discharged Mon 21 Dec: Dec 21, 22, 23 = days 1-3 free. Thu 24 = day 4.",
  "Fri 25 is a holiday, but free time is already used, so it is charged as day 5. Sat 26 = day 6.",
  "3 x 100000 = 300000."],
 [dem(dayCounting="WORKING")],[D(21),GO(26)],[ch("DEMURRAGE","FFFCCC",300000)],holidays=XMAS)

case("G15","WORKING days: a holiday after free time is excluded when configured",
 ["As G14, with exclusionsApplyAfterFreeTime=true. Fri 25 is excluded (H).",
  "Thu 24 = day 4, Sat 26 = day 5. 2 x 100000 = 200000."],
 [dem(dayCounting="WORKING",exclusionsApplyAfterFreeTime=True)],[D(21),GO(26)],[ch("DEMURRAGE","FFFCHC",200000)],holidays=XMAS,
 explanations={"4":"Fri 25 Dec 2026 is not counted for demurrage: holiday (Christmas), excluded even after free time under Golden Line tariff."})

case("G16","CALENDAR days ignore holidays and Sundays",
 ["Same events as G13, but CALENDAR counting: Dec 24-29 = 6 days.",
  "Days 4-6 (Dec 27, 28, 29) at Rs 1,000 = 300000."],
 [dem()],[D(24),GO(29)],[ch("DEMURRAGE","FFFCCC",300000)],holidays=XMAS)

T2=[{"fromDay":1,"toDay":2,"ratePerDayMinor":100000},{"fromDay":3,"toDay":None,"ratePerDayMinor":200000}]
case("G17","Tier numbering AFTER_FREE_TIME",
 ["3 free days. Tiers are numbered from the first chargeable day: chargeable days 1-2 at Rs 1,000, day 3+ at Rs 2,000.",
  "Dec 1-7 = 7 days. Days 4 and 5 are chargeable days 1 and 2, at 100000 each. Days 6 and 7 are chargeable days 3 and 4, at 200000 each.",
  "Total 2 x 100000 + 2 x 200000 = 600000."],
 [dem(tierNumbering="AFTER_FREE_TIME",tiersByContainerType={"40HC":T2})],[D(1),GO(7)],
 [ch("DEMURRAGE","FFFCCCC",600000,amounts=[0,0,0,100000,100000,200000,200000])],
 explanations={"3":"Day 4 of demurrage (Fri 4 Dec 2026): tier 1 (chargeable days 1–2) at ₹1,000/day under Golden Line tariff."})

case("G18","The same tiers read as ABSOLUTE day numbers",
 ["Tiers: days 1-2 at Rs 1,000, day 3+ at Rs 2,000, counted from discharge.",
  "Days 1-3 are free anyway; days 4-7 all fall in tier 2 at Rs 2,000.",
  "4 x 200000 = 800000 (vs 600000 in G17)."],
 [dem(tierNumbering="ABSOLUTE",tiersByContainerType={"40HC":T2})],[D(1),GO(7)],[ch("DEMURRAGE","FFFCCCC",800000)])

P=[{"fromDay":1,"toDay":1,"ratePerDayMinor":0},{"fromDay":2,"toDay":None,"ratePerDayMinor":240000}]
case("G19","PRORATE_HOURS: the last part-day is charged pro rata",
 ["1 free day; then Rs 2,400/day (Rs 100/hour). The clock runs in 24h steps from Tue 1 Dec 10:00.",
  "Step 1: Dec 1 10:00 to Dec 2 10:00, free.",
  "Step 2: Dec 2 10:00 to Dec 3 10:00, a full day: 240000.",
  "Step 3: Dec 3 10:00 to 16:00 = 6h of 24h: 240000 x 6/24 = 60000.",
  "Total 300000."],
 [dem(freeDays=1,partialDay="PRORATE_HOURS",tiersByContainerType={"40HC":P})],[D(1),GO(3,"16:00")],
 [ch("DEMURRAGE","FCC",300000,amounts=[0,240000,60000])],
 explanations={"2":"Day 3 of demurrage (Thu 3 Dec 2026): tier 2 (days 2+) at ₹2,400/day under Golden Line tariff. Part day: 6h of 24h (25%), charged ₹600."})

case("G20","PRORATE_HOURS with NEXT_DAY_COUNTS",
 ["The clock starts at the next local midnight, Wed 2 Dec 00:00.",
  "Dec 2 00:00 to Dec 3 00:00 is free. Dec 3 00:00 to 06:00 = 6h: 240000 x 6/24 = 60000."],
 [dem(freeDays=1,partialDay="PRORATE_HOURS",firstDayConvention="NEXT_DAY_COUNTS",tiersByContainerType={"40HC":P})],
 [D(1),GO(3,"06:00")],[ch("DEMURRAGE","FC",60000)])

case("G21","Missing end event: counted up to asOf",
 ["No gate-out yet. asOf is Sat 5 Dec 12:00 IST.",
  "Dec 1-5 = 5 days; days 4 and 5 at Rs 1,000 = 200000. Status RUNNING."],
 [dem()],[D(1)],[ch("DEMURRAGE","FFFCC",200000,status="RUNNING")],warnings=["RUNNING"],asOf="2026-12-05T12:00:00+05:30")

C5=[{"fromDay":1,"toDay":5,"ratePerDayMinor":0},{"fromDay":6,"toDay":10,"ratePerDayMinor":150000},{"fromDay":11,"toDay":None,"ratePerDayMinor":300000}]
case("G22","COMBINED free time from discharge to empty return",
 ["5 combined free days; Rs 1,500/day for days 6-10, Rs 3,000/day from day 11.",
  "Discharge Dec 1 to empty return Dec 12 = 12 days (the gate-out on Dec 4 does not stop the clock).",
  "Days 6-10: 5 x 150000 = 750000. Days 11-12: 2 x 300000 = 600000. Total 1350000."],
 [{"scope":"COMBINED","freeDays":5,"tiersByContainerType":{"40HC":C5}}],[D(1),GO(4),GI(12)],
 [ch("COMBINED","FFFFFCCCCCCC",1350000)])

DT=[{"fromDay":1,"toDay":4,"ratePerDayMinor":0},{"fromDay":5,"toDay":None,"ratePerDayMinor":120000}]
case("G23","Split demurrage and detention on the same events",
 ["Demurrage Dec 1 to gate-out Dec 4: FFFC = 100000.",
  "Detention Dec 4 to empty return Dec 12 = 9 days (Dec 4 counts for both, START_DAY_COUNTS).",
  "Detention: 4 free, then days 5-9 = 5 x 120000 = 600000.",
  "Ledger total 700000."],
 [dem(),{"scope":"DETENTION","freeDays":4,"tiersByContainerType":{"40HC":DT}}],[D(1),GO(4),GI(12)],
 [ch("DEMURRAGE","FFFC",100000),ch("DETENTION","FFFFCCCCC",600000)])

case("G24","Detention-only terms while the container is still at the terminal",
 ["Only DISCHARGED exists; the detention clock starts at gate-out, so it has not started.",
  "0, status NOT_STARTED, informational warning only."],
 [{"scope":"DETENTION","freeDays":4,"tiersByContainerType":{"40HC":DT}}],[D(1)],
 [ch("DETENTION","",0,status="NOT_STARTED")],warnings=["NOT_STARTED"],asOf="2026-12-05T12:00:00+05:30")

case("G25","Gate-out recorded but discharge missing",
 ["The demurrage clock cannot start without DISCHARGED. 0, PARTIAL."],
 [dem()],[GO(4)],[ch("DEMURRAGE","",0,status="NOT_STARTED")],warnings=["MISSING_START_EVENT"],confidence="PARTIAL")

case("G26","Events out of order",
 ["Gate-out (Dec 3) is before discharge (Dec 5): nothing is charged until the events are corrected. PARTIAL."],
 [dem()],[D(5),GO(3)],[ch("DEMURRAGE","",0)],warnings=["OUT_OF_ORDER_EVENTS"],confidence="PARTIAL")

case("G27","No tariff for the container type",
 ["The container is a 45HC; the tariff only has 40HC and 20GP.",
  "Dec 1-5: 3 free, then days 4-5 chargeable but unpriced (U). 0, PARTIAL."],
 [dem()],[D(1),GO(5)],[ch("DEMURRAGE","FFFUU",0)],warnings=["NO_TARIFF_FOR_CONTAINER_TYPE"],confidence="PARTIAL",containerType="45HC")

RATES={"20GP":50000,"40GP":100000,"40HC":110000,"45HC":130000,"20RF":150000,"40RF":250000}
ALL={t:[{"fromDay":1,"toDay":2,"ratePerDayMinor":0},{"fromDay":3,"toDay":None,"ratePerDayMinor":r}] for t,r in RATES.items()}
for i,(t,r) in enumerate(RATES.items()):
    case(f"G{28+i}",f"Container type {t}",
     [f"2 free days, then Rs {r//100:,}/day for {t}.",
      "Dec 1-5 = 5 days; days 3, 4, 5 are chargeable.",
      f"3 x {r} = {3*r}."],
     [dem(freeDays=2,tiersByContainerType=ALL)],[D(1),GO(5)],[ch("DEMURRAGE","FFCCC",3*r)],containerType=t)

case("G34","Events after asOf are ignored",
 ["The gate-out on Dec 10 is after asOf (Dec 5 12:00), so the container is treated as still at the terminal.",
  "Same as G21: 200000, RUNNING."],
 [dem()],[D(1),GO(10)],[ch("DEMURRAGE","FFFCC",200000,status="RUNNING")],
 warnings=["EVENT_AFTER_AS_OF","RUNNING"],asOf="2026-12-05T12:00:00+05:30")

case("G35","The clock started before the terms were valid",
 ["Terms are valid from 2027-01-01; discharge was 2026-12-01. Calculated anyway (FFFC = 100000) but flagged PARTIAL."],
 [dem()],[D(1),GO(4)],[ch("DEMURRAGE","FFFC",100000)],warnings=["TERMS_NOT_VALID_ON_DATE"],confidence="PARTIAL",validFrom="2027-01-01")

case("G36","Duplicate discharge events: the earliest is used",
 ["DISCHARGED on Dec 1 and Dec 2; Dec 1 is used. FFFC = 100000, flagged PARTIAL."],
 [dem()],[D(1),D(2),GO(4)],[ch("DEMURRAGE","FFFC",100000)],warnings=["DUPLICATE_EVENT"],confidence="PARTIAL")

FLAT=[{"fromDay":1,"toDay":None,"ratePerDayMinor":240000}]
NY_EV=[ev("DISCHARGED","2027-03-13T10:00:00-05:00"),ev("GATE_OUT_FULL","2027-03-15T10:00:00-04:00")]
case("G37","DST spring-forward with PRORATE_HOURS (America/New_York)",
 ["Clocks jump from 02:00 to 03:00 on Sun 14 Mar 2027.",
  "Step 1: Mar 13 10:00 EST to Mar 14 10:00 EDT is one local day (23 real hours), so it is a full day: 240000.",
  "Step 2: Mar 14 10:00 to Mar 15 10:00 (24h): 240000.",
  "Total 480000 (naive 24h arithmetic would give 1 day + 23/24)."],
 [dem(freeDays=0,partialDay="PRORATE_HOURS",currency="USD",tiersByContainerType={"40HC":FLAT})],NY_EV,
 [ch("DEMURRAGE","CC",480000)],port="USNYC")

case("G38","DST with FULL_DAY calendar counting",
 ["Local dates touched: Mar 13, 14, 15 = 3 days x 240000 = 720000."],
 [dem(freeDays=0,currency="USD",tiersByContainerType={"40HC":FLAT})],NY_EV,[ch("DEMURRAGE","CCC",720000)],port="USNYC")

FS=[{"fromDay":1,"toDay":2,"ratePerDayMinor":0},{"fromDay":3,"toDay":None,"ratePerDayMinor":100000}]
case("G39","Custom weekly off-days (Friday and Saturday)",
 ["weeklyOffDays [5, 6]. Discharged Thu 3 Dec = day 1.",
  "Fri 4 and Sat 5 are excluded during free time. Sun 6 = day 2. Mon 7 = day 3 at Rs 1,000."],
 [dem(freeDays=2,dayCounting="WORKING",weeklyOffDays=[5,6],tiersByContainerType={"40HC":FS})],[D(3),GO(7)],
 [ch("DEMURRAGE","FXXFC",100000)])

case("G40","Zero free days with same-day gate-out",
 ["No free time. Discharged and gated out on Dec 1: one day touched, and START_DAY_COUNTS makes it day 1 at Rs 1,000 = 100000."],
 [dem(freeDays=0,tiersByContainerType={"40HC":[{"fromDay":1,"toDay":None,"ratePerDayMinor":100000}]})],
 [D(1,"09:00"),GO(1,"17:00")],[ch("DEMURRAGE","C",100000)])

case("G41","At-actuals customer terms",
 ["AT_ACTUALS terms have no rules of their own: the customer pays exactly the line's charge (compared in Layer 2).",
  "No charges here; informational warning only."],
 [],[D(1),GO(4)],[],warnings=["AT_ACTUALS_TERMS"],mode="AT_ACTUALS")

for c in cases:
    with open(os.path.join(HERE,f"{c['id']}.json"),"w",encoding="utf-8") as f:
        json.dump(c,f,indent=2,ensure_ascii=False)
        f.write("\n")
print(len(cases),"cases")
