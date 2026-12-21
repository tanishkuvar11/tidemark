# Pre-submission checklist

**Deadline: Tuesday 22 Dec 2026, 12:00 pm Pacific = Wednesday 23 Dec 2026, 1:30 am IST.**
Aim to submit by **Monday 21 Dec, 10:00 pm IST**. Devpost does not allow changes after the deadline.

## The app
- [ ] Production is deployed with the final code: `cd app && forge deploy -e production`, then the production self-test
      passes: `node scripts/selftest.mjs --prod` shows 20 passed, 0 failed.
- [ ] The **installation link** (`docs/INSTALL_LINK.md`) works **when logged out of the dev account**: open it in a private
      window, sign in with a different Atlassian account that is an organization admin of a test site, and install.
      Re-check this after the final production deploy. Do not click "Generate new link": it disables the current one.
- [ ] On that site: a space's **Tidemark** tab → **Load demo data** → **Open the ledger** shows BL MRDN-LAX-24117.
- [ ] Distribution status is still **Sharing with anyone** (developer console → Tidemark → Distribution).
- [ ] The **privacy page** (https://claude.ai/artifact/QmxCipsMpeY9ymJDMoHDVm) is shared so anyone with the link can open it;
      the install page uses it for the privacy policy and support contact. Check it in a private window.

## The video
- [ ] Under 5 minutes (judges need not watch past 5:00).
- [ ] Uploaded to **YouTube**, visibility **Public** (not Unlisted), and the link opens in a private window.
- [ ] Shows the app working end to end on Jira (the script in `docs/VIDEO_SCRIPT.md`), including the Teamwork Graph part.
- [ ] No copyrighted music, no third-party trademarks or logos; all company names are the fictional demo ones.
- [ ] No real customer data, emails or account details on screen.

## The Devpost form (text in `docs/SUBMISSION.md`)
- [ ] Category: **Apps for Specialized Industries**.
- [ ] Bonus prize: **Best apps with Teamwork Graph integration** selected, with the **bonus write-up** pasted.
- [ ] **App ID** pasted: `eb3ab8df-4547-4320-a7a8-e87cbe1ea09c`.
- [ ] Project start date (29 Nov 2026), Forge feedback, AI tools, survey questions and eligibility checkboxes filled in.
- [ ] Installation link pasted (the full URL from `docs/INSTALL_LINK.md`).
- [ ] Testing instructions pasted in full, including: organization admin needed; JSM optional for the portal; Rovo
      and the one-time Connect step for the graph.
- [ ] "How it meets the technology requirement" filled in.
- [ ] Text description, Built with, video link, and a thumbnail image (for example
      `docs/screens/debug/project-ledger-light-1440.png`).
- [ ] Every team member has joined the submission on Devpost (if any).
- [ ] Submitted (not left as a draft), and the confirmation email received.

## The repository (if linked)
- [ ] No secrets: `.env.local` and `.env.selftest.local` are not committed (`git ls-files | grep -i env` shows nothing).
- [ ] README renders (Mermaid diagram, install link, numbers match the latest run).

## After submitting
- [ ] Keep **tidemark-dev** and the production deployment running through judging: **5 Jan to 3 Feb 2027**.
- [ ] Do not deploy breaking changes to production during judging.
