# Harbor & Pine: Request & Approval Center

A one-stop request system for vendors and hires. The aim is to make following policy faster and easier than going around it.

- The requester answers a short set of plain questions once, so reviewers get everything they need without chasing anyone.
- The app checks the request against company policy and routes it to named people in the right order.
- It gives every step a countdown and escalates anything that stalls.
- It tracks the request until the purchase or hire has actually happened.
- Leadership gets a dashboard and a weekly summary: what was approved, what is stuck, and what went around the process.

Names, numbers and companies are fictional. Dana Reyes (CEO), Priya (growth lead) and the request log come from the assessment material. Everyone else is a placeholder.

## How to run

No installs, accounts or network connection needed.

- **Live app:** https://christinamderhay.github.io/HarborPine/
- **Code:** https://github.com/christinamderhay/HarborPine
- **Locally:** download the repository (**Code → Download ZIP**), unzip it, and double-click `index.html`. It works in any modern browser.

The app opens with work already in progress, so every reviewer has something waiting. **Reset demo data** (top right) puts everything back to that starting point. Data is stored in your browser (`localStorage`).

| File | What it holds |
|---|---|
| `index.html` | Page shell |
| `styles.css` | Styling |
| `app.js` | Engine (intake checks, rules, routing, phases, deadlines, escalation) and screens |
| `data.js` | People, intake questions, policy rules, turnaround targets, request log, in-progress requests, demo prefills |

## Finding your way around

- **The amber "Demo controls" bar** holds everything that exists only for the demo, standing in for sign-in and the passage of time. The rest of the screen is the product as a signed-in person would see it. The bar has:
  - **View as:** act as any named person: the VP of Business Operations (you), the CEO, the Operations, Legal, Finance and People reviewers, the four department heads, and four team members. Each option shows how many items that person has to do. The amber **View as … (demo)** buttons around the app jump straight to whoever has the next step.
  - **The clock:** the simulated date and time, starting Mon, Jan 4, 2027 at 9:00 AM Eastern. **+1 hour** and **+1 day** move it forward. Business hours are 9 to 5, Monday to Friday.
  - **Reset demo data.**
- **My work:** everything waiting on the current person, urgent first, then by due time:
  - decisions to make
  - questions from reviewers to answer
  - blocked requests (VP)
  - cleared requests to mark done
  - items escalated to them

  Each task card shows the request brief, its documents, the policy it enforces, a live **countdown**, the comment thread and the action buttons.
- **Inbox:** that person's notifications, with an unread count and the action items marked **To do**.
- **New request:** short, plain questions with quality checks. A side panel shows "What your reviewers need" ticking off as you answer, and exactly where the request will go.
- **All requests:** every request with its stage and who it is **waiting on**. **Act** appears when the next step is yours; otherwise **Switch to [name]** jumps to that person's view.
- **Request detail:** the four-stage tracker, the full request brief, each step as a task with its thread, exceptions, the audit timeline and every notification sent.
- **Leadership dashboard** and **Weekly summary:** the summary is a formatted report with **Copy text** and **Download .txt**.
- **Notification log:** every message the app would have sent, to everyone. Nothing is actually sent.

## What the requester provides

The questions are in `data.js` under `intake`. Required answers can't be "N/A", "TBD", "none", "?" or a one-word non-answer. Longer answers need a minimum number of words, and links must be real `https://` links. **Submit** stays disabled until everything required is there.

**Vendor or tool:**
- tool name and website
- what you'll use it for
- who will use it
- plan or tier
- price per month or per year
- pricing page (optional)
- contract or terms, as a link or file
- whether it will hold customer or employee information
- needed-by date

**Hire:**
- role title
- permanent or contractor
- location
- whether the role brings in revenue
- what the person will do
- an **estimated salary range** (optional; People confirms the real one)
- needed-by date
- job description (optional)

The requester is not asked whether we already pay for something similar. **Operations** checks that, and the app does the matching for them.

## How a request moves

1. **Business authorization:** is the spend or hire justified? The requester's department head decides. If the requester is a department head or the CEO, the **VP of Business Operations** decides instead, because nobody approves their own request.
2. **Required reviews:** have the policies been satisfied? These run in phases. Reviews in the same phase run **at the same time**, and the next phase starts when the earlier one clears.
3. **Execution authorization:** set **automatically**, and only when stage 1 is recorded and every required review has cleared. Business or executive approval alone is never permission to execute, and the app says so on the request.
4. **Completion:** the request owner marks it done once the purchase or hire has actually happened.

| Type | Phase 1 | Phase 2 (at the same time) | Phase 3 |
|---|---|---|---|
| Vendor | **Operations** (Jamie Cole): over $500/mo, or a potential duplicate | **Legal** (Jordan Lee): contract or terms, always · **Finance** (Elena Brooks): second approval if over $2,000 | |
| Hire | **People** (Maya Chen): confirm or set the salary range | **Finance**: second approval if over $2,000 · **Legal**: employment contract template if outside the US | **People**: hiring checklist (role posted, structured interview, reference check) |

