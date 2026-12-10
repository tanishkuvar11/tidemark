# HUMAN_TODO — actions waiting on you

Status key: ⏳ waiting · ✅ done · 💤 not needed yet

## Layer 0 setup (all done)

### 1. ✅ Log in to the Forge CLI
The Forge CLI (`@forge/cli`) has been installed globally on this machine. You still need to log in:
1. Go to https://id.atlassian.com/manage/api-tokens → **Create API token** → name it `forge-tidemark` → copy it.
2. In a terminal, run:
   ```powershell
   forge login
   ```
   Enter your Atlassian account email and paste the token.
3. Confirm with:
   ```powershell
   forge whoami
   ```

### 2. ✅ Create a developer site with Jira + Jira Service Management
1. Go to https://go.atlassian.com/cloud-dev and sign in with the same Atlassian account.
2. Create a site (suggested name `tidemark-dev` → `tidemark-dev.atlassian.net`).
3. Add **Jira** and **Jira Service Management** to the site (both have free developer licences).
4. Tell me the site URL.

### 3. ✅ REST credentials for automated checks
Create the file `.env.local` at the repo root (it is git-ignored) with:
```
ATLASSIAN_SITE=tidemark-dev.atlassian.net
ATLASSIAN_EMAIL=<your atlassian email>
ATLASSIAN_API_TOKEN=<an API token; can be the same one as step 1>
```
These are used only to verify state (issues created, properties set). They are never committed.

### 4. ✅ Register + deploy + install (after 1–3)
Once logged in, tell me and I'll run `forge register`, `forge deploy` and `forge install` myself. If `forge register` prompts interactively and I can't answer it, run it yourself:
```powershell
cd E:\Hackathons\Tidemark\app; forge register
```

### 5. Optional: upgrade Node.js to ≥ 24.22.1
Forge CLI 16 requires Node `^24.22.1`; this machine has 24.18.0, so CLI 14.2.0 is installed and works. If you upgrade Node (https://nodejs.org, LTS installer), tell me and I'll move to CLI 16.

## Layer 5 (customer portal)

### 6. Approve the new permissions (install upgrade)
L5 adds three Jira Service Management scopes: `read:servicedesk-request` (read service spaces and requests), `write:servicedesk-request` (raise dispute requests and post replies) and `manage:servicedesk-customer` (create one organization per customer and add people to it). Changing scopes is a major version, so the install must be upgraded once, with your OK.

### 7. Create a service space for the customer portal
In Jira: **Spaces → Create space → Service management** (any template, e.g. "General service management"). Name it e.g. *Tidemark Customer Service*. Then in Tidemark → **Setup → Customer portal → Connect portal**. Tidemark creates an organization per demo customer and adds you to *Brightmart Retail*'s, so the portal shows you Brightmart's statement.

### 8. Optional: a real portal customer
To see the portal exactly as a customer does, invite a second email address as a customer of the service space (People → Invite customers) and add it to *Brightmart Retail*'s organization. Never use a real customer's address.

## Layer 6 (Teamwork Graph)

### 9. Approve the Teamwork Graph permissions (install upgrade)
L6 adds `write:object:jira`, `read:object:jira` and `delete:object:jira` (publish, read back and remove Tidemark's records in Teamwork Graph). Another major version, so one more install upgrade with your OK.

### 10. Connect the connector (an admin, once)
Atlassian Administration → **Apps** → your site → **Connected apps** → **Tidemark** → **Connections** tab → under Teamwork Graph connectors, **Tidemark D&D records** → **Connect** (give it a name, e.g. "Tidemark D&D records"). Tidemark publishes the 130 records straight away; Setup → Teamwork Graph shows the result.

## Layer 7 (production and the judge install)

Production is deployed (v2.0.0, 3 Dec 2026) with its own encrypted self-test token. Nothing is installed from it yet.

### ✅ 11. A second, fresh site to test the judge install (done 3 Dec: tidemark-judge.atlassian.net)
Create a free Jira Cloud site (for example `tidemark-judge.atlassian.net`) with Jira Service Management added, logged in as
you. If that is not possible, I can uninstall the development app from `tidemark-dev` and install production there instead
(Forge keeps the development data for a retention period, so this is reversible).

### ✅ 12. Enable sharing and copy the installation link (done 3 Dec: docs/INSTALL_LINK.md)
developer.atlassian.com/console → **Tidemark** → **Distribution** → under *Distribution controls* choose **Edit** → select
**Sharing** (anyone with the link; "Sharing within organization" would block judges) → fill in the app details → **Save
changes** → select **Jira** → copy the **installation link**. The link installs the production version. Only a site admin can
use it. "Generate new link" disables the old one and cannot be undone. Paste the link to me; it goes in the README and
SUBMISSION.

### 13. Install from the link on the fresh site (✅ done), then connect the graph connector (needs Rovo, see 14)
Open the link while logged in as the fresh site's admin and approve the permissions. Then repeat step 10 on that site
(Connected apps → Tidemark → Connections → Connect). I will run the first-run flow, time it, and check that the hero
story takes 5 clicks or fewer.

### 14. Your call: turn on Rovo on tidemark-judge, and share the privacy page
- The Teamwork Graph connector is "Not available: Rovo is disabled on this site". Turning Rovo on is a site setting
  (Atlassian Administration → AI and Rovo). Optional: Tidemark works without it.
- The privacy page (https://claude.ai/artifact/QmxCipsMpeY9ymJDMoHDVm) is the privacy policy and support link on the
  install page, but it is private until you share it from its page on claude.ai. Judges will see an access error until then.
- The JSM (Service Collection) trial on tidemark-judge is 14 days (ends about 17 Dec). Check the site's plan before judging.

## Layer 8 (submission)

### 15. Record the video
Follow `docs/VIDEO_SCRIPT.md`. The first 30 seconds are the domain expert in his own words (talking points in the
script). Before recording, check that Rovo search on tidemark-dev finds **MRDN-NSA-24117**; on 10 Dec the record was
still reported NOT_INDEXED, and the script has a fallback shot. Time one uncut first run (install link to ledger) and
note it in PROGRESS.

### 16. Submit on Devpost
Work through `docs/PRESUBMIT.md`. The form text is in `docs/SUBMISSION.md`. Deadline 23 Dec, 1:30 am IST.

## Later (no action yet)

- 💤 **Teamwork Graph access (L6).** The `graph:connector` module page (Apr 2026) shows no EAP label. I'll test first and only ask you to apply if a call fails.
- 💤 **Rovo-enabled site (L6 stretch).** Only if we build the Rovo agent.
- 💤 **Enable sharing (L7).** developer.atlassian.com/console → Tidemark → Distribution → Distribution controls → Edit → "Sharing", then copy the installation link.
- 💤 **Domain documents from the expert.** Line tariff, a customer's D&D terms, matching invoices, container event dates, one real loss story → put in `fixtures/real/` (git-ignored).
- 💤 **Demo video (L8).** I'll write the script and shot list.
- ✅ **Visual check (L0 gate):** confirmed on KAN-1 and the project tab.
