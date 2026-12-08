/*
 * Harbor & Pine Request & Approval Center: policy config and sample data.
 *
 * Everything the engine needs to decide "what must the requester provide,
 * which policies apply, who reviews, in what order, how fast" lives here.
 * app.js never names a policy, person, department or threshold directly.
 *
 * To extend to contracts or public content:
 *   1. set requestTypes.contract.enabled (or public_content) to true
 *   2. add intake questions for it under `intake`
 *   3. add rules for it under `rules` (Legal for contracts, Brand for public content)
 * No changes to app.js are needed.
 *
 * Rule conditions use a small, deterministic grammar:
 *   "always"
 *   { field, op, value }      op: > >= < <= == != in
 *   { all: [ ... ] }          every condition true
 *   { any: [ ... ] }          at least one condition true
 * A condition on a value nobody has provided yet (for example a salary range
 * People has not set) is "not known yet": the review is planned, then checked
 * again when its phase starts.
 *
 * Fields available to conditions: every intake answer, plus
 *   thresholdCost       monthly cost (annual / 12), or the total for a one-off cost.
 *                       For hires: the top of People's confirmed range, else the requester's estimate.
 *   monthlyEquivalent   monthly cost (0 for one-off totals)
 *   potentialDuplicate  true when the name matches something we already pay for
 *   today               simulated date (YYYY-MM-DD)
 */