The **Dec 8 hiring freeze** blocks roles that don't bring in revenue until the VP records a documented exception or declines the request.

Some guardrails are built in:
- Legal can't approve without a contract or terms document.
- People can't clear the checklist until all three steps are confirmed.
- Finance's over-$2,000 check runs on People's confirmed salary range, not the requester's guess.

**Back-and-forth stays in the request:**
- A reviewer can **Request info** with a specific question. The request lands in the requester's My work and Inbox.
- The requester answers in the same place and can attach a file or link. The request goes back to the reviewer with a notification.
- Every exchange is kept in that step's thread.

**Turnaround and escalation:**
- Each step has **24 working hours** (3 business days), or **8** (1 business day) when urgent, with a live countdown.
- Past the target, the step is marked **Stuck** and escalated to the department lead. Past twice the target, it is escalated to the VP.
- The clock keeps running while a reviewer waits on the requester, so the requester is reminded too.
- **What the VP can do with a stuck or escalated item:**
  - **Reassign** the step to someone else, with a reason. The requester and the business approver can't take a review, so "two approvals" always means two different people. The new owner gets a fresh countdown, and the timeline keeps the original lateness.
  - Record a **documented exception**.
  - **Reject the request**, with a reason.
  - For blocked requests, **escalate to the CEO** or **decline**.

## Demo walkthrough

On open, every reviewer has work, #11 Sales dialer is already **Stuck** with Finance and escalated to the VP, and Chloe Martin owes Operations an answer on #15. The four scenarios from the request log run live from **New request → Demo prefill → Submit**. Use the **Switch to…** buttons to follow each request from person to person.

