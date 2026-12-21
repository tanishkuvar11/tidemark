# Codegeist 2026: what the official rules ask of Tidemark

Source: https://codegeist2026.devpost.com/rules (read 8 Dec 2026). Paraphrased; the rules page is authoritative.

- **Deadline:** submissions close Tue 22 Dec 2026, 12:00 pm Pacific (Wed 23 Dec, 1:30 am IST).
- **Judging:** 5 Jan to 3 Feb 2027 (Pacific). Winners around 15 Feb 2027.
- **Category:** Apps for Specialized Industries.
- **Project:** a Forge app integrating at least one Atlassian product or capability (Tidemark: Jira, Jira Service Management, Teamwork Graph).
- **Functionality:** must install in a judge's own test environment via an installation link and work as shown in the video.
- **Submission:** video under 5 minutes, public on YouTube, no third-party trademarks or copyrighted music; the installation
  link; detailed instructions for every configuration step; a text description; how it meets the main technology requirement;
  the category and bonus selected, with the bonus write-up.
- **Judging criteria (equal weight):** technological implementation, design, potential impact, innovation, presentation.
- **Bonus we enter: Best apps with Teamwork Graph integration** (USD 1,500, 6 winners). Eligible if the app connects data
  into the graph and/or consumes data from the Teamwork Graph API. Tidemark does both: the `graph:connector` publishes
  shipment and container records, and the issue panel and self-test read them back. One bonus prize per submission.
- **What this means for judges:** the connector needs Rovo on their site and a one-time admin Connect step. The testing
  instructions must say so, and the video must show the graph working (recorded on tidemark-dev, which has Rovo).

## Compliance check (22 Dec 2026)

Checked against the overview, the official rules and the organisers' updates.

| Requirement | Status |
|---|---|
| Forge app using at least one Atlassian product or capability | Met: Jira, Jira Service Management, Teamwork Graph |
| Fits a category | Met: Apps for Specialized Industries |
| New project within the submission period (from 27 Oct 2026) | Met: first commit 29 Nov 2026 |
| Installs in a judge's environment from an installation link | Met: verified on a fresh site; sharing is on |
| Works as shown in the video | Met: production runs the same version as the one filmed (US dollars, international ports) |
| Teamwork Graph bonus: connects data into the graph and/or consumes it from the API | Met: `graph:connector` publishes 130 records; the ledger and self-test read them back; shown in the video |
| One bonus prize per submission | Teamwork Graph selected |
| Video under 5 minutes, showing the app working in Jira | Met: 3:54, real captures from Jira and the JSM portal |
| Video public on YouTube | **To do (owner)** |
| No third-party trademarks or copyrighted music | Met: demo companies are fictional; music and graphics are original; only Atlassian product UI appears |
| English | Met |
| Text description, technology explanation, category explanation, bonus write-up | Written in `docs/SUBMISSION.md` |
| Testing instructions for every configuration step | Written in `docs/SUBMISSION.md` |
| App ID, start date, AI tools and Forge feedback answers | Drafted in `docs/SUBMISSION.md` |
| Survey questions, eligibility checkboxes, joining the hackathon | **To do (owner)** |
| Privacy policy link on the install page opens for judges | **To do (owner): the page is still private** |
| Submitted before 22 Dec 12:00 PT (23 Dec 1:30 am IST) | **To do (owner)** |