window.HP_CONFIG = {
  company: 'Harbor & Pine',
  appName: 'Request & Approval Center',
  storageKey: 'harborpine-request-center-v2',

  // Simulated clock. Business hours are 9:00 to 17:00 Eastern, Monday to Friday.
  start: '2027-01-04T09:00',
  businessHours: { open: 9, close: 17, timezoneLabel: 'ET' },

  // Proposed turnaround targets per step, in working hours (not from the source material).
  // 24 working hours = 3 business days. 8 working hours = 1 business day.
  targets: { standardHours: 24, urgentHours: 8 },

  // ---------------------------------------------------------------- people
  // Fictional placeholders. Only Dana Reyes and Priya come from the material.
  // kind: ceo | vp | head | employee | reviewer
  people: [
    { id: 'vp', name: 'VP Business Operations', title: 'you', kind: 'vp', department: 'Business Operations' },
    { id: 'dana', name: 'Dana Reyes', title: 'CEO', kind: 'ceo', department: 'Executive' },
    { id: 'marcus', name: 'Marcus Bell', title: 'Head of Sales', kind: 'head', department: 'Sales' },
    { id: 'nina', name: 'Nina Alvarez', title: 'Head of Marketing', kind: 'head', department: 'Marketing' },
    { id: 'grace', name: 'Grace Okafor', title: 'Head of Support', kind: 'head', department: 'Support' },
    { id: 'ravi', name: 'Ravi Shah', title: 'Head of Engineering', kind: 'head', department: 'Engineering' },
    { id: 'tessa', name: 'Tessa Morgan', title: 'Sales manager', kind: 'employee', department: 'Sales' },
    { id: 'leo', name: 'Leo Park', title: 'Marketing coordinator', kind: 'employee', department: 'Marketing' },
    { id: 'sam', name: 'Sam Rivera', title: 'Support team lead', kind: 'employee', department: 'Support' },
    { id: 'chloe', name: 'Chloe Martin', title: 'Engineering manager', kind: 'employee', department: 'Engineering' },
    { id: 'jamie', name: 'Jamie Cole', title: 'Operations lead', kind: 'reviewer', department: 'Operations' },
    { id: 'jordan', name: 'Jordan Lee', title: 'Legal counsel', kind: 'reviewer', department: 'Legal' },
    { id: 'elena', name: 'Elena Brooks', title: 'Finance lead', kind: 'reviewer', department: 'Finance' },
    { id: 'maya', name: 'Maya Chen', title: 'People lead (HR)', kind: 'reviewer', department: 'People' },
    { id: 'theo', name: 'Theo Grant', title: 'Brand lead', kind: 'reviewer', department: 'Brand', hidden: true }
  ],

  // Review departments. Each review has exactly one responsible department,
  // and each department has one named owner who is also its escalation lead.
  reviewDepartments: {
    Operations: { owner: 'jamie' },
    Legal: { owner: 'jordan' },
    Finance: { owner: 'elena' },
    People: { owner: 'maya' },
    Brand: { owner: 'theo' }
  },

  // Departments a request can be charged to. Each has a head in `people`.
  businessDepartments: ['Sales', 'Marketing', 'Support', 'Engineering'],

  // ---------------------------------------------------------------- request types
  // Stage labels: [business authorization, required reviews, execution authorization, completion].
  requestTypes: {
    vendor: {
      label: 'Vendor or tool',
      enabled: true,
      duplicateCheck: true,
      stages: ['Business authorization', 'Required reviews', 'Cleared to purchase', 'Purchased']
    },
    hire: {
      label: 'Hire',
      enabled: true,
      subtypes: {
        permanent: { label: 'Permanent', stages: ['Authorization to recruit', 'Budget and candidate evaluation', 'Final approval: cleared to hire', 'Hired'] },
        // Same mandatory steps as permanent hires; only the labels differ.
        contractor: { label: 'Contractor', stages: ['Authorization to engage', 'Budget and candidate evaluation', 'Final approval: cleared to engage', 'Engaged'] }
      }
    },
    // Ready to switch on: add intake questions and rules, then set enabled: true.
    contract: { label: 'Contract', enabled: false, stages: ['Business authorization', 'Required reviews', 'Cleared to sign', 'Signed'] },
    public_content: { label: 'Public content', enabled: false, stages: ['Business authorization', 'Required reviews', 'Cleared to publish', 'Published'] }
  },

  // ---------------------------------------------------------------- intake questions
  // What the requester must provide, so reviewers never have to chase.
  // type: text | textarea | url | select | yesno | price | range | date | doc
  // neededBy: shown in the "What your reviewers need" checklist.
  // Quality checks: required answers cannot be "N/A", "TBD", "none", "?" and the like.
  intake: {
    vendor: [
      { key: 'name', label: 'Tool or vendor name', type: 'text', required: true, placeholder: 'e.g. Social scheduling tool', neededBy: 'Operations' },
      { key: 'website', label: 'Website', type: 'url', required: true, placeholder: 'https://', neededBy: 'Operations' },
      { key: 'purpose', label: 'What will you use it for?', help: 'The problem it solves, in a sentence or two.', type: 'textarea', required: true, minWords: 6, neededBy: 'Operations' },
      { key: 'users', label: 'Who will use it?', help: 'Team and roughly how many people.', type: 'text', required: true, minWords: 2, placeholder: 'e.g. Marketing, 4 people', neededBy: 'Operations' },
      { key: 'plan', label: 'Plan or tier', type: 'text', required: true, placeholder: 'e.g. Pro', neededBy: 'Finance' },
      { key: 'price', label: 'Price', type: 'price', required: true, neededBy: 'Finance' },
      { key: 'pricingLink', label: 'Pricing page link', help: 'Optional. Helps Finance compare tiers.', type: 'url', required: false, placeholder: 'https://' },
      { key: 'contract', label: 'Contract or terms', help: 'A link or a file. The terms page on the vendor website counts.', type: 'doc', required: true, neededBy: 'Legal' },
      { key: 'dataSensitivity', label: 'Will it hold customer or employee information?', type: 'select', options: ['Yes', 'No', 'Not sure'], required: true, neededBy: 'Legal' },
      { key: 'neededBy', label: 'Needed by', type: 'date', required: true, neededBy: 'Business approver' }
    ],
    hire: [
      { key: 'name', label: 'Role title', type: 'text', required: true, placeholder: 'e.g. Account executive', neededBy: 'Business approver' },
      { key: 'subtype', label: 'Permanent or contractor', type: 'select', options: [['permanent', 'Permanent'], ['contractor', 'Contractor']], required: true, neededBy: 'People' },
      { key: 'location', label: 'Location', type: 'select', options: ['United States', 'Canada'], required: true, neededBy: 'Legal' },
      { key: 'revenueGenerating', label: 'Does this role bring in revenue?', help: 'Required by the Dec 8 hiring freeze.', type: 'yesno', required: true, neededBy: 'Business approver' },
      { key: 'duties', label: 'What will this person do?', help: 'A sentence or two on the work and why the team needs help.', type: 'textarea', required: true, minWords: 6, neededBy: 'Business approver' },
      { key: 'estimate', label: 'Estimated salary range', help: 'Optional. Your best guess at what this role should cost. People will confirm the final range.', type: 'range', required: false, neededBy: 'People' },
      { key: 'neededBy', label: 'Needed by (target start date)', type: 'date', required: true, neededBy: 'People' },
      { key: 'jobDescription', label: 'Job description', help: 'Optional. A link or a file if you have one. People handles the posting.', type: 'doc', required: false }
    ]
  },

  // ---------------------------------------------------------------- policy rules
  // Required reviews (stage 2). Each names request type, condition, review and
  // responsible department. Reviews in the same phase run at the same time;
  // a later phase starts when the earlier one has cleared.
  rules: [
    {
      id: 'vendor-ops', requestType: 'vendor', phase: 1,
      policy: 'Vendors: no new software over $500/mo without an ops review',
      when: { any: [{ field: 'thresholdCost', op: '>', value: 500 }, { field: 'potentialDuplicate', op: '==', value: true }] },
      review: 'Operations review', department: 'Operations',
      showsDuplicates: true,
      task: 'Confirm the tool is needed and is not something we already pay for.'
    },
    {
      id: 'vendor-legal', requestType: 'vendor', phase: 2,
      policy: 'Contracts: Legal reviews every contract before it is signed',
      when: 'always',
      review: 'Contract / terms review', department: 'Legal',
      requiresDocs: ['contract'],
      task: 'Review the contract or terms. Check data handling if the tool holds customer or employee information.'
    },
    {
      id: 'vendor-finance', requestType: 'vendor', phase: 2,
      policy: 'Expenses: anything over $2,000 needs two approvals',
      when: { field: 'thresholdCost', op: '>', value: 2000 },
      review: 'Second approval (Finance)', department: 'Finance',
      task: 'Second approval of the spend. Confirm the plan, price and budget line.'
    },
    {
      id: 'hire-salary', requestType: 'hire', phase: 1,
      policy: 'Hiring (assumed process step): People confirms the salary range before budget approval',
      when: 'always',
      review: 'Confirm salary range', department: 'People',
      setsSalary: true,
      task: 'Confirm or set the salary range. Finance approves against this range.'
    },
    {
      id: 'hire-finance', requestType: 'hire', phase: 2,
      policy: 'Expenses: anything over $2,000 needs two approvals',
      when: { field: 'thresholdCost', op: '>', value: 2000 },
      review: 'Second approval (Finance)', department: 'Finance',
      task: 'Approve the budget for the confirmed salary range.'
    },
    {
      id: 'hire-legal-intl', requestType: 'hire', phase: 2,
      policy: 'Contracts: hires outside the US need Legal to review the employment contract template',
      when: { field: 'location', op: '!=', value: 'United States' },
      review: 'Employment contract template review', department: 'Legal',
      task: 'Confirm the employment contract template for this country is current.'
    },
    {
      id: 'hire-checklist', requestType: 'hire', phase: 3,
      policy: 'Hiring: every hire goes through a posted role, a structured interview and a reference check',
      when: 'always',
      review: 'Hiring checklist', department: 'People',
      checklist: ['Role posted', 'Structured interview completed', 'Reference check completed'],
      task: 'Confirm each required hiring step happened. Same steps for permanent hires and contractors.'
    }
    // Example rules to add when contracts and public content are switched on:
    // { id: 'contract-legal', requestType: 'contract', phase: 1, policy: 'Contracts: Legal reviews every contract before it is signed',
    //   when: 'always', review: 'Contract review', department: 'Legal', requiresDocs: ['document'] },
    // { id: 'content-brand', requestType: 'public_content', phase: 1, policy: 'Brand: all public content is approved by Brand before it goes live',
    //   when: 'always', review: 'Brand approval', department: 'Brand', requiresDocs: ['draft'] }
  ],

  // Blocking rules. A matching request is held before routing until the
  // VP of Business Operations records a documented exception (or declines it).
  blocks: [
    {
      id: 'hiring-freeze', requestType: 'hire',
      policy: 'Hiring freeze (Dec 8): non-revenue roles blocked through Q1',
      when: { all: [{ field: 'revenueGenerating', op: '==', value: false }, { field: 'today', op: '<=', value: '2027-03-31' }] },
      message: 'Roles that do not bring in revenue are frozen through Q1 2027 unless a documented exception exists.'
    }
  ],

  // Existing subscriptions for the duplicate check (completed #3, #9; bypassed but in use #1, #6).
  subscriptions: [
    { name: 'Analytics tool', sourceNum: 3, ownerDepartment: 'Operations', monthlyCost: 6800 },
    { name: 'Contract tool', sourceNum: 9, ownerDepartment: 'Legal', monthlyCost: 2100 },
    { name: 'Influencer platform', sourceNum: 1, ownerDepartment: 'Marketing', monthlyCost: 3800 },
    { name: 'Design agency', sourceNum: 6, ownerDepartment: 'Marketing', monthlyCost: 2500 }
  ],

  // ---------------------------------------------------------------- request log (seed)
  // kind: history = completed and compliant; bypass = went around the process.
  seedLog: [
    { num: 1, name: 'Influencer platform', type: 'vendor', typeLabel: 'Vendor', cost: 3800, costBasis: 'monthly', department: 'Marketing', kind: 'bypass',
      approvedBy: 'CEO', approvedVia: 'Slack', recordedOn: '2026-12-14',
      skipped: ['Operations review (over $500/mo)', 'Legal contract review (signed before Legal saw it)', 'Second approval from Finance (over $2,000)'],
      notes: 'Signed before legal review.' },
    { num: 2, name: 'Analytics tool', type: 'vendor', typeLabel: 'Vendor', cost: 6800, costBasis: 'monthly', department: 'Sales', kind: 'bypass',
      approvedBy: 'Head of Sales', recordedOn: '2026-12-16',
      skipped: ['Operations review (over $500/mo)', 'Legal contract review', 'Second approval from Finance (over $2,000)'],
      notes: 'Same tool as #3.', potentialDuplicateOf: 3 },
    { num: 3, name: 'Analytics tool', type: 'vendor', typeLabel: 'Vendor', cost: 6800, costBasis: 'monthly', department: 'Operations', kind: 'history',
      approvedBy: 'Ops review', recordedOn: '2026-12-11', notes: 'Followed policy. No turnaround recorded.' },
    { num: 4, name: 'Growth lead (Toronto)', type: 'hire', typeLabel: 'Hire', cost: 140000, costBasis: 'annual', department: 'Marketing', kind: 'bypass',
      approvedBy: 'CEO', recordedOn: '2026-12-15',
      skipped: ['Posted role', 'Structured interview', 'Reference check', 'Legal review of the Canada contract template (template is out of date)', 'Second approval from Finance (over $2,000)'],
      notes: 'Met at a dinner. Canada contract template is out of date.' },
    { num: 5, name: 'Support contractors (2)', type: 'hire', typeLabel: 'Hire (contractor)', cost: 9000, costBasis: 'total', department: 'Support', kind: 'history',
      approvedBy: 'Ops review', recordedOn: '2026-12-29', turnaroundDays: 19, notes: 'Followed policy. Approval took 19 days.' },
    { num: 6, name: 'Design agency', type: 'vendor', typeLabel: 'Vendor', cost: 2500, costBasis: 'monthly', department: 'Marketing', kind: 'bypass',
      approvedBy: 'Head of Marketing', recordedOn: '2026-12-18',
      skipped: ['Operations review (over $500/mo)', 'Legal contract review', 'Second approval from Finance (over $2,000)'], notes: '' },
    { num: 7, name: 'Holiday campaign', type: 'public_content', typeLabel: 'Public content', cost: null, costBasis: null, department: 'Marketing', kind: 'bypass',
      approvedBy: 'CEO', recordedOn: '2026-12-20', reportingOnly: true,
      skipped: ['Brand team approval before going live'], notes: 'Old logo, unproven "#1 rated" claim.' },
    { num: 8, name: 'Senior engineer', type: 'hire', typeLabel: 'Hire', cost: 165000, costBasis: 'annual', department: 'Engineering', kind: 'history',
      approvedBy: 'Ops review', recordedOn: '2026-12-22', timeToFillDays: 52, notes: 'Followed policy. Role took 52 days to fill.' },
    { num: 9, name: 'Contract tool', type: 'vendor', typeLabel: 'Vendor', cost: 2100, costBasis: 'monthly', department: 'Legal', kind: 'history',
      approvedBy: 'Ops review', recordedOn: '2026-12-17', turnaroundDays: 3, notes: 'Followed policy. Approval took 3 days.' },
    { num: 10, name: 'Sales commission change', type: 'policy', typeLabel: 'Policy change', cost: null, costBasis: null, department: 'Sales', kind: 'bypass',
      approvedBy: 'Head of Sales', recordedOn: '2026-12-23', reportingOnly: true,
      skipped: ['Finance review before announcing a compensation change (no written policy covers this yet)'],
      notes: 'Announced in chat. Finance found out later.' }
  ],

  // ---------------------------------------------------------------- requests already in progress
  // Replayed through the real engine on first load and on Reset, so every
  // timeline, notification and due time is genuine. Each one leaves work in
  // somebody's queue when the demo opens. Times are Eastern.
  inFlight: [
    { key: 'dialer', events: [
      { at: '2026-12-21T10:00', do: 'submit', by: 'tessa', form: {
        type: 'vendor', department: 'Sales', name: 'Sales dialer', website: 'https://sales-dialer.example',
        purpose: 'Auto-dial and log calls in the CRM so reps stop dialing by hand and we can see call volume per rep.',
        users: 'Sales, 8 reps', plan: 'Team', price: { amount: 2400, basis: 'monthly' }, pricingLink: 'https://sales-dialer.example/pricing',
        contract: { file: { name: 'Sales-dialer-terms.txt', text: 'Sample placeholder: Sales dialer subscription terms. 12 month term, auto-renews, 30 days notice to cancel.' } },
        dataSensitivity: 'Yes', neededBy: '2027-01-15' } },
      { at: '2026-12-21T15:00', do: 'decide', step: 'biz', by: 'marcus', decision: 'approve', text: 'Call volume is our biggest lever on pipeline right now.' },
      { at: '2026-12-22T11:00', do: 'decide', step: 'vendor-ops', by: 'jamie', decision: 'approve', text: 'Nothing similar in use. Needed.' },
      { at: '2026-12-23T10:00', do: 'decide', step: 'vendor-legal', by: 'jordan', decision: 'approve', text: 'Standard terms. Data processing addendum is in place.' }
    ] },
    { key: 'chat', events: [
      { at: '2026-12-30T09:30', do: 'submit', by: 'sam', form: {
        type: 'vendor', department: 'Support', name: 'Customer support chat tool', website: 'https://support-chat.example',
        purpose: 'Live chat on the website so customers get answers faster and first response time comes back under 4 hours.',
        users: 'Support, 6 agents', plan: 'Growth', price: { amount: 1200, basis: 'monthly' }, pricingLink: 'https://support-chat.example/pricing',
        contract: { link: 'https://support-chat.example/terms' }, dataSensitivity: 'Yes', neededBy: '2027-01-20' } },
      { at: '2026-12-31T10:00', do: 'decide', step: 'biz', by: 'grace', decision: 'approve', text: 'First response time is our biggest churn driver.' }
    ] },
    { key: 'warehouse', events: [
      { at: '2026-12-30T10:00', do: 'submit', by: 'chloe', form: {
        type: 'vendor', department: 'Engineering', name: 'Data warehouse', website: 'https://data-warehouse.example',
        purpose: 'One place to combine sales, support and finance data so reports stop being built by hand in spreadsheets.',
        users: 'Engineering and Finance, 5 people', plan: 'Enterprise', price: { amount: 900, basis: 'monthly' },
        contract: { link: 'https://data-warehouse.example/legal/terms' }, dataSensitivity: 'Yes', neededBy: '2027-02-01' } },
      { at: '2026-12-30T16:00', do: 'decide', step: 'biz', by: 'ravi', decision: 'approve', text: 'Approved. Reporting is eating a day a week.' },
      { at: '2026-12-31T11:00', do: 'decide', step: 'vendor-ops', by: 'jamie', decision: 'info', text: 'The price shown is for the Enterprise plan. Would the Standard plan cover 5 users? Please attach the plan comparison.' }
    ] },
    { key: 'scheduler', events: [
      { at: '2026-12-31T14:00', do: 'submit', by: 'leo', form: {
        type: 'vendor', department: 'Marketing', name: 'Social scheduling tool', website: 'https://social-scheduler.example',
        purpose: 'Schedule social posts a week ahead so we stop posting by hand every day and can plan campaigns.',
        users: 'Marketing, 3 people', plan: 'Starter', price: { amount: 240, basis: 'monthly' },
        contract: { link: 'https://social-scheduler.example/terms' }, dataSensitivity: 'No', neededBy: '2027-01-18' } }
    ] },
    { key: 'monitoring', events: [
      { at: '2026-12-31T11:00', do: 'submit', by: 'chloe', form: {
        type: 'vendor', department: 'Engineering', name: 'Error monitoring', website: 'https://error-monitor.example',
        purpose: 'Alert engineers when the store checkout throws errors so we find problems before customers report them.',
        users: 'Engineering, 6 people', plan: 'Team', price: { amount: 300, basis: 'monthly' },
        contract: { file: { name: 'Error-monitoring-terms.txt', text: 'Sample placeholder: Error monitoring terms of service. Month to month, cancel anytime.' } },
        dataSensitivity: 'Not sure', neededBy: '2027-01-11' } },
      { at: '2026-12-31T15:00', do: 'decide', step: 'biz', by: 'ravi', decision: 'approve', text: 'Approved.' }
    ] },
    { key: 'video', events: [
      { at: '2026-12-28T10:00', do: 'submit', by: 'leo', form: {
        type: 'vendor', department: 'Marketing', name: 'Video editing software', website: 'https://video-editor.example',
        purpose: 'Edit short product videos in house instead of paying a freelancer for every clip.',
        users: 'Marketing, 2 people', plan: 'Pro', price: { amount: 60, basis: 'monthly' },
        contract: { link: 'https://video-editor.example/terms' }, dataSensitivity: 'No', neededBy: '2027-01-08' } },
      { at: '2026-12-28T13:00', do: 'decide', step: 'biz', by: 'nina', decision: 'approve', text: 'Cheaper than freelancers within a month.' },
      { at: '2026-12-29T10:00', do: 'decide', step: 'vendor-legal', by: 'jordan', decision: 'approve', text: 'Standard consumer terms. Fine.' }
    ] },
    { key: 'ae', events: [
      { at: '2026-12-31T16:00', do: 'submit', by: 'tessa', form: {
        type: 'hire', department: 'Sales', name: 'Account executive', subtype: 'permanent', location: 'United States', revenueGenerating: true,
        duties: 'Close inbound deals. We have more qualified leads than the current two reps can follow up on.',
        estimate: { low: 70000, high: 90000, basis: 'annual' }, neededBy: '2027-03-01' } }
    ] },
    { key: 'csm', events: [
      { at: '2026-12-30T13:00', do: 'submit', by: 'grace', form: {
        type: 'hire', department: 'Support', name: 'Customer success specialist', subtype: 'permanent', location: 'United States', revenueGenerating: false,
        duties: 'Run check-ins with at-risk accounts. Churn went from 4 to 11 accounts a week over the last month.',
        neededBy: '2027-02-15' } }
    ] },
    { key: 'frontend', events: [
      { at: '2026-12-28T09:30', do: 'submit', by: 'ravi', form: {
        type: 'hire', department: 'Engineering', name: 'Frontend contractor', subtype: 'contractor', location: 'United States', revenueGenerating: true,
        duties: 'Rebuild the checkout page over 3 months. Checkout drop-off is the biggest leak in online revenue.',
        estimate: { low: 20000, high: 25000, basis: 'total' }, neededBy: '2027-01-25',
        jobDescription: { link: 'https://harborpine.example/jobs/frontend-contractor' } } },
      { at: '2026-12-28T14:00', do: 'decide', step: 'biz', by: 'vp', decision: 'approve', text: 'Checkout conversion is a revenue lever. Approved to engage.' },
      { at: '2026-12-29T10:00', do: 'salary', by: 'maya', low: 22000, high: 24000, basis: 'total', text: 'Market rate for a 3 month frontend contract.' },
      { at: '2026-12-30T11:00', do: 'decide', step: 'hire-finance', by: 'elena', decision: 'approve', text: 'Within the Engineering budget.' },
      { at: '2026-12-30T15:00', do: 'check', step: 'hire-checklist', by: 'maya', idx: 0, note: 'Posted on the careers page and two contractor boards.' }
    ] }
  ],

  // Prefill buttons for the live demo. They only fill the form; you still submit.
  demoScenarios: [
    { id: 1, label: '1. Influencer platform', requesterId: 'nina', values: {
      type: 'vendor', department: 'Marketing', name: 'Influencer platform', website: 'https://influencer-platform.example',
      purpose: 'Find and pay creators for sponsored posts. Requested by Dana. Signed via Slack in December (#1); bringing it through review before renewal.',
      users: 'Marketing, 3 people', plan: 'Business', price: { amount: 3800, basis: 'monthly' }, pricingLink: 'https://influencer-platform.example/pricing',
      contract: { link: 'https://influencer-platform.example/terms' }, dataSensitivity: 'Yes', neededBy: '2027-01-29' } },
    { id: 2, label: '2. Analytics tool', requesterId: 'marcus', values: {
      type: 'vendor', department: 'Sales', name: 'Analytics tool', website: 'https://analytics-tool.example',
      purpose: 'Pipeline dashboards for the sales team so we can see conversion by stage and by rep.',
      users: 'Sales, 10 people', plan: 'Pro', price: { amount: 6800, basis: 'monthly' },
      contract: { link: 'https://analytics-tool.example/terms' }, dataSensitivity: 'Yes', neededBy: '2027-01-22' } },
    { id: 3, label: '3. Growth lead (Priya)', requesterId: 'nina', values: {
      type: 'hire', department: 'Marketing', name: 'Growth lead', subtype: 'permanent', location: 'Canada', revenueGenerating: true,
      duties: 'Own paid and partner growth channels. Agreed at the Dec 15 leadership meeting. Candidate: Priya, based in Toronto.',
      estimate: { low: 130000, high: 140000, basis: 'annual' }, neededBy: '2027-01-25' } },
    { id: 4, label: '4. Support contractors', requesterId: 'grace', values: {
      type: 'hire', department: 'Support', name: 'Support contractors (2)', subtype: 'contractor', location: 'United States', revenueGenerating: false,
      duties: 'Two contractors for 8 weeks to clear the support backlog while we fix staffing.',
      estimate: { low: 8000, high: 9000, basis: 'total' }, neededBy: '2027-01-08',
      urgent: true, urgentReason: 'First response time is 8 hours against a 4 hour target, and churn rose from 4 to 11 accounts a week.' } }
  ]
};