### 1. Influencer platform (#1): business approval is not permission to execute
1. Prefill **1. Influencer platform** (Nina Alvarez, Head of Marketing, at Dana's request) and submit. It goes to the **VP**, because the requester is a department head.
2. Approve as the VP. Stage 1 is done, but the request shows that this is **not permission to execute**.
3. Switch to **Jamie (Operations)**. The card flags it as **similar to what we already pay for** (#1, signed via Slack). Approve with "not a duplicate: retroactive review before renewal."
4. **Legal and Finance** now review at the same time. Approve both. **Cleared to purchase** is set automatically, and only then.

### 2. Analytics tool (#2): potential duplicate, no second purchase
1. Prefill **2. Analytics tool** (Marcus Bell, Head of Sales) and submit. Approve as the VP.
2. As **Jamie**, the card shows the existing Analytics tool ($6,800/mo, from #3). Click **Redirect to existing tool**.
3. The request closes, Marcus is told he'll get access, and Jamie gets a to-do to grant it. The dashboard records the $6,800/mo avoided.

### 3. Growth lead, Priya (#4): a hire done properly
1. Prefill **3. Growth lead (Priya)**: permanent, Toronto, revenue generating, with an estimate of $130k–140k a year. It is not blocked by the freeze.
2. Approve as the VP. **Maya (People)** confirms the salary range. Then **Finance** and **Legal** (the Canada contract template, out of date in the log) review at the same time.
3. Maya's **hiring checklist** can't be approved until the posted role, the structured interview and the reference check are each confirmed.

### 4. Support contractors (#5): the urgent path, vs. 19 days
1. Prefill **4. Support contractors**: urgent, contractor, not revenue generating. Submit. It is **blocked by the hiring freeze** and goes to the top of the VP's work.
2. As the VP, open it. Optionally **Escalate to CEO**; the request stays with you. Then **record a documented exception** (first response 8h vs a 4h target, churn up from 4 to 11 a week) and approve.
3. Maya confirms the range, and Finance gets an **8 working hour** countdown. Leave Finance open and click **+1 hour** until it turns **Stuck** and Elena, as Finance lead, gets an escalation. Keep going past twice the target and it **escalates to the VP**.
4. Approve as Finance, then complete Maya's checklist. It clears in a couple of working days, against **19 days** in the log, including a policy exception.

Afterwards, open the **Leadership dashboard** and **Weekly summary**, or switch to **Dana Reyes (CEO)**, who sees the dashboard, the summary and her inbox of escalations.

## Exceptions vs bypasses

- **Documented exception:** recorded in the app with the policy it covers, the reason, who authorized it (the VP, or the CEO via the VP's escalation) and the date. The request continues with the exception noted, and every other step still applies.
- **Bypass:** anything executed or committed without clearing required reviews and without a documented exception. The six noncompliant log entries (#1, #2, #4, #6, #7, #10) are loaded as bypass records, each with its approver and the steps it skipped.

Reporting always keeps the two separate and groups bypasses by approver: CEO 3, Head of Sales 2, Head of Marketing 1.

## When a senior leader needs something fast

They tick **Urgent** and must say why. It goes through the same stages and the same reviews, with nothing skipped. What changes:
- it goes to the top of every queue
- every step gets an 8 working hour target
- it is escalated after 8 hours late (to the department lead) and after 16 (to the VP)
- it is listed in the leadership summary

If a policy itself is in the way, as the hiring freeze is in scenario 4, the VP records a documented exception, or escalates to the CEO first. It's a recorded decision, not a workaround. The CEO doesn't approve inside the app; the VP is the CEO's gatekeeper.

## Where AI makes the call and where a person does

**This app uses no AI.** Intake checks, policy rules, routing, phases, deadlines, escalation and duplicate matching are deterministic rules in `data.js`. The same input always gets the same answer, and every decision can be audited.

**People make every approval and every exception decision**, each with a comment in the thread.

**Where AI could help later** (assisting, never deciding):
- turning "we need Canva for the design team, about $600 a month" into a pre-filled form for the requester to confirm
- reading an attached contract and highlighting the term length, auto-renewal and data clauses for Legal
- spotting similar tools beyond a name match ("Looker" vs "analytics tool") for Operations
- drafting the weekly summary narrative for the VP to edit

## Running this in ClickUp

The company uses ClickUp. The same design maps onto it directly:

| This app | In ClickUp |
|---|---|
| Request types (vendor, hire) | A **List** per request type, in a "Requests" Space |
| Intake questions and quality checks | A **ClickUp Form** with required **Custom Fields** (dropdowns, URL, money, date, attachments) |
| Business authorization and reviews | **Subtasks** assigned to named owners, created by **Automations** from Custom Field values (for example, price > $500 adds an Operations review) |
| Phases | Automations that create phase 2 subtasks when phase 1 subtasks close, or task **dependencies** |
| Statuses | Custom statuses: Submitted → Business authorization → In review → Needs info → Cleared → Done / Rejected / Blocked |
| Countdowns and Stuck | **Due dates** set by automation (+3 business days, or +1 if Urgent) and an overdue automation that notifies the lead, then the VP |
| Request info thread | Task **comments** with @mentions and **assigned comments** |
| Hiring checklist | A task **Checklist** |
| Inbox | ClickUp notifications and Inbox, or Slack through the ClickUp integration |
| Dashboard and weekly summary | A ClickUp **Dashboard** (tasks by status, overdue by assignee, sum of the money field) |

The gaps to plan for in ClickUp:
- Automations can't do the duplicate check or the "not permission to execute" gating on their own. You need a small script via the ClickUp API, or a manual Operations step.
- Bypasses still have to be logged by someone.

## Working assumptions

- Policies apply to leadership as well as employees.
- "Over $2,000" and "over $500 a month" are applied to the monthly cost, where annual cost ÷ 12 = monthly, or to the total of a one-off request. For hires, the top of People's confirmed salary range is used.
- Every vendor has a contract or terms that Legal reviews.
- The analytics tool in #2 and #3 is one purchase recorded twice. The dashboard shows the exposure if it was bought twice: $6,800/mo, $81,600/yr.
- **Turnaround targets** (3 business days, 1 for urgent) are proposed, not from the material. Business hours are 9 to 5 Eastern, Monday to Friday, with no holidays modelled.
- **Review order** is our design: Operations confirms the need first, then Legal and Finance review at the same time. Reviews start after business authorization, so nobody reviews spend that hasn't been justified.
- **People (HR):** the material doesn't name an HR team. We assume a People lead owns the salary range and confirms the three hiring steps. The material describes the hiring policy, not the hiring process, so the app enforces only the three required steps, not how they're done.
- **The duplicate decision belongs to Operations, not the requester.** This changes the original spec, which had the requester choose between "view, request access, justify". A requester can't be expected to know what the company already pays for.
- **People:** every person except Dana and Priya is a fictional placeholder (in `data.js`). Each review department has one named owner, who is also its escalation lead.
- **Clock:** when a reviewer asks for information, the turnaround clock keeps running.
- **Rejection:** any rejection closes the request.
- **The VP as requester:** the VP is not a requester in the demo. With the CEO outside the approval chain, nobody would be left to authorize a VP request. The VP owns completion for requests from department heads and the CEO.
- **Reporting-only records:** #7 (public content) and #10 (policy change) are outside the two built types and are loaded for reporting only.
- **Files:** attachments are stored in the browser and limited to 1 MB each. Links have no limit.

## Extending to contracts and public content

No engine changes are needed. In `data.js`:
1. Set `requestTypes.contract.enabled` and/or `requestTypes.public_content.enabled` to `true`.
2. Add their intake questions under `intake`, for example the counterparty, the contract file and the signing deadline, or the draft and the go-live date.
3. Add rules under `rules`. Examples are included as comments: Legal for contracts, Brand for public content, each with `requiresDocs` so the reviewer gets the document.
4. Theo Grant (Brand) already exists in `people`. Remove `hidden: true` to add him to the switcher.

## Limitations

- `localStorage` means one browser and one user. Production needs a shared database (or ClickUp), real sign-in and permissions in place of "Viewing as".
- Notifications are a log, not delivered messages.
- The duplicate check is a simple case-insensitive name match.
- Not built yet: the task lists that start after approval (for example, a hire's offer letter, payroll and equipment tasks), and a board view.
