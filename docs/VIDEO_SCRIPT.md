# Demo video script (target 4:45, hard limit under 5:00)

Record on **tidemark-dev** (it has Jira Service Management, the customer portal connected, and Rovo with the Teamwork
Graph connector). Before recording: Setup → **Reload demo** so the data is fresh, browser at 1440×900, Jira in light
theme, notifications off, zoom 100%.

Rules from the hackathon: public on YouTube, no copyrighted music (use none, or a royalty-free track you have a
licence for), no third-party trademarks or logos beyond Atlassian's own product UI. All companies in the demo are
fictional (Meridian Line, Brightmart Retail and so on). Do not show any real customer, line or person's details.

The figures below are what the demo produces; if a number on screen differs, say the one on screen.

---

## 0:00 to 0:30 · The problem, from someone who lives it

**Shot:** the domain expert on camera (or voice over a slow pan of the Evidence Ledger), plain background.

**Expert, in his own words.** Talking points, not a script:
- Forwarders pay the shipping line's demurrage and detention immediately; they bill their customer weeks later.
- The line's terms and the customer's contract are different: free days, rates, working days versus calendar days,
  holidays.
- The difference gets absorbed quietly, container by container, and no one can say which day cost what.

**Hook (on screen, then spoken):** "On one shipment of three containers, a forwarder paid the line ₹2,62,500 and could
recover only ₹87,000. Tidemark shows every day of that ₹1,75,500."

---

## 0:30 to 1:45 · Gap Simulator

**Clicks**
1. Open the **TDM** space → **Tidemark** tab → **Gap Simulator**.
2. Point at the two columns: *Meridian Line D&D tariff 2026* versus *Brightmart negotiated D&D terms*. Highlighted
   rows differ.
3. Hover the loss map: "every cell is a pickup day and return day; red is money the forwarder loses."
4. In the **Customer** column, change Demurrage **Free days** from 7 to 5. The loss map changes as you type.
   Then type 400 into the same field to show the inline validation ("At most 365"), and set it back to 5.
5. Click a red cell → the day-by-day ledger for that scenario opens. Click **Why?** → the waterfall splits the gap into
   its causes (free days, counting rules, rates).
6. Scroll to **Fix the quote** → **Find the smallest fix** → read the first suggestion and its "closes the gap" tag →
   **Apply**. The map cools.

**Voice:** "Before the quote is signed, you can see exactly where the two contracts disagree and what to change."

---

## 1:45 to 2:45 · Evidence Ledger

**Clicks**
1. **Evidence Ledger** tab (or open issue TDM-1 and its Tidemark Evidence Ledger panel).
2. The three totals: line charges ₹2,62,500, recoverable ₹87,000, absorbed ₹1,75,500.
3. Pick the first container. On the calendar strip, point out free days, tier 1 and tier 2 days (numbered), and a
   hatched day that is not counted (holiday or weekly off day).
4. Click a charged day → the receipt drawer: the rule, the tier, the rate, and why it counts. Press Escape.
5. **Why?** for the shipment's gap.
6. **Mark ready to bill** → "Billing snapshot v1 frozen". Then **Correct an event…** → change the empty return time →
   save. The ledger re-prices and the billing card shows the snapshot no longer matches; open **Versions and changes** to show the
   verified chain and the day-level diff.

**Voice:** "Every rupee has a receipt, and what we billed is frozen with a tamper-evident hash."

---

## 2:45 to 3:40 · Customer portal dispute

**Clicks**
1. Switch to the customer's browser profile (a portal customer in Brightmart's organization) and open the service
   space's portal. The **D&D statement** shows Brightmart's shipments, its reminders, and nothing about line costs.
2. **View days** on MRDN-NSA-24117 → pick the container → **Dispute days…** → select two charged days → type a reason
   ("The empty depot was closed for stocktaking") → **Raise dispute (₹…)**. "Dispute raised as request …".
3. Back as the forwarder: the dispute shows on the ledger, "From the customer portal". Click **Reject** (or **Accept**)
   with a note → "The customer was told on …".
4. Back on the portal request: the decision and the receipts-based reply are there.

**Voice:** "Customers dispute specific days, with the receipts, and they never see the line's costs."

---

## 3:40 to 4:30 · Exposure and early warnings

**Clicks**
1. **Exposure** tab. Read the four numbers: the float (paid to lines, not yet recovered), its financing cost this
   quarter, disputed amounts, and containers at risk in the next 72 hours.
2. Click **At risk in the next 72 hours** → the list of containers about to start charging, with the line's cost per
   day.
3. **Setup** → **Preview today's warnings** → show one warning text. Open that issue: the comment tells the team which
   container to move before it starts costing money.

**Voice:** "The cheapest D&D day is the one that never happens."

---

## 4:30 to 4:55 · Teamwork Graph and the Atlassian workflow

**Clicks**
1. On TDM-1, the **Teamwork Graph** card in the ledger: "Searchable in Rovo" (or "Published"), the shipment record and
   3 of 3 containers.
2. Rovo search: type **MRDN-NSA-24117** → the Tidemark D&D record appears, linked to TDM-1. **Check this before
   recording:** on 10 Dec the record was still reported as NOT_INDEXED. If search does not find it, skip this shot and
   show the issue's Teamwork Graph card (record and 3 of 3 containers read back from the graph) instead.
3. **Setup** → Teamwork Graph card: connected, 130 records published. Say: "Only metadata goes to the graph; rates and
   amounts stay in Tidemark."

**Close (on screen and spoken):** "Tidemark. Every day has a receipt."

---

## Shot list

| # | Time | Screen | Must be visible |
|---|---|---|---|
| 1 | 0:00 | Expert on camera | the problem in his words |
| 2 | 0:25 | Title card | the ₹1,75,500 hook |
| 3 | 0:30 | Gap Simulator | terms side by side, loss map |
| 4 | 0:50 | Free days edit | map changing live; inline validation |
| 5 | 1:05 | Scenario ledger + Why? | waterfall |
| 6 | 1:25 | Fix the quote | Apply, map cools |
| 7 | 1:45 | Evidence Ledger | three totals, calendar strip |
| 8 | 2:05 | Receipt drawer | rule, tier, rate |
| 9 | 2:20 | Billing snapshot | frozen v1, correction, diff |
| 10 | 2:45 | Portal statement | customer-only numbers |
| 11 | 3:00 | Portal dispute | two days selected, request raised |
| 12 | 3:20 | Ops decision | reply posted to the request |
| 13 | 3:40 | Exposure | float, financing cost, at risk |
| 14 | 4:05 | Early warnings | preview and the issue comment |
| 15 | 4:30 | Teamwork Graph | card, Rovo search result, Setup |
| 16 | 4:50 | Close | tagline |

## While recording

Time the first run once, without cutting: install link → **Load demo data** → **Open the ledger**. Note the time in
`docs/PROGRESS.md` (L7 left this for a person to measure).
