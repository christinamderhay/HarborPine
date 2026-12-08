/*
 * Harbor & Pine Request & Approval Center
 * Engine (intake checks, rules, routing, phases, deadlines, escalation) + views.
 * No frameworks, no network calls, no AI. State lives in localStorage.
 */
(function () {
  'use strict';

  var C = window.HP_CONFIG;
  var S = null;               // application state (persisted)
  var pendingFiles = {};      // files chosen in forms, not yet submitted
  var MAX_FILE = 1024 * 1024; // 1 MB per file (browser storage is small)

  /* =========================================================
   * Utilities
   * ========================================================= */
  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function $(id) { return document.getElementById(id); }
  function money(n) { return (n == null || isNaN(n)) ? 'n/a' : '$' + Math.round(n).toLocaleString('en-US'); }
  function costText(cost, basis) {
    if (cost == null) return 'n/a';
    return money(cost) + (basis === 'monthly' ? '/mo' : basis === 'annual' ? '/yr' : ' total');
  }
  function plural(n, w) { return n + ' ' + w + (n === 1 ? '' : 's'); }

  /* ---------- simulated clock: minutes since epoch, treated as Eastern wall time ---------- */
  var OPEN = C.businessHours.open * 60, CLOSE = C.businessHours.close * 60;
  function toMin(s) {
    var d = s.split('T'), p = d[0].split('-').map(Number), h = (d[1] || '00:00').split(':').map(Number);
    return Date.UTC(p[0], p[1] - 1, p[2], h[0], h[1]) / 60000;
  }
  function dateOf(m) { return new Date(m * 60000); }
  function isoDate(m) { return dateOf(m).toISOString().slice(0, 10); }
  function minOfDay(m) { return ((m % 1440) + 1440) % 1440; }
  function isWorkday(m) { var w = dateOf(m).getUTCDay(); return w !== 0 && w !== 6; }
  function workingMinutesBetween(a, b) {
    if (b <= a) return 0;
    var total = 0;
    for (var d = a - minOfDay(a); d < b; d += 1440) {
      if (!isWorkday(d)) continue;
      var s = Math.max(a, d + OPEN), e = Math.min(b, d + CLOSE);
      if (e > s) total += e - s;
    }
    return total;
  }
  function addWorkingMinutes(a, n) {
    var d = a - minOfDay(a), cur = a;
    for (var guard = 0; guard < 400; guard++) {
      if (isWorkday(d)) {
        var s = Math.max(cur, d + OPEN), e = d + CLOSE;
        if (e > s) { if (e - s >= n) return s + n; n -= e - s; }
      }
      d += 1440; cur = d;
    }
    return cur;
  }
  function isOpenNow() { var m = minOfDay(S.now); return isWorkday(S.now) && m >= OPEN && m < CLOSE; }
  function fmtClock(m) {
    var d = dateOf(m), h = d.getUTCHours(), mi = d.getUTCMinutes();
    return (h % 12 || 12) + ':' + (mi < 10 ? '0' : '') + mi + ' ' + (h < 12 ? 'AM' : 'PM');
  }
  function fmtDay(m, withYear) {
    return dateOf(m).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: withYear ? 'numeric' : undefined, timeZone: 'UTC' });
  }
  function fmtAt(m) { return m == null ? '' : fmtDay(m) + ', ' + fmtClock(m); }
  function fmtDateStr(s) { return s ? fmtDay(toMin(s + 'T12:00'), true) : ''; }
  function fmtDur(mins) {
    mins = Math.round(Math.abs(mins));
    var h = Math.floor(mins / 60), m = mins % 60;
    return h ? h + 'h' + (m ? ' ' + m + 'm' : '') : m + 'm';
  }
  function weekStartMin(m) { var w = dateOf(m).getUTCDay(); var d = m - minOfDay(m); return d - ((w + 6) % 7) * 1440; }

  /* =========================================================
   * Lookups
   * ========================================================= */
  function person(id) { return C.people.filter(function (p) { return p.id === id; })[0]; }
  function pname(id) { var p = person(id); return p ? p.name : id; }
  function plabel(id) { var p = person(id); return p ? (p.id === 'vp' ? 'VP Business Operations (you)' : p.name + ' (' + p.title + ')') : id; }
  function headOf(dept) { return C.people.filter(function (p) { return p.kind === 'head' && p.department === dept; })[0]; }
  function deptOwner(dept) {
    if (C.reviewDepartments[dept]) return C.reviewDepartments[dept].owner;
    var h = headOf(dept); return h ? h.id : 'vp';
  }
  function me() { return person(S.personaId); }
  function req(num) { return S.requests.filter(function (r) { return r.num === Number(num); })[0]; }
  function isLive(r) { return r.kind === 'live'; }
  function ruleById(id) { return C.rules.filter(function (x) { return x.id === id; })[0]; }
  function blockCfg(id) { return C.blocks.filter(function (b) { return b.id === id; })[0]; }
  function typeCfg(r) { return C.requestTypes[r.type] || {}; }
  function stageLabels(r) {
    var t = typeCfg(r);
    if (t.subtypes && r.subtype && t.subtypes[r.subtype]) return t.subtypes[r.subtype].stages;
    return t.stages || ['Business authorization', 'Required reviews', 'Execution authorization', 'Completion'];
  }
  function findStep(r, stepId) {
    if (stepId === 'biz') return r.bizAuth;
    return r.reviews.filter(function (v) { return v.id === stepId || v.ruleId === stepId; })[0];
  }

  /* =========================================================
   * State
   * ========================================================= */
  function blankState() {
    return {
      now: toMin(C.start), personaId: 'vp', nextNum: 11, nextSeq: 1, nextDoc: 1,
      requests: [], notifications: [], exceptions: [], readSeq: {},
      subscriptions: C.subscriptions.map(function (s) { return Object.assign({}, s); }),
      lastResultNum: null
    };
  }
  function freshState() {
    S = blankState();
    C.seedLog.forEach(function (e) {
      var at = toMin(e.recordedOn + 'T12:00');
      var r = {
        num: e.num, kind: e.kind, name: e.name, type: e.type, typeLabel: e.typeLabel, cost: e.cost, costBasis: e.costBasis,
        department: e.department, submittedAt: at, notes: e.notes, reportingOnly: !!e.reportingOnly,
        timeline: [], reviews: [], exceptionIds: [], docs: [], answers: {}
      };
      if (e.kind === 'bypass') {
        r.status = 'bypass';
        r.bypass = { approvedBy: e.approvedBy, approvedVia: e.approvedVia || '', skipped: e.skipped || [] };
        r.timeline.push({ at: at, text: 'Recorded after the fact as a bypass. Approved by ' + e.approvedBy + (e.approvedVia ? ' (' + e.approvedVia + ')' : '') + ' without clearing required reviews and without a documented exception.' });
      } else {
        r.status = 'completed';
        r.approvedBy = e.approvedBy;
        r.recordedTurnaround = e.turnaroundDays == null ? null : e.turnaroundDays;
        r.timeToFillDays = e.timeToFillDays == null ? null : e.timeToFillDays;
        r.completedAt = at;
        r.timeline.push({ at: at, text: 'Loaded from the request log as completed history. Approved by ' + e.approvedBy + '.' });
      }
      if (e.potentialDuplicateOf) r.duplicate = { matches: [{ label: '#' + e.potentialDuplicateOf + ' ' + e.name, num: e.potentialDuplicateOf }], resolution: 'seed' };
      S.requests.push(r);
    });
    // Replay requests already in progress through the real engine, in time order.
    var events = [];
    C.inFlight.forEach(function (f) { f.events.forEach(function (ev, i) { events.push({ key: f.key, ev: ev, order: i }); }); });
    events.sort(function (a, b) { return toMin(a.ev.at) - toMin(b.ev.at) || a.order - b.order; });
    var nums = {};
    events.forEach(function (x) {
      var ev = x.ev;
      S.now = toMin(ev.at);
      sweepEscalations();
      if (ev.do === 'submit') {
        var form = Object.assign({ requesterId: ev.by }, ev.form);
        nums[x.key] = submitRequest(seedFiles(form)).num;
        return;
      }
      var r = req(nums[x.key]);
      if (ev.do === 'decide') decide(r, findStep(r, ev.step), ev.decision, ev.text || '', ev.by);
      if (ev.do === 'salary') setSalary(r, findStep(r, 'hire-salary'), ev.low, ev.high, ev.basis, ev.text || '', ev.by);
      if (ev.do === 'check') toggleCheck(r, findStep(r, ev.step), ev.idx, ev.note || '', ev.by);
    });
    S.now = toMin(C.start);
    sweepEscalations();
    return S;
  }
  function seedFiles(form) {
    Object.keys(form).forEach(function (k) {
      var v = form[k];
      if (v && v.file && v.file.text) {
        form[k] = { link: v.link || '', file: { name: v.file.name, size: v.file.text.length, dataUrl: 'data:text/plain;base64,' + btoa(unescape(encodeURIComponent(v.file.text))) } };
      }
    });
    return form;
  }
  function save() {
    try { localStorage.setItem(C.storageKey, JSON.stringify(S)); }
    catch (e) { flash('Browser storage is full. Remove large files or click Reset demo data.'); }
  }
  function load() {
    var raw = null;
    try { raw = localStorage.getItem(C.storageKey); S = raw ? JSON.parse(raw) : null; } catch (e) { S = null; }
    if (!S) { freshState(); save(); }
  }

  /* =========================================================
   * Rules
   * ========================================================= */
  function costOf(r) {
    if (r.type === 'vendor' && r.answers.price) return { amount: Number(r.answers.price.amount), basis: r.answers.price.basis };
    if (r.type === 'hire') {
      var src = r.salary || r.answers.estimate;
      if (src && src.high) return { amount: Number(src.high), basis: src.basis };
    }
    return null;
  }
  function refreshCost(r) { var c = costOf(r); r.cost = c ? c.amount : null; r.costBasis = c ? c.basis : null; }
  function ctxFor(r) {
    var c = r.cost != null ? { amount: r.cost, basis: r.costBasis } : costOf(r);
    var monthly = !c ? null : c.basis === 'monthly' ? c.amount : c.basis === 'annual' ? c.amount / 12 : 0;
    var threshold = !c ? null : c.basis === 'total' ? c.amount : monthly;
    return Object.assign({}, r.answers || {}, {
      type: r.type, subtype: r.subtype, location: r.location, revenueGenerating: r.revenueGenerating,
      thresholdCost: threshold, monthlyEquivalent: monthly, potentialDuplicate: !!(r.duplicate && r.duplicate.matches.length),
      today: isoDate(S.now)
    });
  }
  // true / false / null (not known yet)
  function evalCond(c, ctx) {
    if (!c || c === 'always') return true;
    var res;
    if (c.all) {
      res = c.all.map(function (x) { return evalCond(x, ctx); });
      return res.indexOf(false) >= 0 ? false : res.indexOf(null) >= 0 ? null : true;
    }
    if (c.any) {
      res = c.any.map(function (x) { return evalCond(x, ctx); });
      return res.indexOf(true) >= 0 ? true : res.indexOf(null) >= 0 ? null : false;
    }
    var v = ctx[c.field];
    if (v === null || v === undefined) return null;
    switch (c.op) {
      case '>': return v > c.value; case '>=': return v >= c.value;
      case '<': return v < c.value; case '<=': return v <= c.value;
      case '==': return v === c.value; case '!=': return v !== c.value;
      case 'in': return c.value.indexOf(v) >= 0;
    }
    return false;
  }
  function appliesTo(rule, r) { return rule.requestType === r.type && (!rule.subtypes || rule.subtypes.indexOf(r.subtype) >= 0); }
  function planRules(r) {
    var ctx = ctxFor(r);
    return C.rules.filter(function (x) { return appliesTo(x, r); })
      .map(function (x) { return { rule: x, result: evalCond(x.when, ctx) }; })
      .filter(function (x) { return x.result !== false; });
  }
  function matchBlocks(r) {
    var ctx = ctxFor(r);
    return C.blocks.filter(function (x) { return appliesTo(x, r) && evalCond(x.when, ctx) === true; });
  }
  function businessApprover(r) {
    var p = person(r.requesterId);
    if (p.kind === 'ceo') return { id: 'vp', reason: 'Requester is the CEO, so the VP of Business Operations authorizes' };
    if (p.kind === 'head') return { id: 'vp', reason: 'Requester is a department head, so the VP of Business Operations authorizes (nobody approves their own request)' };
    var h = headOf(r.department);
    return { id: h ? h.id : 'vp', reason: 'Head of the requester\'s department' };
  }
  function ownerOf(r) {
    var p = person(r.requesterId);
    if (p && (p.kind === 'ceo' || p.kind === 'head')) return 'vp';
    var h = headOf(r.department); return h ? h.id : 'vp';
  }
  function findDuplicates(r) {
    var name = (r.name || '').trim().toLowerCase();
    if (!name) return [];
    function match(o) { o = (o || '').toLowerCase(); return o && (o.indexOf(name) >= 0 || name.indexOf(o) >= 0); }
    var hits = [];
    S.subscriptions.forEach(function (s) {
      if (match(s.name)) hits.push({ label: s.name + ': ' + money(s.monthlyCost) + '/mo, owned by ' + s.ownerDepartment + ' (from #' + s.sourceNum + ')', num: s.sourceNum, ownerDepartment: s.ownerDepartment, subscription: s.name, monthlyCost: s.monthlyCost });
    });
    S.requests.forEach(function (o) {
      if (o.num !== r.num && isLive(o) && o.type === r.type && ['open', 'blocked', 'cleared'].indexOf(o.status) >= 0 && match(o.name)) {
        hits.push({ label: 'Open request #' + o.num + ' ' + o.name + ' (' + costText(o.cost, o.costBasis) + ')', num: o.num, ownerDepartment: o.department });
      }
    });
    return hits;
  }

  /* =========================================================
   * Intake: quality checks
   * ========================================================= */
  var JUNK = ['na', 'n/a', 'n.a.', 'tbd', 'tba', 'none', 'nothing', '-', '--', '.', '...', '?', 'idk', 'x', 'xx', 'xxx', 'test', 'asdf', 'unknown', 'same', 'see above', 'no idea', 'not sure yet'];
  function words(s) { return (s || '').trim().split(/\s+/).filter(Boolean).length; }
  function isJunk(s) { return JUNK.indexOf((s || '').trim().toLowerCase()) >= 0; }
  function isUrl(s) { return /^https?:\/\/[^\s/.]+\.[^\s]+$/i.test((s || '').trim()); }
  function checkField(f, v) {
    var empty = v == null || v === '' || (typeof v === 'object' && !v.amount && !v.low && !v.high && !v.link && !v.file);
    if (empty) return f.required ? 'Required' : null;
    switch (f.type) {
      case 'text': case 'textarea':
        if (isJunk(v)) return 'Give a real answer ("' + v.trim() + '" is not enough)';
        if (v.trim().length < 2) return 'Too short';
        if (f.minWords && words(v) < f.minWords) return 'Add a little more detail (at least ' + f.minWords + ' words)';
        return null;
      case 'url': return isUrl(v) ? null : 'Enter a full link starting with https://';
      case 'price': return v.amount > 0 ? null : 'Enter the price';
      case 'range':
        if (!(v.low > 0) || !(v.high > 0)) return 'Enter both low and high, or leave both blank';
        return v.high >= v.low ? null : 'High must be at least low';
      case 'doc':
        if (v.file) return null;
        return isUrl(v.link) ? null : 'Paste a full link (https://) or attach a file';
      default: return null;
    }
  }
  function intakeFor(type) { return C.intake[type] || []; }

  /* =========================================================
   * Notifications and timeline
   * ========================================================= */
  function notify(toId, r, message) {
    S.notifications.push({ seq: S.nextSeq++, at: S.now, toId: toId, num: r.num, name: r.name, message: message });
  }
  function log(r, text, by) { r.timeline.push({ at: S.now, text: text, by: by || '' }); }
  function addDoc(r, field, label, src, by) {
    if (!src) return null;
    var out = [];
    if (src.link && isUrl(src.link)) {
      var d1 = { id: 'D' + S.nextDoc++, field: field, label: label, kind: 'link', url: src.link.trim(), name: src.link.trim(), addedAt: S.now, addedBy: by };
      r.docs.push(d1); out.push(d1);
    }
    if (src.file) {
      var d2 = { id: 'D' + S.nextDoc++, field: field, label: label, kind: 'file', name: src.file.name, size: src.file.size, dataUrl: src.file.dataUrl, addedAt: S.now, addedBy: by };
      r.docs.push(d2); out.push(d2);
    }
    return out;
  }
  function docsFor(r, field) { return r.docs.filter(function (d) { return d.field === field; }); }

  /* =========================================================
   * Lifecycle
   * ========================================================= */
  function newStep(kind, name, assigneeId) {
    return { kind: kind, name: name, assigneeId: assigneeId, status: 'waiting', thread: [], escalations: {} };
  }

  function submitRequest(f) {
    var t = C.requestTypes[f.type];
    var answers = {};
    intakeFor(f.type).forEach(function (q) { if (q.type !== 'doc') answers[q.key] = f[q.key]; });
    var r = {
      num: S.nextNum++, kind: 'live', status: 'intake', requesterId: f.requesterId, department: f.department,
      type: f.type, subtype: f.subtype || null, name: (f.name || '').trim(), answers: answers, docs: [],
      location: f.location || null, revenueGenerating: f.revenueGenerating === undefined ? null : f.revenueGenerating,
      urgent: !!f.urgent, urgentReason: f.urgentReason || '',
      submittedAt: S.now, targetHours: f.urgent ? C.targets.urgentHours : C.targets.standardHours,
      timeline: [], reviews: [], exceptionIds: [], blocks: []
    };
    r.typeLabel = t.label + (r.subtype && t.subtypes ? ' (' + t.subtypes[r.subtype].label.toLowerCase() + ')' : '');
    intakeFor(f.type).forEach(function (q) { if (q.type === 'doc') addDoc(r, q.key, q.label, f[q.key], f.requesterId); });
    refreshCost(r);
    S.requests.push(r);
    var who = pname(r.requesterId);
    log(r, 'Submitted by ' + plabel(r.requesterId) + ' for ' + r.department + '. ' + (r.urgent ? 'Flagged URGENT: ' + r.urgentReason : 'Standard priority (' + r.targetHours + ' working hours per step).'), who);

    if (typeCfg(r).duplicateCheck) {
      var hits = findDuplicates(r);
      if (hits.length) {
        r.duplicate = { matches: hits, resolution: null };
        log(r, 'Potential duplicate of something we already pay for: ' + hits.map(function (h) { return h.label; }).join('; ') + '. Operations will decide.');
      }
    }
    r.reviews = planRules(r).map(function (x, i) {
      var rule = x.rule, v = newStep('review', rule.review, deptOwner(rule.department));
      return Object.assign(v, {
        id: r.num + '-' + (i + 1), ruleId: rule.id, policy: rule.policy, department: rule.department, phase: rule.phase || 1,
        task: rule.task || '', conditional: x.result === null,
        checklist: (rule.checklist || []).map(function (label) { return { label: label, done: false, at: null, note: '' }; })
      });
    });
    log(r, 'Policy check: ' + (r.reviews.length ? r.reviews.map(function (v) { return v.name + ' (' + v.department + ', phase ' + v.phase + (v.conditional ? ', if needed once the cost is confirmed' : '') + ')'; }).join('; ') : 'no stage 2 reviews required') + '.');
    if (r.urgent) notify('vp', r, 'Urgent request submitted by ' + who + ': ' + r.urgentReason);
    proceedAfterIntake(r);
    return r;
  }

  function proceedAfterIntake(r) {
    var blocks = matchBlocks(r).filter(function (b) { return !exceptionCovers(r, b.id); });
    if (blocks.length) {
      r.status = 'blocked';
      r.blocks = blocks.map(function (b) { return b.id; });
      blocks.forEach(function (b) {
        log(r, 'Blocked: ' + b.policy + '. ' + b.message);
        notify('vp', r, 'Blocked by ' + b.policy + '. Exception decision needed');
        notify(r.requesterId, r, 'Your request is blocked by ' + b.policy + '. It has gone to the VP of Business Operations for an exception decision');
      });
      return;
    }
    r.blocks = [];
    routeBusinessAuth(r);
  }

  function startStep(r, step) {
    step.status = 'pending';
    step.assignedAt = S.now;
    step.dueAt = addWorkingMinutes(S.now, r.targetHours * 60);
    step.escalations = {};
  }

  function routeBusinessAuth(r) {
    var a = businessApprover(r), label = stageLabels(r)[0];
    r.status = 'open';
    r.bizAuth = Object.assign(newStep('biz', label, a.id), { id: 'biz', reason: a.reason, department: a.id === 'vp' ? 'VP Business Operations' : 'Head of ' + r.department });
    startStep(r, r.bizAuth);
    log(r, label + ' assigned to ' + plabel(a.id) + ' (' + a.reason + '). Due ' + fmtAt(r.bizAuth.dueAt) + '.');
    notify(a.id, r, 'To do: ' + label + (r.urgent ? ' (URGENT)' : '') + '. Due ' + fmtAt(r.bizAuth.dueAt));
    notify(r.requesterId, r, 'Submitted. Waiting on ' + pname(a.id) + ' for ' + label.toLowerCase());
  }

  function activeReviews(r) { return r.reviews.filter(function (v) { return v.status === 'pending' || v.status === 'info'; }); }

  function startNextPhase(r) {
    for (var guard = 0; guard < 10; guard++) {
      if (r.status !== 'open' || activeReviews(r).length) return;
      var waiting = r.reviews.filter(function (v) { return v.status === 'waiting'; });
      if (!waiting.length) { checkExecution(r); return; }
      var phase = Math.min.apply(null, waiting.map(function (v) { return v.phase; }));
      var ctx = ctxFor(r), started = [];
      waiting.filter(function (v) { return v.phase === phase; }).forEach(function (v) {
        if (v.exceptionId) { v.status = 'exception'; return; }
        var res = evalCond(ruleById(v.ruleId).when, ctx);
        if (res === false) {
          v.status = 'not-required';
          log(r, v.name + ' not required: the confirmed cost does not meet the rule (' + v.policy + ').');
          return;
        }
        startStep(r, v);
        started.push(v);
      });
      if (started.length) {
        log(r, 'Phase ' + phase + ' started: ' + started.map(function (v) { return v.name + ' (' + pname(v.assigneeId) + ')'; }).join(' and ') + (started.length > 1 ? ', at the same time' : '') + '. Due ' + fmtAt(started[0].dueAt) + '.');
        started.forEach(function (v) {
          notify(v.assigneeId, r, 'To do: ' + v.name + (r.urgent ? ' (URGENT)' : '') + '. Due ' + fmtAt(v.dueAt));
        });
        return;
      }
    }
  }

  function canApprove(r, step) {
    if (step.kind !== 'review') return { ok: true };
    var rule = ruleById(step.ruleId);
    if (rule.setsSalary && !r.salary) return { ok: false, why: 'Set the salary range first' };
    if (step.checklist.length && !step.checklist.every(function (c) { return c.done; })) return { ok: false, why: 'Complete every checklist step first' };
    var missing = (rule.requiresDocs || []).filter(function (f) { return !docsFor(r, f).length; });
    if (missing.length) return { ok: false, why: 'Needs a ' + missing.join(', ') + ' document. Use Request info to ask for it' };
    return { ok: true };
  }

  function decide(r, step, decision, text, byId) {
    var by = pname(byId), label = step.name;
    if (decision === 'comment') {
      step.thread.push({ at: S.now, by: byId, kind: 'comment', text: text });
      var to = byId === r.requesterId ? step.assigneeId : r.requesterId;
      notify(to, r, by + ' commented on ' + label + ': ' + text);
      return;
    }
    if (decision === 'approve') {
      step.status = 'cleared'; step.decidedAt = S.now; step.decidedBy = byId; step.comment = text;
      step.thread.push({ at: S.now, by: byId, kind: 'approve', text: text });
      if (step.kind === 'biz') {
        if (r.ceoEscalation && !r.ceoEscalation.outcome) r.ceoEscalation.outcome = 'Approved by the VP after CEO input';
        log(r, label + ' recorded by ' + plabel(byId) + '. This is not permission to execute: required reviews must still clear.' + (text ? ' "' + text + '"' : ''), by);
        notify(r.requesterId, r, label + ' recorded by ' + by + '. Not yet cleared to execute; required reviews are starting');
      } else {
        if (r.duplicate && step.ruleId && ruleById(step.ruleId).showsDuplicates && r.duplicate.resolution === null) {
          r.duplicate.resolution = 'not-duplicate'; r.duplicate.note = text;
          log(r, 'Operations reviewed the potential duplicate and marked it not a duplicate.' + (text ? ' "' + text + '"' : ''), by);
        }
        log(r, label + ' cleared by ' + plabel(byId) + '.' + (text ? ' "' + text + '"' : ''), by);
        notify(r.requesterId, r, label + ' cleared by ' + by);
      }
      startNextPhase(r);
    } else if (decision === 'reject') {
      step.status = 'rejected'; step.decidedAt = S.now; step.decidedBy = byId; step.comment = text;
      step.thread.push({ at: S.now, by: byId, kind: 'reject', text: text });
      if (step.kind === 'biz' && r.ceoEscalation && !r.ceoEscalation.outcome) r.ceoEscalation.outcome = 'Rejected by the VP after CEO input';
      rejectRequest(r, label + ' rejected by ' + plabel(byId) + ': ' + text);
    } else if (decision === 'info') {
      step.status = 'info'; step.infoQuestion = text;
      step.thread.push({ at: S.now, by: byId, kind: 'info', text: text });
      log(r, by + ' asked the requester for more information on ' + label + ': "' + text + '"', by);
      notify(r.requesterId, r, 'To do: ' + by + ' needs more information on ' + label + ': ' + text);
    }
  }

  function setSalary(r, step, low, high, basis, text, byId) {
    r.salary = { low: Number(low), high: Number(high), basis: basis, by: byId, at: S.now };
    refreshCost(r);
    var range = money(low) + ' to ' + money(high) + (basis === 'annual' ? ' a year' : ' total');
    step.thread.push({ at: S.now, by: byId, kind: 'comment', text: 'Salary range set: ' + range + (text ? '. ' + text : '') });
    log(r, 'Salary range confirmed by ' + plabel(byId) + ': ' + range + (r.answers.estimate && r.answers.estimate.high ? ' (requester estimated ' + money(r.answers.estimate.low) + ' to ' + money(r.answers.estimate.high) + ')' : ' (requester gave no estimate)') + '.', pname(byId));
    decide(r, step, 'approve', text, byId);
  }

  function toggleCheck(r, step, idx, note, byId) {
    var item = step.checklist[idx];
    item.done = !item.done; item.at = item.done ? S.now : null; item.note = item.done ? note : '';
    log(r, 'Hiring checklist: "' + item.label + '" ' + (item.done ? 'confirmed' : 'unchecked') + ' by ' + pname(byId) + (note && item.done ? ': ' + note : '') + '.', pname(byId));
  }

  function respond(r, step, text, src) {
    var who = r.requesterId, added = addDoc(r, step.ruleId ? (ruleById(step.ruleId).requiresDocs || ['reply'])[0] : 'reply', 'Attached in reply', src, who) || [];
    step.status = 'pending';
    step.thread.push({ at: S.now, by: who, kind: 'reply', text: text, docIds: added.map(function (d) { return d.id; }) });
    log(r, pname(who) + ' answered ' + step.name + ': "' + text + '"' + (added.length ? ' and attached ' + added.map(function (d) { return d.name; }).join(', ') : '') + '.', pname(who));
    notify(step.assigneeId, r, 'To do: ' + pname(who) + ' answered your question on ' + step.name);
  }

  function rejectRequest(r, text) {
    r.status = 'rejected'; r.closedAt = S.now;
    r.reviews.forEach(function (v) { if (['pending', 'waiting', 'info'].indexOf(v.status) >= 0) v.status = 'cancelled'; });
    log(r, text);
    notify(r.requesterId, r, 'Request rejected. ' + text);
  }

  function redirectDuplicate(r, step, text, byId) {
    var m = r.duplicate.matches[0];
    r.duplicate.resolution = 'redirected'; r.duplicate.note = text;
    r.status = 'closed'; r.closedAt = S.now;
    step.status = 'redirected'; step.decidedAt = S.now; step.decidedBy = byId;
    step.thread.push({ at: S.now, by: byId, kind: 'redirect', text: 'Redirected to existing ' + (m.subscription || '#' + m.num) + (text ? '. ' + text : '') });
    r.reviews.forEach(function (v) { if (['pending', 'waiting', 'info'].indexOf(v.status) >= 0) v.status = 'cancelled'; });
    log(r, 'Operations redirected this request to the existing ' + (m.subscription || '#' + m.num) + '. Closed with no second purchase.' + (text ? ' "' + text + '"' : ''), pname(byId));
    notify(r.requesterId, r, 'Closed: we already pay for ' + (m.subscription || '#' + m.num) + '. ' + pname(deptOwner(m.ownerDepartment)) + ' will give you access');
    notify(deptOwner(m.ownerDepartment), r, 'To do: give ' + pname(r.requesterId) + ' (' + r.department + ') access to ' + (m.subscription || '#' + m.num));
  }

  function checkExecution(r) {
    if (r.status !== 'open' || !r.bizAuth || r.bizAuth.status !== 'cleared') return;
    var done = r.reviews.every(function (v) { return ['cleared', 'exception', 'not-required'].indexOf(v.status) >= 0; });
    if (!done) return;
    r.status = 'cleared'; r.execAt = S.now;
    var label = stageLabels(r)[2], owner = ownerOf(r);
    log(r, label + ': set automatically. Business authorization recorded and every required review cleared' + (r.reviews.some(function (v) { return v.status === 'exception'; }) ? ' (one or more by documented exception)' : '') + '.');
    notify(owner, r, 'To do: ' + label + '. Mark it ' + stageLabels(r)[3].toLowerCase() + ' once it has actually happened');
    if (owner !== r.requesterId) notify(r.requesterId, r, label);
  }

  function markComplete(r, byId) {
    var label = stageLabels(r)[3];
    r.status = 'completed'; r.completedAt = S.now;
    log(r, label + ': marked complete by ' + plabel(byId) + '.', pname(byId));
    notify(deptOwner('Finance'), r, label + '. Commitment recorded (' + costText(r.cost, r.costBasis) + ')');
    notify(r.requesterId, r, label + '. Request closed');
    if (r.type === 'vendor' && r.costBasis !== 'total') S.subscriptions.push({ name: r.name, sourceNum: r.num, ownerDepartment: r.department, monthlyCost: ctxFor(r).monthlyEquivalent });
  }

  function escalateToCeo(r, note) {
    r.ceoEscalation = { note: note, at: S.now, outcome: null };
    log(r, 'Escalated to the CEO by the VP of Business Operations: "' + note + '". The request stays with the VP until the VP records the outcome.', pname('vp'));
    notify('dana', r, 'Escalation from the VP of Business Operations: ' + note);
  }

  function exceptionCovers(r, coverId) { return S.exceptions.some(function (x) { return x.requestNum === r.num && x.covers === coverId; }); }
  function recordException(r, coverId, reason, authorizedBy) {
    var b = blockCfg(coverId), v = b ? null : r.reviews.filter(function (y) { return y.id === coverId; })[0];
    var x = {
      id: 'EX-' + (S.exceptions.length + 1), requestNum: r.num, requestName: r.name, covers: coverId,
      coversLabel: b ? b.policy : v.name, policy: b ? b.policy : v.policy, reason: reason, authorizedBy: authorizedBy, at: S.now
    };
    S.exceptions.push(x);
    r.exceptionIds.push(x.id);
    if (r.ceoEscalation && !r.ceoEscalation.outcome) r.ceoEscalation.outcome = 'Documented exception ' + x.id + ' recorded by the VP';
    log(r, 'Documented exception ' + x.id + ' for "' + x.coversLabel + '". Reason: ' + reason + '. Authorized by ' + authorizedBy + '.', pname('vp'));
    notify(r.requesterId, r, 'Documented exception ' + x.id + ' recorded for ' + x.coversLabel + '. Every other step still applies');
    if (b) {
      r.blocks = r.blocks.filter(function (id) { return id !== coverId; });
      if (r.status === 'blocked' && !r.blocks.length) {
        log(r, 'Block lifted by documented exception. The request continues with the exception noted.');
        routeBusinessAuth(r);
      }
    } else {
      v.exceptionId = x.id;
      if (v.status !== 'waiting') { v.status = 'exception'; notify(v.assigneeId, r, v.name + ' covered by documented exception ' + x.id + '. No action needed'); }
      startNextPhase(r);
    }
  }
  // Who can take over a step: not the requester, and not the business approver
  // (keeps "two approvals" meaning two different people).
  function reassignCandidates(r, step) {
    var excluded = [r.requesterId, step.assigneeId, 'dana'];
    if (step.kind !== 'biz' && r.bizAuth) excluded.push(r.bizAuth.assigneeId);
    return C.people.filter(function (p) { return !p.hidden && excluded.indexOf(p.id) < 0 && p.kind !== 'employee'; });
  }
  function reassignStep(r, step, newId, reason) {
    var oldId = step.assigneeId, wasLate = isStuck({ r: r, step: step });
    step.thread.push({ at: S.now, by: 'vp', kind: 'comment', text: 'Reassigned from ' + pname(oldId) + ' to ' + pname(newId) + ': ' + reason });
    log(r, 'VP of Business Operations reassigned ' + step.name + ' from ' + plabel(oldId) + ' to ' + plabel(newId) + (wasLate ? ' (it was overdue, due ' + fmtAt(step.dueAt) + ')' : '') + '. Reason: ' + reason + '. New countdown starts now.', pname('vp'));
    step.assigneeId = newId;
    var status = step.status;
    startStep(r, step);
    step.status = status;
    notify(newId, r, 'To do: ' + step.name + ' reassigned to you by the VP of Business Operations. Due ' + fmtAt(step.dueAt));
    notify(oldId, r, step.name + ' was reassigned to ' + pname(newId) + ' by the VP of Business Operations: ' + reason);
  }
  function vpReject(r, reason) {
    if (r.ceoEscalation && !r.ceoEscalation.outcome) r.ceoEscalation.outcome = 'Rejected by the VP';
    rejectRequest(r, 'Rejected by the VP of Business Operations: ' + reason);
  }
  function declineBlocked(r, note) {
    if (r.ceoEscalation && !r.ceoEscalation.outcome) r.ceoEscalation.outcome = 'Declined by the VP';
    rejectRequest(r, 'Declined by the VP of Business Operations (no exception granted): ' + note);
  }

  /* ---------- deadlines and escalation ---------- */
  function activeItems(r) {
    var out = [];
    if (r.status !== 'open') return out;
    if (r.bizAuth && (r.bizAuth.status === 'pending' || r.bizAuth.status === 'info')) out.push({ r: r, step: r.bizAuth });
    activeReviews(r).forEach(function (v) { out.push({ r: r, step: v }); });
    return out;
  }
  function allActive() { var out = []; S.requests.forEach(function (r) { if (isLive(r)) out = out.concat(activeItems(r)); }); return out; }
  function isStuck(it) { return it.step.dueAt != null && S.now > it.step.dueAt; }
  function pastDouble(it) { return S.now > addWorkingMinutes(it.step.assignedAt, it.r.targetHours * 120); }
  function remaining(it) { return S.now < it.step.dueAt ? workingMinutesBetween(S.now, it.step.dueAt) : -workingMinutesBetween(it.step.dueAt, S.now); }

  function sweepEscalations() {
    allActive().forEach(function (it) {
      var e = it.step.escalations, r = it.r, s = it.step;
      if (isStuck(it) && !e.lead) {
        e.lead = S.now;
        var lead = s.kind === 'biz' ? s.assigneeId : deptOwner(s.department);
        log(r, 'STUCK: ' + s.name + ' passed its ' + r.targetHours + ' working hour target (due ' + fmtAt(s.dueAt) + '). Escalated to ' + plabel(lead) + '.');
        notify(lead, r, 'Stuck: ' + s.name + ' is past its ' + r.targetHours + ' working hour target');
        if (s.status === 'info') notify(r.requesterId, r, 'Overdue: ' + pname(s.assigneeId) + ' is still waiting for your answer on ' + s.name);
      }
      if (pastDouble(it) && !e.vp && s.assigneeId !== 'vp') {
        e.vp = S.now;
        log(r, 'ESCALATED: ' + s.name + ' is past twice its target. Escalated to the VP of Business Operations.');
        notify('vp', r, 'Escalation: ' + s.name + ' (' + pname(s.assigneeId) + ') is past twice its target');
      }
    });
  }

  /* =========================================================
   * Who has it next
   * ========================================================= */
  function waitingOn(r) {
    if (!isLive(r)) return [];
    if (r.status === 'blocked') return [{ id: 'vp', what: 'Exception decision' }];
    if (r.status === 'cleared') return [{ id: ownerOf(r), what: 'Mark ' + stageLabels(r)[3].toLowerCase() }];
    return activeItems(r).map(function (it) {
      return it.step.status === 'info' ? { id: r.requesterId, what: 'Answer ' + pname(it.step.assigneeId) + '\'s question', it: it } : { id: it.step.assigneeId, what: it.step.name, it: it };
    });
  }
  function myWork(pid) {
    var w = { decide: [], answer: [], waitingRequester: [], blocked: [], complete: [], escalated: [], ceo: [] };
    allActive().forEach(function (it) {
      if (it.step.assigneeId === pid) (it.step.status === 'info' ? w.waitingRequester : w.decide).push(it);
      if (it.step.status === 'info' && it.r.requesterId === pid) w.answer.push(it);
      if (pid === 'vp' && it.step.escalations.vp && it.step.assigneeId !== 'vp') w.escalated.push(it);
    });
    S.requests.forEach(function (r) {
      if (!isLive(r)) return;
      if (pid === 'vp' && r.status === 'blocked') w.blocked.push(r);
      if (r.status === 'cleared' && ownerOf(r) === pid) w.complete.push(r);
      if (pid === 'vp' && r.ceoEscalation && !r.ceoEscalation.outcome && (r.status === 'open' || r.status === 'blocked')) w.ceo.push(r);
    });
    var byUrgency = function (a, b) {
      if (a.r.urgent !== b.r.urgent) return a.r.urgent ? -1 : 1;
      return (a.step.dueAt || 0) - (b.step.dueAt || 0);
    };
    w.decide.sort(byUrgency); w.answer.sort(byUrgency);
    w.blocked.sort(function (a, b) { return (a.urgent === b.urgent ? 0 : a.urgent ? -1 : 1) || a.submittedAt - b.submittedAt; });
    w.count = w.decide.length + w.answer.length + w.blocked.length + w.complete.length;
    return w;
  }
  function unreadCount(pid) {
    var seen = S.readSeq[pid] || 0;
    return S.notifications.filter(function (n) { return n.toId === pid && n.seq > seen; }).length;
  }

  /* =========================================================
   * Metrics (dashboard and weekly summary)
   * ========================================================= */
  function metrics() {
    var ws = weekStartMin(S.now), live = S.requests.filter(isLive), m = { weekStart: ws };
    m.approved = live.filter(function (r) { return r.execAt != null && r.execAt >= ws && r.execAt <= S.now; });
    m.completedThisWeek = live.filter(function (r) { return r.completedAt != null && r.completedAt >= ws && r.completedAt <= S.now; });
    m.stuck = allActive().filter(isStuck);
    m.stuckByOwner = {};
    m.stuck.forEach(function (it) { var k = it.step.department; (m.stuckByOwner[k] = m.stuckByOwner[k] || []).push(it); });
    m.samples = [];
    S.requests.forEach(function (r) {
      if (r.kind === 'history' && r.recordedTurnaround != null) m.samples.push({ r: r, days: r.recordedTurnaround, src: 'log' });
      if (isLive(r) && r.execAt != null) { var wm = workingMinutesBetween(r.submittedAt, r.execAt); m.samples.push({ r: r, days: wm / 60 / 8, hours: wm / 60, src: 'app' }); }
    });
    m.avgDays = m.samples.length ? m.samples.reduce(function (a, s) { return a + s.days; }, 0) / m.samples.length : null;
    var liveS = m.samples.filter(function (s) { return s.src === 'app'; });
    m.avgLiveHours = liveS.length ? liveS.reduce(function (a, s) { return a + s.hours; }, 0) / liveS.length : null;
    m.timeToFill = S.requests.filter(function (r) { return r.timeToFillDays != null; });
    m.reviewHours = {};
    live.forEach(function (r) {
      r.reviews.concat(r.bizAuth ? [r.bizAuth] : []).forEach(function (v) {
        if (v.status === 'cleared' && v.assignedAt != null && v.decidedAt != null) (m.reviewHours[v.department] = m.reviewHours[v.department] || []).push(workingMinutesBetween(v.assignedAt, v.decidedAt) / 60);
      });
    });
    m.exceptions = S.exceptions.slice();
    m.bypasses = S.requests.filter(function (r) { return r.kind === 'bypass'; });
    m.bypassByApprover = {};
    m.bypasses.forEach(function (r) { (m.bypassByApprover[r.bypass.approvedBy] = m.bypassByApprover[r.bypass.approvedBy] || []).push(r); });
    m.bypassMonthly = m.bypasses.reduce(function (a, r) { return a + (r.cost != null ? (r.costBasis === 'monthly' ? r.cost : r.costBasis === 'annual' ? r.cost / 12 : 0) : 0); }, 0);
    m.dupSeed = S.requests.filter(function (r) { return r.duplicate && r.duplicate.resolution === 'seed'; });
    m.dupSeedExposure = m.dupSeed.reduce(function (a, r) { return a + r.cost; }, 0);
    m.dupRedirected = live.filter(function (r) { return r.duplicate && r.duplicate.resolution === 'redirected'; });
    m.dupNotDup = live.filter(function (r) { return r.duplicate && r.duplicate.resolution === 'not-duplicate'; });
    m.dupOpen = live.filter(function (r) { return r.duplicate && r.duplicate.resolution === null && (r.status === 'open' || r.status === 'blocked'); });
    m.spendVendor = 0; m.spendHire = 0; m.oneTime = 0;
    m.approved.forEach(function (r) {
      var c = ctxFor(r);
      if (r.costBasis === 'total') m.oneTime += r.cost || 0;
      else if (r.type === 'hire') m.spendHire += c.monthlyEquivalent || 0;
      else m.spendVendor += c.monthlyEquivalent || 0;
    });
    m.urgent = live.filter(function (r) { return r.urgent; });
    m.inProgress = live.filter(function (r) { return r.status === 'open' || r.status === 'blocked'; });
    m.awaitingCompletion = live.filter(function (r) { return r.status === 'cleared'; });
    return m;
  }

  /* =========================================================
   * View helpers
   * ========================================================= */
  var STATUS = {
    open: ['b-blue', 'In progress'], blocked: ['b-red', 'Blocked'], cleared: ['b-green', 'Cleared'], completed: ['b-gray', 'Completed'],
    rejected: ['b-red', 'Rejected'], closed: ['b-gray', 'Closed'], bypass: ['b-red', 'Bypass record'], intake: ['b-gray', 'Intake']
  };
  function statusBadge(r) {
    var s = STATUS[r.status] || ['b-gray', r.status], text = s[1];
    if (r.status === 'cleared') text = stageLabels(r)[2];
    if (r.status === 'completed' && isLive(r)) text = stageLabels(r)[3];
    if (r.status === 'closed' && r.duplicate && r.duplicate.resolution === 'redirected') text = 'Closed: use existing tool';
    return '<span class="badge ' + s[0] + '">' + esc(text) + '</span>';
  }
  function flags(r) {
    var out = '';
    if (r.urgent) out += ' <span class="badge b-urgent">Urgent</span>';
    if (r.duplicate && r.duplicate.resolution !== 'not-duplicate') out += ' <span class="badge b-amber">Potential duplicate</span>';
    if (r.exceptionIds && r.exceptionIds.length) out += ' <span class="badge b-purple">Exception noted</span>';
    if (r.reportingOnly) out += ' <span class="badge b-gray">Reporting only</span>';
    return out;
  }
  function canNavigate() { return me().kind !== 'ceo'; }
  function reqLink(r) { var t = '#' + r.num + ' ' + esc(r.name); return canNavigate() ? '<a href="#request/' + r.num + '">' + t + '</a>' : t; }
  function stepBadge(s) {
    var map = {
      waiting: ['b-gray', 'Not started'], pending: ['b-blue', 'In review'], info: ['b-amber', 'Waiting on requester'], cleared: ['b-green', 'Approved'],
      rejected: ['b-red', 'Rejected'], exception: ['b-purple', 'Covered by exception'], cancelled: ['b-gray', 'Cancelled'],
      'not-required': ['b-gray', 'Not required'], redirected: ['b-gray', 'Redirected to existing tool']
    };
    var m = map[s.status] || ['b-gray', s.status];
    return '<span class="badge ' + m[0] + '">' + m[1] + '</span>';
  }
  function dueChip(it) {
    if (it.step.dueAt == null) return '';
    var rem = remaining(it), target = it.r.targetHours * 60;
    var cls = rem < 0 ? 'due-over' : rem <= target * 0.25 ? 'due-soon' : 'due-ok';
    var text = rem < 0 ? 'Overdue ' + fmtDur(rem) : rem === 0 ? 'Due now' : 'Due in ' + fmtDur(rem);
    var extra = isStuck(it) ? ' <span class="badge b-stuck">Stuck</span>' : '';
    if (it.step.escalations && it.step.escalations.vp) extra += ' <span class="badge b-red">Escalated to VP</span>';
    return '<span class="due ' + cls + '" title="Due ' + esc(fmtAt(it.step.dueAt)) + ' (working hours, 9 to 5 ET)">' + text + '</span>' + extra;
  }
  function avatar(id) {
    var p = person(id); if (!p) return '';
    var ini = p.id === 'vp' ? 'VP' : p.name.split(' ').map(function (w) { return w[0]; }).join('').slice(0, 2);
    return '<span class="avatar av-' + esc(p.kind) + '" title="' + esc(plabel(id)) + '">' + esc(ini) + '</span>';
  }
  function switchBtn(id, small) {
    if (id === S.personaId) return '<span class="you-tag">That\'s you</span>';
    var first = id === 'vp' ? 'VP' : pname(id).split(' ')[0];
    return '<button class="btn btn-switch' + (small ? ' btn-small' : '') + '" data-action="switch" data-person="' + esc(id) + '" title="Demo only: see the app as ' + esc(pname(id)) + '">View as ' + esc(first) + ' <span class="demo-mini">demo</span></button>';
  }
  function waitingHtml(r, compact) {
    var w = waitingOn(r);
    if (!w.length) return compact ? '<span class="muted">Nobody</span>' : '';
    return w.map(function (x) {
      return '<div class="waiting">' + avatar(x.id) + '<div><strong>' + esc(pname(x.id)) + '</strong><div class="small muted">' + esc(x.what) + (x.it ? ' · ' + dueChip(x.it) : '') + '</div></div>' + (me().kind !== 'ceo' ? switchBtn(x.id, true) : '') + '</div>';
    }).join('');
  }
  function docLink(d) {
    return '<a href="#" class="doc" data-action="open-doc" data-doc="' + esc(d.id) + '">' + (d.kind === 'file' ? '📄 ' : '🔗 ') + esc(d.name) + '</a>' + (d.size ? ' <span class="muted small">' + Math.max(1, Math.round(d.size / 1024)) + ' KB</span>' : '');
  }
  function stageNow(r) {
    if (!isLive(r)) return r.kind === 'bypass' ? 'Bypass record' : 'Completed history';
    var L = stageLabels(r);
    if (r.status === 'blocked') return 'Blocked before stage 1';
    if (r.status === 'open') return r.bizAuth && r.bizAuth.status === 'cleared' ? '2. ' + L[1] : '1. ' + L[0];
    if (r.status === 'cleared') return '3. ' + L[2];
    if (r.status === 'completed') return '4. ' + L[3];
    return STATUS[r.status] ? STATUS[r.status][1] : r.status;
  }

  /* =========================================================
   * Header and nav
   * ========================================================= */
  function navItems() {
    var p = me(), w = myWork(p.id), unread = unreadCount(p.id);
    if (p.kind === 'ceo') return [['dashboard', 'Leadership dashboard'], ['summary', 'Weekly summary'], ['inbox', 'Inbox', unread]];
    return [['work', 'My work', w.count], ['inbox', 'Inbox', unread], ['new', 'New request'], ['requests', 'All requests'],
      ['dashboard', 'Leadership dashboard'], ['summary', 'Weekly summary'], ['notifications', 'Notification log']];
  }
  function renderHeader() {
    var groups = [
      ['Leadership', C.people.filter(function (p) { return p.kind === 'vp' || p.kind === 'ceo'; })],
      ['Reviewers', C.people.filter(function (p) { return p.kind === 'reviewer' && !p.hidden; })],
      ['Department heads', C.people.filter(function (p) { return p.kind === 'head'; })],
      ['Team members', C.people.filter(function (p) { return p.kind === 'employee'; })]
    ];
    var opts = groups.map(function (g) {
      return '<optgroup label="' + esc(g[0]) + '">' + g[1].map(function (p) {
        var n = myWork(p.id).count;
        return '<option value="' + p.id + '"' + (p.id === S.personaId ? ' selected' : '') + '>' + esc(p.name + ' · ' + p.title) + (n ? '  (' + n + ' to do)' : '') + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
    var route = currentRoute().name, p = me();
    $('topbar').innerHTML =
      '<div class="brand"><span class="logo">H&amp;P</span><div><div class="brand-name">' + esc(C.company) + '</div><div class="brand-sub">' + esc(C.appName) + '</div></div></div>' +
      '<div class="signed-in">' + avatar(p.id) + '<div><div class="si-name">' + esc(p.name) + '</div><div class="si-title">' + esc(p.id === 'vp' ? 'You' : p.title) + '</div></div></div>';
    $('demobar').innerHTML =
      '<span class="demo-tag">Demo controls</span><span class="demo-note">Not part of the real product: stand-ins for sign-in and the passage of time.</span>' +
      '<label class="ctl">View as <select id="personaSel">' + opts + '</select></label>' +
      '<div class="ctl clock">' + esc(fmtDay(S.now, true)) + ' · <strong>' + esc(fmtClock(S.now)) + ' ' + esc(C.businessHours.timezoneLabel) + '</strong>' +
      (isOpenNow() ? '' : ' <span class="badge b-gray">After hours</span>') + '</div>' +
      '<button class="btn btn-small btn-demo" data-action="advance" data-mins="60">+1 hour</button>' +
      '<button class="btn btn-small btn-demo" data-action="advance" data-mins="1440">+1 day</button>' +
      '<button class="btn btn-small btn-demo" data-action="reset">Reset demo data</button>';
    $('nav').innerHTML = navItems().map(function (n) {
      return '<a href="#' + n[0] + '" class="' + (route === n[0] ? 'active' : '') + '">' + esc(n[1]) + (n[2] ? ' <span class="count">' + n[2] + '</span>' : '') + '</a>';
    }).join('');
  }

  /* =========================================================
   * View: My work
   * ========================================================= */
  function renderWork() {
    var p = me(), w = myWork(p.id);
    var html = '<div class="page-head"><h1>' + avatar(p.id) + ' My work: ' + esc(p.name) + ' <span class="muted h-sub">' + esc(p.id === 'vp' ? '(you)' : p.title) + '</span></h1>' +
      '<p class="muted">Urgent first, then by due time. Targets: ' + C.targets.standardHours + ' working hours per step (3 business days), ' + C.targets.urgentHours + ' for urgent. Business hours 9 to 5 ET.</p></div>';
    var sections = 0;
    function section(title, sub, body) { sections++; html += '<h2 class="section">' + title + (sub ? ' <span class="muted small">' + sub + '</span>' : '') + '</h2>' + body; }

    if (w.decide.length) section('Needs your decision', plural(w.decide.length, 'item'), w.decide.map(function (it) { return taskCard(it, true); }).join(''));
    if (w.answer.length) section('Reviewers need an answer from you', plural(w.answer.length, 'question'), w.answer.map(function (it) { return taskCard(it, true); }).join(''));
    if (w.blocked.length) section('Blocked: exception decision needed', '', w.blocked.map(blockedCard).join(''));
    if (w.complete.length) section('Cleared: mark done when it actually happens', '', w.complete.map(function (r) {
      return '<div class="card task"><div class="task-head">' + reqLink(r) + flags(r) + ' ' + statusBadge(r) + '</div>' +
        '<p class="small muted">Cleared ' + esc(fmtAt(r.execAt)) + ' · ' + esc(costText(r.cost, r.costBasis)) + '</p>' +
        '<button class="btn btn-primary btn-small" data-action="complete" data-num="' + r.num + '">Mark ' + esc(stageLabels(r)[3].toLowerCase()) + '</button></div>';
    }).join(''));
    if (w.waitingRequester.length) section('Waiting on the requester', 'you asked a question; the clock keeps running', '<div class="card">' + w.waitingRequester.map(function (it) {
      return '<div class="row-line">' + reqLink(it.r) + ' · ' + esc(it.step.name) + ' · waiting on ' + esc(pname(it.r.requesterId)) + ' · ' + dueChip(it) + '</div>';
    }).join('') + '</div>');
    if (w.escalated.length) section('Escalated to you', 'past twice the target', '<div class="card">' + w.escalated.map(function (it) {
      return '<div class="row-line">' + reqLink(it.r) + flags(it.r) + ' · ' + esc(it.step.name) + ' · ' + avatar(it.step.assigneeId) + ' ' + esc(pname(it.step.assigneeId)) + ' · ' + dueChip(it) + ' <a class="btn btn-small btn-primary" href="#request/' + it.r.num + '">Decide: reassign, exception or reject</a> ' + switchBtn(it.step.assigneeId, true) + '</div>';
    }).join('') + '</div>');
    if (w.ceo.length) section('Escalated to the CEO, outcome not yet recorded', '', '<div class="card">' + w.ceo.map(function (r) {
      return '<div class="row-line">' + reqLink(r) + ': "' + esc(r.ceoEscalation.note) + '" <span class="muted">(' + esc(fmtAt(r.ceoEscalation.at)) + ')</span></div>';
    }).join('') + '</div>');

    if (!sections) html += '<div class="card empty">Nothing needs you right now. ' + suggestOthers() + '</div>';

    var mine = S.requests.filter(function (r) { return isLive(r) && r.requesterId === p.id; });
    if (p.kind === 'head') {
      var dept = S.requests.filter(function (r) { return isLive(r) && r.department === p.department && r.requesterId !== p.id; });
      if (dept.length) html += '<h2 class="section">' + esc(p.department) + ' team requests</h2>' + requestsTable(dept.slice().reverse());
    }
    if (mine.length || p.kind !== 'reviewer') html += '<h2 class="section">Requests I submitted</h2>' + (mine.length ? requestsTable(mine.slice().reverse()) : '<div class="card empty">None yet. <a href="#new">Submit a request</a>.</div>');
    return html;
  }
  function suggestOthers() {
    var busy = C.people.filter(function (p) { return p.id !== S.personaId && !p.hidden && myWork(p.id).count; });
    if (!busy.length) return '';
    return '<div class="suggest">People with work waiting: ' + busy.map(function (p) { return switchBtn(p.id, true); }).join(' ') + '</div>';
  }

  function blockedCard(r) {
    return '<div class="card task task-blocked"><div class="task-head">' + reqLink(r) + flags(r) + ' ' + statusBadge(r) + '</div>' +
      '<p class="small">' + r.blocks.map(function (id) { var b = blockCfg(id); return '<strong>' + esc(b.policy) + '.</strong> ' + esc(b.message); }).join(' ') + '</p>' +
      briefMini(r) + '<a class="btn btn-small btn-primary" href="#request/' + r.num + '">Open to record an exception, escalate or decline</a></div>';
  }

  function briefMini(r) {
    var bits = [];
    if (r.type === 'vendor') {
      bits.push(['Use', r.answers.purpose], ['Users', r.answers.users], ['Plan', (r.answers.plan || '') + ', ' + costText(r.cost, r.costBasis)]);
    } else {
      bits.push(['Work', r.answers.duties], ['Location', r.location], ['Revenue role', r.revenueGenerating ? 'Yes' : 'No']);
      if (r.salary) bits.push(['Salary range (People)', money(r.salary.low) + ' to ' + money(r.salary.high) + (r.salary.basis === 'annual' ? '/yr' : ' total')]);
      else if (r.answers.estimate && r.answers.estimate.high) bits.push(['Estimate (requester)', money(r.answers.estimate.low) + ' to ' + money(r.answers.estimate.high) + (r.answers.estimate.basis === 'annual' ? '/yr' : ' total')]);
    }
    bits.push(['Requester', pname(r.requesterId) + ', ' + r.department]);
    return '<dl class="mini">' + bits.map(function (b) { return '<div><dt>' + esc(b[0]) + '</dt><dd>' + esc(b[1] || '') + '</dd></div>'; }).join('') + '</dl>' +
      (r.urgent ? '<p class="small urgent-line"><strong>Urgent:</strong> ' + esc(r.urgentReason) + '</p>' : '');
  }

  /* ---------- the task card (used in My work and in request detail) ---------- */
  function taskCard(it, withBrief) {
    var r = it.r, s = it.step, key = r.num + '-' + s.id, mineToDecide = s.assigneeId === S.personaId && s.status === 'pending';
    var mineToAnswer = s.status === 'info' && r.requesterId === S.personaId;
    var rule = s.ruleId ? ruleById(s.ruleId) : null;
    var html = '<div class="card task' + (r.urgent ? ' task-urgent' : '') + (isStuck(it) ? ' task-stuck' : '') + '">' +
      '<div class="task-head">' + (withBrief ? reqLink(r) + flags(r) + ' <span class="sep">›</span> ' : '') + '<strong>' + esc(s.name) + '</strong> ' + stepBadge(s) +
      '<span class="right">' + avatar(s.assigneeId) + ' ' + dueChip(it) + '</span></div>';
    if (rule) html += '<p class="small muted">' + esc(rule.task || '') + ' <em>' + esc(s.policy) + '</em></p>';
    else html += '<p class="small muted">Is this spend or hire justified? Recording it authorizes the request only. It is not permission to execute.</p>';
    if (withBrief) html += briefMini(r) + docsLine(r);

    // duplicate panel for Operations
    if (rule && rule.showsDuplicates && r.duplicate && r.duplicate.resolution === null) {
      html += '<div class="notice n-amber"><strong>Potential duplicate: similar to what we already pay for</strong><ul>' +
        r.duplicate.matches.map(function (m) { return '<li>' + esc(m.label) + (canNavigate() ? ' · <a href="#request/' + m.num + '">view #' + m.num + '</a>' : '') + '</li>'; }).join('') + '</ul>' +
        (mineToDecide ? '<span class="small">Redirect the requester to the existing tool, or approve below if it is genuinely different.</span>' : '') + '</div>';
    }
    // salary
    if (rule && rule.setsSalary) {
      if (r.salary) html += '<p class="small"><strong>Confirmed range:</strong> ' + money(r.salary.low) + ' to ' + money(r.salary.high) + (r.salary.basis === 'annual' ? ' a year' : ' total') + '</p>';
      else if (mineToDecide) {
        var est = r.answers.estimate || {};
        var basis = est.basis || (r.subtype === 'contractor' ? 'total' : 'annual');
        html += '<div class="salary-form"><strong>Confirm or set the salary range</strong>' + (est.high ? ' <span class="muted small">Requester estimated ' + money(est.low) + ' to ' + money(est.high) + '</span>' : ' <span class="muted small">Requester gave no estimate</span>') +
          '<div class="inline-fields"><input type="number" min="0" id="sal-low-' + key + '" placeholder="Low" value="' + esc(est.low || '') + '"><span>to</span><input type="number" min="0" id="sal-high-' + key + '" placeholder="High" value="' + esc(est.high || '') + '">' +
          '<select id="sal-basis-' + key + '"><option value="annual"' + (basis === 'annual' ? ' selected' : '') + '>a year</option><option value="total"' + (basis === 'total' ? ' selected' : '') + '>total</option></select></div></div>';
      }
    }
    // checklist
    if (s.checklist && s.checklist.length) {
      html += '<div class="checklist"><div class="small muted">Policy steps (all required, same for permanent and contractor)</div>' + s.checklist.map(function (c, i) {
        return '<div class="check-row"><label class="check"><input type="checkbox" data-action="check" data-num="' + r.num + '" data-step="' + s.id + '" data-idx="' + i + '"' + (c.done ? ' checked' : '') + (mineToDecide ? '' : ' disabled') + '> ' + esc(c.label) + '</label>' +
          (c.done ? '<span class="small muted">' + esc(fmtAt(c.at)) + (c.note ? ' · ' + esc(c.note) : '') + '</span>' : (mineToDecide ? '<input class="check-note" id="note-' + key + '-' + i + '" placeholder="Note or link (optional)">' : '')) + '</div>';
      }).join('') + '</div>';
    }
    // thread
    html += threadHtml(r, s);

    if (mineToDecide) {
      var ok = canApprove(r, s), salaryStep = rule && rule.setsSalary && !r.salary;
      var dup = rule && rule.showsDuplicates && r.duplicate && r.duplicate.resolution === null;
      html += '<div class="decision"><textarea id="c-' + key + '" rows="2" placeholder="Comment or question (required to reject or request info)"></textarea><div class="btn-row">' +
        (salaryStep ? '<button class="btn btn-primary btn-small" data-action="salary" data-num="' + r.num + '" data-step="' + s.id + '">Set range and approve</button>'
          : '<button class="btn btn-primary btn-small" data-action="decide" data-decision="approve" data-num="' + r.num + '" data-step="' + s.id + '"' + (ok.ok ? '' : ' disabled title="' + esc(ok.why) + '"') + '>' + (dup ? 'Approve: not a duplicate' : 'Approve') + '</button>') +
        (dup ? '<button class="btn btn-small" data-action="redirect" data-num="' + r.num + '" data-step="' + s.id + '">Redirect to existing tool</button>' : '') +
        '<button class="btn btn-small" data-action="decide" data-decision="info" data-num="' + r.num + '" data-step="' + s.id + '">Request info</button>' +
        '<button class="btn btn-small btn-ghost" data-action="decide" data-decision="comment" data-num="' + r.num + '" data-step="' + s.id + '">Comment</button>' +
        '<button class="btn btn-danger btn-small" data-action="decide" data-decision="reject" data-num="' + r.num + '" data-step="' + s.id + '">Reject</button>' +
        '</div>' + (!ok.ok && !salaryStep ? '<p class="small warn-text">' + esc(ok.why) + '.</p>' : '') + '</div>';
      if (s.kind === 'biz' && s.assigneeId === 'vp' && !r.ceoEscalation) {
        html += '<div class="inline-form"><input id="ceoNote-' + r.num + '" placeholder="Note to the CEO (required)"><button class="btn btn-small btn-ghost" data-action="escalate-ceo" data-num="' + r.num + '">Escalate to CEO</button></div>';
      }
      if (s.kind === 'biz' && r.ceoEscalation && !r.ceoEscalation.outcome) html += '<div class="notice n-purple small">Escalated to the CEO ' + esc(fmtAt(r.ceoEscalation.at)) + ': "' + esc(r.ceoEscalation.note) + '". Record the outcome with Approve or Reject.</div>';
    } else if (mineToAnswer) {
      html += '<div class="answer"><div class="notice n-amber"><strong>' + esc(pname(s.assigneeId)) + ' asked:</strong> ' + esc(s.infoQuestion) + '</div>' +
        '<textarea id="ans-' + key + '" rows="2" placeholder="Your answer (required)"></textarea>' +
        '<div class="inline-fields"><input id="ans-link-' + key + '" placeholder="Link (optional) https://"><label class="file-btn">Attach file<input type="file" data-file-key="ans-' + key + '"></label><span id="fname-ans-' + key + '" class="small muted">' + fileLabel('ans-' + key) + '</span></div>' +
        '<button class="btn btn-primary btn-small" data-action="respond" data-num="' + r.num + '" data-step="' + s.id + '">Send answer</button></div>';
    } else if (s.status === 'info') {
      html += '<p class="small muted">Waiting on ' + esc(pname(r.requesterId)) + ' to answer. ' + (me().kind !== 'ceo' ? switchBtn(r.requesterId, true) : '') + '</p>';
    } else if (s.status === 'pending' && me().kind !== 'ceo') {
      html += '<p class="small muted">Assigned to ' + esc(pname(s.assigneeId)) + '. ' + switchBtn(s.assigneeId, true) + '</p>';
    }
    if (withBrief && canNavigate()) html += '<a class="small" href="#request/' + r.num + '">Open full request →</a>';
    return html + '</div>';
  }
  function docsLine(r) {
    if (!r.docs.length) return '';
    return '<div class="docs-line small"><strong>Documents:</strong> ' + r.docs.map(docLink).join(' · ') + '</div>';
  }
  function threadHtml(r, s) {
    if (!s.thread || !s.thread.length) return '';
    var label = { approve: 'Approved', reject: 'Rejected', info: 'Asked', reply: 'Answered', comment: 'Commented', redirect: 'Redirected' };
    return '<div class="thread">' + s.thread.map(function (t) {
      var docs = (t.docIds || []).map(function (id) { var d = r.docs.filter(function (x) { return x.id === id; })[0]; return d ? docLink(d) : ''; }).join(' ');
      return '<div class="msg msg-' + esc(t.kind) + '">' + avatar(t.by) + '<div><div class="small"><strong>' + esc(pname(t.by)) + '</strong> <span class="muted">' + esc(label[t.kind] || '') + ' · ' + esc(fmtAt(t.at)) + '</span></div>' +
        (t.text ? '<div>' + esc(t.text) + '</div>' : '') + (docs ? '<div class="small">' + docs + '</div>' : '') + '</div></div>';
    }).join('') + '</div>';
  }
  function fileLabel(k) { return pendingFiles[k] ? '📄 ' + esc(pendingFiles[k].name) : ''; }

  /* =========================================================
   * View: Inbox and notification log
   * ========================================================= */
  function notifRow(n, showTo) {
    var r = req(n.num);
    return '<tr' + (n.unread ? ' class="unread"' : '') + '><td class="nowrap small">' + esc(fmtAt(n.at)) + '</td>' +
      (showTo ? '<td>' + avatar(n.toId) + ' ' + esc(pname(n.toId)) + '</td>' : '') +
      '<td>' + (r ? reqLink(r) : '#' + n.num) + '</td><td>' + (n.message.indexOf('To do:') === 0 ? '<span class="badge b-blue">To do</span> ' + esc(n.message.slice(7)) : esc(n.message)) + '</td></tr>';
  }
  function renderInbox() {
    var p = me(), seen = S.readSeq[p.id] || 0;
    var list = S.notifications.filter(function (n) { return n.toId === p.id; }).slice().reverse()
      .map(function (n) { return Object.assign({ unread: n.seq > seen }, n); });
    if (S.notifications.length) S.readSeq[p.id] = S.nextSeq - 1;
    save();
    return '<div class="page-head"><h1>' + avatar(p.id) + ' Inbox: ' + esc(p.name) + '</h1><p class="muted">Messages this app would send you. Nothing is actually sent: in production these would go to Slack, email or ClickUp.</p></div>' +
      '<div class="card">' + (list.length ? '<table class="tbl"><thead><tr><th>When</th><th>Request</th><th>Message</th></tr></thead><tbody>' + list.map(function (n) { return notifRow(n, false); }).join('') + '</tbody></table>' : '<p class="muted">No messages.</p>') + '</div>';
  }
  function renderNotifications() {
    var list = S.notifications.slice().reverse();
    return '<div class="page-head"><h1>Notification log</h1><p class="muted">Every routing, approval, rejection, escalation and completion, for everyone. Nothing is sent outside this app.</p></div>' +
      '<div class="card">' + (list.length ? '<table class="tbl"><thead><tr><th>When</th><th>To</th><th>Request</th><th>Message</th></tr></thead><tbody>' + list.map(function (n) { return notifRow(n, true); }).join('') + '</tbody></table>' : '<p class="muted">No notifications yet.</p>') + '</div>';
  }

  /* =========================================================
   * View: New request
   * ========================================================= */
  function enabledTypes() { return Object.keys(C.requestTypes).filter(function (k) { return C.requestTypes[k].enabled && C.intake[k]; }); }
  function requesters() { return C.people.filter(function (p) { return p.kind === 'ceo' || p.kind === 'head' || p.kind === 'employee'; }); }

  function renderNew() {
    var p = me(), isReq = requesters().some(function (x) { return x.id === p.id; });
    var reqId = isReq ? p.id : requesters()[0].id;
    var type = S.formType || 'vendor';
    var people = requesters().map(function (x) { return '<option value="' + x.id + '"' + (x.id === reqId ? ' selected' : '') + '>' + esc(x.name + ' · ' + x.title) + '</option>'; }).join('');
    var defDept = person(reqId).department;
    var depts = C.businessDepartments.map(function (d) { return '<option' + (d === defDept ? ' selected' : '') + '>' + esc(d) + '</option>'; }).join('');
    var types = enabledTypes().map(function (k) { return '<option value="' + k + '"' + (k === type ? ' selected' : '') + '>' + esc(C.requestTypes[k].label) + '</option>'; }).join('');
    var demos = C.demoScenarios.map(function (d) { return '<button type="button" class="btn btn-small btn-ghost" data-action="prefill" data-id="' + d.id + '">' + esc(d.label) + '</button>'; }).join(' ');
    var result = S.lastResultNum ? submitResult(req(S.lastResultNum)) : '';
    return '<div class="page-head"><h1>New request</h1><p class="muted">Answer the questions below once. Your reviewers get everything they need, so nobody has to chase you.</p></div>' + result +
      '<div class="grid-form"><form id="reqForm" class="card" autocomplete="off" novalidate>' +
      '<div class="demo-row"><span class="muted small">Demo prefill:</span> ' + demos + '</div>' +
      '<div class="form-grid">' +
      fieldWrap('Requester', '<select name="requesterId">' + people + '</select>') +
      fieldWrap('Department paying for it', '<select name="department">' + depts + '</select>') +
      fieldWrap('What do you need?', '<select name="type">' + types + '</select>') +
      '</div><div id="intakeFields">' + intakeFieldsHtml(type) + '</div>' +
      '<div class="urgent-box"><label class="check"><input type="checkbox" name="urgent"> Urgent: a senior leader needs this fast</label>' +
      '<div data-f="urgentReason" class="hidden">' + fieldWrap('Why is it urgent?', '<textarea name="urgentReason" rows="2"></textarea>', 'Same reviews, nothing skipped. Every step gets an 8 working hour target and goes to the top of every queue.') + '</div></div>' +
      '<div class="form-actions"><button class="btn btn-primary" type="submit" id="submitBtn">Submit request</button> <span id="submitHint" class="small muted"></span></div>' +
      '</form><div class="card side" id="preview"></div></div>';
  }
  function fieldWrap(label, control, help, key, req) {
    return '<div class="field"' + (key ? ' data-q="' + key + '"' : '') + '><span class="flabel">' + esc(label) + (req ? ' <em class="req">*</em>' : '') + '</span>' + control +
      (help ? '<small class="help">' + esc(help) + '</small>' : '') + (key ? '<small class="field-err" id="err-' + key + '"></small>' : '') + '</div>';
  }
  function intakeFieldsHtml(type) {
    return '<div class="form-grid">' + intakeFor(type).map(function (q) {
      var k = q.key, ph = q.placeholder ? ' placeholder="' + esc(q.placeholder) + '"' : '', ctl, wide = false;
      switch (q.type) {
        case 'textarea': ctl = '<textarea name="' + k + '" rows="3"' + ph + '></textarea>'; wide = true; break;
        case 'url': ctl = '<input name="' + k + '" type="url"' + ph + '>'; break;
        case 'date': ctl = '<input name="' + k + '" type="date">'; break;
        case 'yesno': ctl = '<select name="' + k + '"><option value="">Choose</option><option value="yes">Yes</option><option value="no">No</option></select>'; break;
        case 'select': ctl = '<select name="' + k + '"><option value="">Choose</option>' + q.options.map(function (o) { var v = Array.isArray(o) ? o[0] : o, l = Array.isArray(o) ? o[1] : o; return '<option value="' + esc(v) + '">' + esc(l) + '</option>'; }).join('') + '</select>'; break;
        case 'price': ctl = '<div class="inline-fields"><span>$</span><input name="' + k + '_amount" type="number" min="0" placeholder="0"><select name="' + k + '_basis"><option value="monthly">per month</option><option value="annual">per year</option></select></div>'; break;
        case 'range': ctl = '<div class="inline-fields"><span>$</span><input name="' + k + '_low" type="number" min="0" placeholder="Low"><span>to</span><input name="' + k + '_high" type="number" min="0" placeholder="High"><select name="' + k + '_basis"><option value="annual">a year</option><option value="total">total</option></select></div>'; break;
        case 'doc': ctl = '<div class="inline-fields"><input name="' + k + '_link" type="url" placeholder="https:// link"><span>or</span><label class="file-btn">Attach file<input type="file" data-file-key="form-' + k + '"></label></div><span id="fname-form-' + k + '" class="small muted">' + fileLabel('form-' + k) + '</span>'; wide = true; break;
        default: ctl = '<input name="' + k + '"' + ph + '>';
      }
      return '<div class="' + (wide ? 'span-2' : '') + '">' + fieldWrap(q.label, ctl, q.help, k, q.required) + '</div>';
    }).join('') + '</div>';
  }
  function readForm() {
    var f = $('reqForm'); if (!f) return null;
    var type = f.type.value, out = { requesterId: f.requesterId.value, department: f.department.value, type: type, urgent: f.urgent.checked, urgentReason: f.urgentReason.value.trim() };
    intakeFor(type).forEach(function (q) {
      var k = q.key, el = f.elements;
      switch (q.type) {
        case 'price': out[k] = { amount: Number(el[k + '_amount'].value) || 0, basis: el[k + '_basis'].value }; break;
        case 'range': out[k] = { low: Number(el[k + '_low'].value) || 0, high: Number(el[k + '_high'].value) || 0, basis: el[k + '_basis'].value }; break;
        case 'doc': out[k] = { link: el[k + '_link'].value.trim(), file: pendingFiles['form-' + k] || null }; break;
        case 'yesno': out[k] = el[k].value === '' ? '' : el[k].value === 'yes'; break;
        default: out[k] = (el[k].value || '').trim();
      }
    });
    if (type === 'hire') { out.location = out.location || null; out.revenueGenerating = out.revenueGenerating === '' ? null : out.revenueGenerating; }
    if (out.estimate && !out.estimate.low && !out.estimate.high) out.estimate = null;
    return out;
  }
  function validate(f) {
    var res = intakeFor(f.type).map(function (q) { return { q: q, err: checkField(q, f[q.key]) }; });
    if (f.urgent) res.push({ q: { key: 'urgentReason', label: 'Why it is urgent', neededBy: 'Everyone' }, err: checkField({ type: 'textarea', required: true, minWords: 4 }, f.urgentReason) });
    return res;
  }
  function updateForm() {
    var f = readForm(); if (!f) return;
    $('reqForm').querySelector('[data-f="urgentReason"]').classList.toggle('hidden', !f.urgent);
    var res = validate(f), touched = $('reqForm').dataset.touched || '';
    res.forEach(function (x) { var e = $('err-' + x.q.key); if (e) e.textContent = touched.indexOf('|' + x.q.key + '|') >= 0 || $('reqForm').dataset.tried ? (x.err || '') : ''; });
    var missing = res.filter(function (x) { return x.err; }).length;
    $('submitBtn').disabled = missing > 0;
    $('submitHint').textContent = missing ? plural(missing, 'answer') + ' still needed' : 'Ready to submit';
    renderPreview(f, res);
  }
  function renderPreview(f, res) {
    var draft = { num: -1, kind: 'draft', type: f.type, subtype: f.subtype || null, name: f.name, requesterId: f.requesterId, department: f.department,
      answers: f, location: f.location || null, revenueGenerating: f.revenueGenerating === '' ? null : f.revenueGenerating, docs: [] };
    refreshCost(draft);
    var dups = typeCfg(draft).duplicateCheck && f.name ? findDuplicates(draft) : [];
    if (dups.length) draft.duplicate = { matches: dups, resolution: null };
    var a = businessApprover(draft), plan = planRules(draft), blocks = draft.revenueGenerating === null ? [] : matchBlocks(draft), labels = stageLabels(draft);
    var groups = {};
    res.forEach(function (x) { if (x.q.neededBy) (groups[x.q.neededBy] = groups[x.q.neededBy] || []).push(x); });
    var need = Object.keys(groups).map(function (g) {
      return '<div class="need-group"><div class="need-title">' + esc(g) + '</div>' + groups[g].map(function (x) {
        return '<div class="need ' + (x.err ? 'need-missing' : 'need-ok') + '">' + (x.err ? '○' : '✓') + ' ' + esc(x.q.label) + '</div>';
      }).join('') + '</div>';
    }).join('');
    var phases = {};
    plan.forEach(function (x) { (phases[x.rule.phase || 1] = phases[x.rule.phase || 1] || []).push(x); });
    var target = f.urgent ? C.targets.urgentHours : C.targets.standardHours;
    $('preview').innerHTML = '<h2>What your reviewers need</h2>' + need +
      '<h2 class="mt">Where it will go</h2>' +
      (blocks.length ? '<div class="notice n-red small"><strong>Will be blocked:</strong> ' + blocks.map(function (b) { return esc(b.policy); }).join(', ') + '. It goes to the VP of Business Operations for an exception decision first.</div>' : '') +
      '<ol class="route">' +
      '<li><strong>' + esc(labels[0]) + '</strong><div class="route-who">' + avatar(a.id) + ' ' + esc(pname(a.id)) + '</div><div class="small muted">' + esc(a.reason) + '</div></li>' +
      '<li><strong>' + esc(labels[1]) + '</strong>' + (plan.length ? Object.keys(phases).sort().map(function (ph) {
        var first = ph === Object.keys(phases).sort()[0];
      return '<div class="phase"><span class="small muted">' + (phases[ph].length > 1 ? (first ? 'At the same time:' : 'Then, at the same time:') : (first ? '' : 'Then:')) + '</span>' + phases[ph].map(function (x) {
          return '<div class="route-who">' + avatar(deptOwner(x.rule.department)) + ' ' + esc(x.rule.review) + ' <span class="muted small">(' + esc(pname(deptOwner(x.rule.department))) + ', ' + esc(x.rule.department) + ')' + (x.result === null ? ', if the confirmed cost needs it' : '') + '</span></div>';
        }).join('') + '</div>';
      }).join('') : ' <span class="muted small">none required</span>') + '</li>' +
      '<li><strong>' + esc(labels[2]) + '</strong><div class="small muted">Automatic once every step above clears.</div></li>' +
      '<li><strong>' + esc(labels[3]) + '</strong><div class="small muted">Marked by ' + esc(pname(ownerOf(draft))) + '.</div></li></ol>' +
      '<p class="small">Each step has <strong>' + target + ' working hours</strong>' + (f.urgent ? ' (urgent). Nothing is skipped.' : ' (3 business days).') + '</p>' +
      '<p class="small muted">Rules come from data.js. Nothing here is decided by AI.</p>';
  }
  function submitResult(r) {
    if (!r) return '';
    var w = waitingOn(r), body;
    if (r.status === 'blocked') body = '<div class="notice n-red small"><strong>Blocked:</strong> ' + r.blocks.map(function (id) { return esc(blockCfg(id).policy); }).join(', ') + '. Sent to the VP of Business Operations for an exception decision.</div>';
    else body = '';
    return '<div class="card result"><div class="result-head"><h2>Submitted ' + reqLink(r) + '</h2>' + statusBadge(r) + flags(r) +
      '<button class="btn btn-small btn-ghost right" data-action="dismiss-result">Dismiss</button></div>' + body +
      '<div class="small muted">Waiting on:</div>' + waitingHtml(r) + '</div>';
  }
  function prefill(id) {
    var d = C.demoScenarios.filter(function (x) { return x.id === Number(id); })[0], v = d.values, f = $('reqForm');
    S.formType = v.type;
    pendingFiles = {};
    f.type.value = v.type;
    $('intakeFields').innerHTML = intakeFieldsHtml(v.type);
    f.requesterId.value = d.requesterId;
    f.department.value = v.department;
    var el = f.elements;
    intakeFor(v.type).forEach(function (q) {
      var k = q.key, val = v[k];
      if (val == null) return;
      if (q.type === 'price') { el[k + '_amount'].value = val.amount; el[k + '_basis'].value = val.basis; }
      else if (q.type === 'range') { el[k + '_low'].value = val.low; el[k + '_high'].value = val.high; el[k + '_basis'].value = val.basis; }
      else if (q.type === 'doc') { el[k + '_link'].value = val.link || ''; }
      else if (q.type === 'yesno') { el[k].value = val ? 'yes' : 'no'; }
      else el[k].value = val;
    });
    f.urgent.checked = !!v.urgent;
    f.urgentReason.value = v.urgentReason || '';
    f.dataset.tried = '1';
    updateForm();
  }
  function onSubmit(e) {
    e.preventDefault();
    var f = readForm(), res = validate(f);
    $('reqForm').dataset.tried = '1';
    if (res.some(function (x) { return x.err; })) { updateForm(); flash('Some answers are still needed'); return; }
    var r = submitRequest(f);
    pendingFiles = {};
    S.lastResultNum = r.num;
    save(); render(); window.scrollTo(0, 0);
  }

  /* =========================================================
   * View: All requests
   * ========================================================= */
  function requestsTable(list) {
    if (!list.length) return '<div class="card empty">None.</div>';
    return '<div class="card flush"><table class="tbl"><thead><tr><th>Request</th><th>Type</th><th>Cost</th><th>Stage</th><th>Waiting on</th><th></th></tr></thead><tbody>' +
      list.map(function (r) {
        var w = waitingOn(r), mine = w.some(function (x) { return x.id === S.personaId; });
        return '<tr><td>' + reqLink(r) + flags(r) + '<div class="small muted">' + (r.requesterId ? esc(pname(r.requesterId)) + ' · ' : '') + esc(r.department) + ' · ' + esc(fmtDay(r.submittedAt)) + '</div></td>' +
          '<td>' + esc(r.typeLabel) + '</td><td class="nowrap">' + esc(costText(r.cost, r.costBasis)) + '</td>' +
          '<td>' + statusBadge(r) + '<div class="small muted">' + esc(stageNow(r)) + '</div></td>' +
          '<td>' + (w.length ? w.map(function (x) { return '<div class="wo">' + avatar(x.id) + ' <span>' + esc(pname(x.id)) + '<span class="small muted"> · ' + esc(x.what) + '</span>' + (x.it ? '<br>' + dueChip(x.it) : '') + '</span></div>'; }).join('') : '<span class="muted small">Nobody</span>') + '</td>' +
          '<td class="nowrap">' + (mine ? '<a class="btn btn-primary btn-small" href="#request/' + r.num + '">Act</a>' : w.length && me().kind !== 'ceo' ? switchBtn(w[0].id, true) + ' ' : '') + (!mine && canNavigate() ? '<a class="btn btn-small btn-ghost" href="#request/' + r.num + '">View</a>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function renderRequests() {
    var live = S.requests.filter(isLive).slice().reverse();
    var active = live.filter(function (r) { return r.status === 'open' || r.status === 'blocked' || r.status === 'cleared'; });
    var closed = live.filter(function (r) { return active.indexOf(r) < 0; });
    var seed = S.requests.filter(function (r) { return !isLive(r); });
    return '<div class="page-head"><h1>All requests</h1><p class="muted"><strong>Act</strong> means the next step is yours. Otherwise switch to whoever has it.</p></div>' +
      '<h2 class="section">In progress</h2>' + requestsTable(active) +
      (closed.length ? '<h2 class="section">Done, rejected or closed</h2>' + requestsTable(closed) : '') +
      '<h2 class="section">Request log, from the material</h2><p class="muted small">Compliant entries load as completed history. Noncompliant entries load as bypass records, recorded after the fact.</p>' + requestsTable(seed);
  }

  /* =========================================================
   * View: Request detail
   * ========================================================= */
  function renderDetail(num) {
    var r = req(num);
    if (!r) return '<div class="card empty">Request not found.</div>';
    var html = '<div class="page-head"><a href="#requests" class="small">← All requests</a><h1>#' + r.num + ' ' + esc(r.name) + ' ' + statusBadge(r) + flags(r) + '</h1>' +
      '<p class="muted">' + esc(r.typeLabel) + ' · ' + esc(costText(r.cost, r.costBasis)) + ' · ' + esc(r.department) + (r.requesterId ? ' · requested by ' + esc(plabel(r.requesterId)) + ' · ' + esc(fmtAt(r.submittedAt)) : '') + '</p></div>';

    if (!isLive(r)) return html + seedDetail(r);

    var w = waitingOn(r);
    html += '<div class="grid-detail"><div>';
    html += tracker(r);
    if (w.length) html += '<div class="card"><h2>Waiting on</h2>' + waitingHtml(r) + '</div>';
    if (r.status === 'cleared' && ownerOf(r) === S.personaId) html += '<div class="card"><button class="btn btn-primary" data-action="complete" data-num="' + r.num + '">Mark ' + esc(stageLabels(r)[3].toLowerCase()) + '</button> <span class="small muted">Only once it has actually happened.</span></div>';
    if (r.status === 'blocked') html += blockedPanel(r);

    html += '<h2 class="section">Steps</h2>';
    if (r.bizAuth) html += r.bizAuth.status === 'pending' || r.bizAuth.status === 'info' ? taskCard({ r: r, step: r.bizAuth }, false) : stepSummary(r, r.bizAuth);
    var phases = {};
    r.reviews.forEach(function (v) { (phases[v.phase] = phases[v.phase] || []).push(v); });
    Object.keys(phases).sort().forEach(function (ph) {
      html += '<div class="phase-label">Phase ' + ph + (phases[ph].length > 1 ? ': at the same time' : '') + '</div>';
      phases[ph].forEach(function (v) { html += v.status === 'pending' || v.status === 'info' ? taskCard({ r: r, step: v }, false) : stepSummary(r, v); });
    });
    if (S.personaId === 'vp' && (r.status === 'open' || r.status === 'blocked')) html += vpTools(r);
    html += '</div><div>';
    html += '<div class="card"><h2>Request brief</h2>' + briefFull(r) + '</div>';
    var exs = S.exceptions.filter(function (x) { return x.requestNum === r.num; });
    if (exs.length) html += '<div class="card"><h2>Documented exceptions</h2>' + exs.map(function (x) {
      return '<div class="exc"><strong>' + esc(x.id) + '</strong> covers ' + esc(x.coversLabel) + '<div class="small">' + esc(x.reason) + '</div><div class="small muted">' + esc(x.authorizedBy) + ' · ' + esc(fmtAt(x.at)) + '</div></div>';
    }).join('') + '</div>';
    html += '<div class="card"><h2>Timeline</h2><ol class="timeline">' + r.timeline.slice().reverse().map(function (t) { return '<li><span class="when">' + esc(fmtAt(t.at)) + '</span>' + esc(t.text) + '</li>'; }).join('') + '</ol></div>';
    var notes = S.notifications.filter(function (n) { return n.num === r.num; }).slice().reverse();
    html += '<div class="card"><h2>Notifications sent</h2>' + (notes.length ? '<ul class="notif-list">' + notes.map(function (n) { return '<li><span class="when">' + esc(fmtAt(n.at)) + '</span><strong>To ' + esc(pname(n.toId)) + ':</strong> ' + esc(n.message) + '</li>'; }).join('') + '</ul>' : '<p class="muted">None.</p>') + '</div>';
    return html + '</div></div>';
  }
  function stepSummary(r, s) {
    var who = s.decidedBy || s.assigneeId;
    return '<div class="card step-done"><div class="task-head"><strong>' + esc(s.name) + '</strong> ' + stepBadge(s) + '<span class="right small muted">' + avatar(who) + ' ' + esc(pname(who)) + (s.decidedAt ? ' · ' + esc(fmtAt(s.decidedAt)) : '') + '</span></div>' +
      (s.policy ? '<p class="small muted">' + esc(s.policy) + (s.conditional && s.status === 'waiting' ? ' · checked again when this phase starts' : '') + '</p>' : '') +
      (s.checklist && s.checklist.some(function (c) { return c.done; }) ? '<ul class="mini-check">' + s.checklist.map(function (c) { return '<li class="' + (c.done ? 'done' : '') + '">' + (c.done ? '✓ ' : '○ ') + esc(c.label) + (c.note ? ' · ' + esc(c.note) : '') + '</li>'; }).join('') + '</ul>' : '') +
      threadHtml(r, s) + '</div>';
  }
  function briefFull(r) {
    var rows = intakeFor(r.type).map(function (q) {
      var v = r.answers[q.key], out;
      if (q.type === 'doc') { var ds = docsFor(r, q.key); out = ds.length ? ds.map(docLink).join('<br>') : '<span class="muted">Not provided</span>'; return [q.label, out, true]; }
      if (v == null || v === '') out = '<span class="muted">Not provided</span>';
      else if (q.type === 'price') out = esc(costText(v.amount, v.basis));
      else if (q.type === 'range') out = esc(money(v.low) + ' to ' + money(v.high) + (v.basis === 'annual' ? ' a year' : ' total'));
      else if (q.type === 'yesno') out = v ? 'Yes' : 'No';
      else if (q.type === 'url') out = '<a href="' + esc(v) + '" target="_blank" rel="noopener">' + esc(v) + '</a>';
      else if (q.type === 'date') out = esc(fmtDateStr(v));
      else if (q.type === 'select' && Array.isArray(q.options[0])) out = esc((q.options.filter(function (o) { return o[0] === v; })[0] || [v, v])[1]);
      else out = esc(v);
      return [q.label, out, true];
    });
    if (r.salary) rows.push(['Confirmed salary range (People)', esc(money(r.salary.low) + ' to ' + money(r.salary.high) + (r.salary.basis === 'annual' ? ' a year' : ' total')), true]);
    if (r.urgent) rows.unshift(['Why it is urgent', esc(r.urgentReason), true]);
    var extra = r.docs.filter(function (d) { return !intakeFor(r.type).some(function (q) { return q.key === d.field; }); });
    if (extra.length) rows.push(['Added later', extra.map(docLink).join('<br>'), true]);
    return '<dl class="brief">' + rows.map(function (x) { return '<dt>' + esc(x[0]) + '</dt><dd>' + x[1] + '</dd>'; }).join('') + '</dl>';
  }
  function tracker(r) {
    var L = stageLabels(r), st = ['todo', 'todo', 'todo', 'todo'], notes = ['', '', '', ''];
    var biz = r.bizAuth && r.bizAuth.status === 'cleared';
    if (r.status === 'blocked') { st[0] = 'blocked'; notes[0] = 'Blocked pending exception'; }
    else if (r.status === 'rejected') { st[0] = biz ? 'done' : 'rejected'; if (biz) st[1] = 'rejected'; }
    else if (r.status === 'closed') { st[0] = biz ? 'done' : 'blocked'; st[1] = 'blocked'; notes[1] = 'Redirected to existing tool'; }
    else {
      st[0] = biz ? 'done' : 'current'; notes[0] = biz ? 'Recorded ' + fmtAt(r.bizAuth.decidedAt) : r.bizAuth ? pname(r.bizAuth.assigneeId) : '';
      var cleared = r.reviews.filter(function (v) { return ['cleared', 'exception', 'not-required'].indexOf(v.status) >= 0; }).length;
      st[1] = !biz ? 'todo' : cleared === r.reviews.length ? 'done' : 'current';
      notes[1] = r.reviews.length ? cleared + ' of ' + r.reviews.length + ' done' : 'None required';
      st[2] = r.execAt != null ? 'done' : 'todo'; notes[2] = r.execAt != null ? fmtAt(r.execAt) : 'Automatic';
      st[3] = r.completedAt != null ? 'done' : r.execAt != null ? 'current' : 'todo'; notes[3] = r.completedAt != null ? fmtAt(r.completedAt) : 'By ' + pname(ownerOf(r));
    }
    var warn = biz && r.status === 'open' ? '<div class="notice n-amber small"><strong>' + esc(L[0]) + ' is recorded, but that is not permission to execute.</strong> ' + esc(L[2]) + ' is set only when every required review clears.</div>' : '';
    return '<div class="card"><ol class="tracker">' + L.map(function (l, i) {
      return '<li class="st-' + st[i] + '"><span class="dot">' + (st[i] === 'done' ? '✓' : i + 1) + '</span><div><div class="st-label">' + esc(l) + '</div><div class="st-note small">' + esc(notes[i]) + '</div></div></li>';
    }).join('') + '</ol>' + warn + '</div>';
  }
  function blockedPanel(r) {
    return '<div class="card notice-card"><div class="notice n-red"><strong>Blocked:</strong> ' + r.blocks.map(function (id) { var b = blockCfg(id); return esc(b.policy) + '. ' + esc(b.message); }).join(' ') + '</div>' + briefMini(r) + '</div>';
  }
  function vpTools(r) {
    var covers = [];
    (r.blocks || []).forEach(function (id) { covers.push('<option value="' + id + '">' + esc(blockCfg(id).policy) + '</option>'); });
    r.reviews.forEach(function (v) { if (['waiting', 'pending', 'info'].indexOf(v.status) >= 0 && !v.exceptionId) covers.push('<option value="' + v.id + '">' + esc(v.name + ' (' + v.department + ')') + '</option>'); });
    var holds = r.status === 'blocked' || (r.bizAuth && r.bizAuth.assigneeId === 'vp' && r.bizAuth.status !== 'cleared');
    var html = '<div class="card vp-tools"><h2>VP Business Operations tools</h2>';
    if (r.ceoEscalation) html += '<div class="notice n-purple small">Escalated to the CEO ' + esc(fmtAt(r.ceoEscalation.at)) + ': "' + esc(r.ceoEscalation.note) + '". ' + (r.ceoEscalation.outcome ? '<strong>Outcome:</strong> ' + esc(r.ceoEscalation.outcome) : 'The request stays with you until you record the outcome.') + '</div>';
    if (holds && !r.ceoEscalation && r.status === 'blocked') html += '<div class="inline-form"><input id="ceoNote-' + r.num + '" placeholder="Note to the CEO (required)"><button class="btn btn-small" data-action="escalate-ceo" data-num="' + r.num + '">Escalate to CEO</button></div>';
    if (covers.length) html += '<div class="exc-form"><strong>Record a documented exception</strong>' +
      '<label class="field"><span>Covers</span><select id="exCover-' + r.num + '">' + covers.join('') + '</select></label>' +
      '<label class="field"><span>Reason (required)</span><textarea id="exReason-' + r.num + '" rows="2"></textarea></label>' +
      '<label class="field"><span>Authorized by</span><select id="exBy-' + r.num + '"><option>VP Business Operations</option><option>CEO (Dana Reyes), via VP escalation</option></select></label>' +
      '<button class="btn btn-small btn-primary" data-action="exception" data-num="' + r.num + '">Record exception</button>' +
      '<p class="muted small">The request continues with the exception noted. Every other stage and review still applies.</p></div>';
    var active = activeItems(r).map(function (it) { return it.step; });
    if (active.length) {
      var stepOpts = active.map(function (s) { return '<option value="' + esc(s.id) + '">' + esc(s.name + ' (now ' + pname(s.assigneeId) + ')') + '</option>'; }).join('');
      var people = {};
      active.forEach(function (s) { reassignCandidates(r, s).forEach(function (p) { people[p.id] = p; }); });
      var personOpts = Object.keys(people).map(function (id) { var p = people[id]; return '<option value="' + p.id + '">' + esc(p.name + ' · ' + (p.id === 'vp' ? 'VP Business Operations' : p.title)) + '</option>'; }).join('');
      html += '<div class="exc-form"><strong>Reassign a step</strong> <span class="small muted">When the owner is out or overloaded. The requester and the business approver can\'t take a review.</span>' +
        '<div class="inline-fields mt-s"><select id="raStep-' + r.num + '">' + stepOpts + '</select><span>to</span><select id="raTo-' + r.num + '">' + personOpts + '</select></div>' +
        '<label class="field"><span class="flabel">Reason (required)</span><input id="raReason-' + r.num + '" placeholder="e.g. Elena is out this week"></label>' +
        '<button class="btn btn-small" data-action="reassign" data-num="' + r.num + '">Reassign</button></div>';
    }
    if (r.status === 'blocked') html += '<div class="inline-form"><input id="declineNote-' + r.num + '" placeholder="Reason for declining (required)"><button class="btn btn-small btn-danger" data-action="decline-blocked" data-num="' + r.num + '">Decline (no exception)</button></div>';
    else html += '<div class="inline-form"><input id="vpReject-' + r.num + '" placeholder="Reason for rejecting the whole request (required)"><button class="btn btn-small btn-danger" data-action="vp-reject" data-num="' + r.num + '">Reject request</button></div>';
    return html + '</div>';
  }
  function seedDetail(r) {
    if (r.kind === 'bypass') {
      return '<div class="card"><h2>Bypass record</h2><p>Executed or committed without clearing required reviews and without a documented exception. Recorded after the fact.</p>' +
        '<p><strong>Approved by:</strong> ' + esc(r.bypass.approvedBy) + (r.bypass.approvedVia ? ' (' + esc(r.bypass.approvedVia) + ')' : '') + '</p>' +
        '<h3>Policies or steps skipped</h3><ul>' + r.bypass.skipped.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ul>' +
        (r.notes ? '<p><strong>Notes from the log:</strong> ' + esc(r.notes) + '</p>' : '') +
        (r.duplicate ? '<div class="notice n-amber"><strong>Potential duplicate</strong> of ' + r.duplicate.matches.map(function (m) { return '<a href="#request/' + m.num + '">' + esc(m.label) + '</a>'; }).join(', ') + '. Working assumption: one purchase recorded twice. Exposure if it was bought twice: ' + money(r.cost) + '/mo, ' + money(r.cost * 12) + '/yr.</div>' : '') + '</div>';
    }
    return '<div class="card"><h2>Completed history</h2><p>Followed policy. Approved by ' + esc(r.approvedBy) + '.</p>' +
      (r.recordedTurnaround != null ? '<p>Recorded approval turnaround: <strong>' + r.recordedTurnaround + ' days</strong></p>' : '') +
      (r.timeToFillDays != null ? '<p>Time to fill the role: <strong>' + r.timeToFillDays + ' days</strong> (time to fill, not approval time)</p>' : '') +
      (r.notes ? '<p class="muted">' + esc(r.notes) + '</p>' : '') + '</div>';
  }

  /* =========================================================
   * View: Leadership dashboard
   * ========================================================= */
  function kpi(label, value, cls, sub) {
    return '<div class="kpi ' + (cls || '') + '"><div class="kpi-v">' + esc(value) + '</div><div class="kpi-l">' + esc(label) + '</div>' + (sub ? '<div class="kpi-s">' + esc(sub) + '</div>' : '') + '</div>';
  }
  function renderDashboard() {
    var m = metrics();
    var html = '<div class="page-head"><h1>Leadership dashboard</h1><p class="muted">Week of ' + esc(fmtDay(m.weekStart, true)) + ' · as of ' + esc(fmtAt(S.now)) + ' ET</p></div>';
    html += '<div class="kpis">' +
      kpi('Cleared to execute this week', m.approved.length) +
      kpi('Stuck right now', m.stuck.length, m.stuck.length ? 'warn' : '') +
      kpi('In progress', m.inProgress.length, '', m.awaitingCompletion.length + ' cleared, not yet done') +
      kpi('Avg approval turnaround', m.avgDays == null ? 'n/a' : m.avgDays.toFixed(1) + ' days', '', m.avgLiveHours != null ? 'in app: ' + m.avgLiveHours.toFixed(1) + ' working hours' : '') +
      kpi('Exceptions / bypasses', m.exceptions.length + ' / ' + m.bypasses.length, m.bypasses.length ? 'warn' : '') +
      kpi('New monthly spend committed', money(m.spendVendor + m.spendHire) + '/mo', '', 'this week') +
      '</div>';
    html += '<div class="grid-2">';
    html += '<div class="card"><h2>Approved this week</h2>' + (m.approved.length ? '<table class="tbl"><tbody>' + m.approved.map(function (r) {
      return '<tr><td>' + reqLink(r) + flags(r) + '</td><td class="nowrap">' + esc(costText(r.cost, r.costBasis)) + '</td><td class="small muted">' + esc(fmtAt(r.execAt)) + '</td></tr>';
    }).join('') + '</tbody></table>' : '<p class="muted">Nothing cleared to execute yet this week.</p>') + '</div>';
    html += '<div class="card"><h2>Stuck, by who has it</h2>' + (m.stuck.length ? Object.keys(m.stuckByOwner).map(function (d) {
      return '<h3>' + esc(d) + ' <span class="badge b-stuck">' + m.stuckByOwner[d].length + '</span></h3>' + m.stuckByOwner[d].map(function (it) {
        return '<div class="row-line">' + reqLink(it.r) + flags(it.r) + ' · ' + esc(it.step.name) + ' · ' + avatar(it.step.assigneeId) + ' ' + esc(pname(it.step.assigneeId)) + ' · ' + dueChip(it) + '</div>';
      }).join('');
    }).join('') : '<p class="muted">Nothing is past its target.</p>') + '</div>';
    html += '<div class="card"><h2>Went around the process</h2><p><strong>' + m.bypasses.length + ' bypasses</strong>, executed without required reviews and without a documented exception. ' + money(m.bypassMonthly) + '/mo of unreviewed recurring spend.</p>' +
      '<table class="tbl"><thead><tr><th>Approved by</th><th>Bypasses</th><th>Requests</th></tr></thead><tbody>' +
      Object.keys(m.bypassByApprover).sort(function (a, b) { return m.bypassByApprover[b].length - m.bypassByApprover[a].length; }).map(function (k) {
        return '<tr><td>' + esc(k) + '</td><td>' + m.bypassByApprover[k].length + '</td><td class="small">' + m.bypassByApprover[k].map(reqLink).join(', ') + '</td></tr>';
      }).join('') + '</tbody></table>' +
      '<h3>Documented exceptions (' + m.exceptions.length + ')</h3>' + (m.exceptions.length ? m.exceptions.map(function (x) {
        return '<div class="row-line"><strong>' + esc(x.id) + '</strong> ' + reqLink(req(x.requestNum)) + ': ' + esc(x.coversLabel) + '<div class="small muted">' + esc(x.reason) + ' · ' + esc(x.authorizedBy) + ', ' + esc(fmtAt(x.at)) + '</div></div>';
      }).join('') : '<p class="muted small">None recorded. Exceptions are decisions recorded in the app, kept separate from bypasses.</p>') + '</div>';
    html += '<div class="card"><h2>Potential duplicate spend</h2>' +
      '<p>#2 Analytics tool is flagged as a potential duplicate of #3. Working assumption: one purchase recorded twice. Exposure if it was bought twice: <strong>' + money(m.dupSeedExposure) + '/mo (' + money(m.dupSeedExposure * 12) + '/yr)</strong>.</p>' +
      (m.dupRedirected.length ? '<p>Redirected to an existing tool (no second purchase): ' + m.dupRedirected.map(function (r) { return reqLink(r) + ', ' + esc(costText(r.cost, r.costBasis)) + ' avoided'; }).join('; ') + '</p>' : '') +
      (m.dupNotDup.length ? '<p>Reviewed by Operations, not a duplicate: ' + m.dupNotDup.map(reqLink).join(', ') + '</p>' : '') +
      (m.dupOpen.length ? '<p>Waiting for an Operations decision: ' + m.dupOpen.map(reqLink).join(', ') + '</p>' : '') + '</div>';
    html += '<div class="card"><h2>Spend committed this week</h2><table class="tbl"><tbody>' +
      '<tr><td>Vendors</td><td>' + money(m.spendVendor) + '/mo</td></tr><tr><td>Hires (salary ÷ 12)</td><td>' + money(m.spendHire) + '/mo</td></tr>' +
      '<tr><td><strong>Total recurring</strong></td><td><strong>' + money(m.spendVendor + m.spendHire) + '/mo</strong></td></tr><tr><td>One-off</td><td>' + money(m.oneTime) + '</td></tr></tbody></table></div>';
    html += '<div class="card"><h2>Turnaround</h2><table class="tbl"><tbody>' + m.samples.map(function (s) {
      return '<tr><td>' + reqLink(s.r) + '</td><td>' + (s.src === 'log' ? s.days + ' days <span class="muted small">(from the log)</span>' : s.hours.toFixed(1) + ' working hours <span class="muted small">(in app)</span>') + '</td></tr>';
    }).join('') + '</tbody></table>' +
      m.timeToFill.map(function (r) { return '<p class="small">Time to fill, tracked separately: ' + reqLink(r) + ', ' + r.timeToFillDays + ' days</p>'; }).join('') +
      (Object.keys(m.reviewHours).length ? '<h3>Average time per step, by owner (in app)</h3><table class="tbl"><tbody>' + Object.keys(m.reviewHours).map(function (d) {
        var a = m.reviewHours[d]; return '<tr><td>' + esc(d) + '</td><td>' + (a.reduce(function (x, y) { return x + y; }, 0) / a.length).toFixed(1) + ' working hours <span class="muted small">(' + a.length + ')</span></td></tr>';
      }).join('') + '</tbody></table>' : '') + '</div>';
    html += '<div class="card"><h2>Urgent requests</h2>' + (m.urgent.length ? m.urgent.map(function (r) { return '<div class="row-line">' + reqLink(r) + ' ' + statusBadge(r) + '<div class="small muted">' + esc(r.urgentReason) + '</div></div>'; }).join('') : '<p class="muted">None.</p>') + '</div>';
    return html + '</div>';
  }

  /* =========================================================
   * View: Weekly summary
   * ========================================================= */
  function summaryText() {
    var m = metrics(), L = [], line = function (s) { L.push(s == null ? '' : s); };
    line(C.company.toUpperCase() + ': WEEKLY REQUEST SUMMARY');
    line('Week of ' + fmtDay(m.weekStart, true) + ' (as of ' + fmtAt(S.now) + ' ET)');
    line();
    line('AT A GLANCE');
    line('  Approved this week: ' + m.approved.length + ' | Stuck: ' + m.stuck.length + ' | In progress: ' + m.inProgress.length + ' | Bypasses on record: ' + m.bypasses.length + ' | Documented exceptions: ' + m.exceptions.length);
    line('  New recurring spend committed: ' + money(m.spendVendor + m.spendHire) + '/mo (vendors ' + money(m.spendVendor) + ', hires ' + money(m.spendHire) + '), one-off ' + money(m.oneTime));
    line();
    line('1. WHAT WAS APPROVED (cleared to execute this week)');
    if (!m.approved.length) line('   None yet this week.');
    m.approved.forEach(function (r) { line('   - #' + r.num + ' ' + r.name + ', ' + costText(r.cost, r.costBasis) + (r.urgent ? ' [URGENT]' : '') + (r.exceptionIds.length ? ' [exception noted]' : '') + ', ' + (workingMinutesBetween(r.submittedAt, r.execAt) / 60).toFixed(1) + ' working hours from submission'); });
    line();
    line('2. WHAT IS STUCK (past its turnaround target)');
    if (!m.stuck.length) line('   Nothing is past its target.');
    m.stuck.forEach(function (it) { line('   - #' + it.r.num + ' ' + it.r.name + ': ' + it.step.name + ', with ' + pname(it.step.assigneeId) + ', overdue ' + fmtDur(remaining(it)) + (it.step.escalations.vp ? ' (escalated to VP)' : '')); });
    line();
    line('3. WHAT WENT AROUND THE PROCESS');
    line('   Bypasses (no required reviews, no documented exception): ' + m.bypasses.length + ', ' + money(m.bypassMonthly) + '/mo unreviewed recurring spend');
    Object.keys(m.bypassByApprover).forEach(function (k) { line('     ' + k + ': ' + m.bypassByApprover[k].length + ' (' + m.bypassByApprover[k].map(function (r) { return '#' + r.num + ' ' + r.name; }).join(', ') + ')'); });
    line('   Documented exceptions (decided and recorded; the process continued): ' + m.exceptions.length);
    m.exceptions.forEach(function (x) { line('     ' + x.id + ' #' + x.requestNum + ' ' + x.requestName + ': ' + x.coversLabel + '. ' + x.reason + ' (' + x.authorizedBy + ')'); });
    line();
    line('4. URGENT REQUESTS');
    if (!m.urgent.length) line('   None.');
    m.urgent.forEach(function (r) { line('   - #' + r.num + ' ' + r.name + ' [' + stageNow(r) + ']: ' + r.urgentReason); });
    line();
    line('5. POTENTIAL DUPLICATE SPEND');
    line('   #2 Analytics tool flagged as a potential duplicate of #3. Exposure if bought twice: ' + money(m.dupSeedExposure) + '/mo (' + money(m.dupSeedExposure * 12) + '/yr).');
    m.dupRedirected.forEach(function (r) { line('   Avoided: #' + r.num + ' ' + r.name + ' redirected to the existing tool (' + costText(r.cost, r.costBasis) + ' not spent).'); });
    line();
    line('6. TURNAROUND');
    line('   Average approval turnaround: ' + (m.avgDays == null ? 'n/a' : m.avgDays.toFixed(1) + ' days') + ' across ' + m.samples.length + ' requests (log days plus in-app working hours / 8).');
    m.timeToFill.forEach(function (r) { line('   Time to fill (separate metric): #' + r.num + ' ' + r.name + ', ' + r.timeToFillDays + ' days.'); });
    return L.join('\n');
  }
  function renderSummary() {
    var m = metrics();
    function sec(n, title, body) { return '<section class="sum-sec"><h2><span class="sum-n">' + n + '</span>' + esc(title) + '</h2>' + body + '</section>'; }
    var approved = m.approved.length ? '<table class="tbl"><thead><tr><th>Request</th><th>Cost</th><th>Time to clear</th></tr></thead><tbody>' + m.approved.map(function (r) {
      return '<tr><td>' + reqLink(r) + flags(r) + '</td><td>' + esc(costText(r.cost, r.costBasis)) + '</td><td>' + (workingMinutesBetween(r.submittedAt, r.execAt) / 60).toFixed(1) + ' working hours</td></tr>';
    }).join('') + '</tbody></table>' : '<p class="muted">Nothing cleared to execute yet this week.</p>';
    var stuck = m.stuck.length ? '<table class="tbl"><thead><tr><th>Request</th><th>Step</th><th>With</th><th>Overdue</th></tr></thead><tbody>' + m.stuck.map(function (it) {
      return '<tr><td>' + reqLink(it.r) + flags(it.r) + '</td><td>' + esc(it.step.name) + '</td><td>' + avatar(it.step.assigneeId) + ' ' + esc(pname(it.step.assigneeId)) + '</td><td>' + dueChip(it) + '</td></tr>';
    }).join('') + '</tbody></table>' : '<p class="muted">Nothing is past its target.</p>';
    var around = '<p><strong>' + m.bypasses.length + ' bypasses</strong> on record, ' + money(m.bypassMonthly) + '/mo of unreviewed recurring spend.</p><table class="tbl"><thead><tr><th>Approved by</th><th>Count</th><th>Requests</th></tr></thead><tbody>' +
      Object.keys(m.bypassByApprover).map(function (k) { return '<tr><td>' + esc(k) + '</td><td>' + m.bypassByApprover[k].length + '</td><td class="small">' + m.bypassByApprover[k].map(reqLink).join(', ') + '</td></tr>'; }).join('') + '</tbody></table>' +
      '<p class="mt"><strong>' + m.exceptions.length + ' documented exceptions</strong> (decided and recorded; the process continued)</p>' +
      (m.exceptions.length ? '<ul>' + m.exceptions.map(function (x) { return '<li><strong>' + esc(x.id) + '</strong> ' + reqLink(req(x.requestNum)) + ': ' + esc(x.coversLabel) + '. ' + esc(x.reason) + ' <span class="muted">(' + esc(x.authorizedBy) + ')</span></li>'; }).join('') + '</ul>' : '');
    var urgent = m.urgent.length ? '<ul>' + m.urgent.map(function (r) { return '<li>' + reqLink(r) + ' ' + statusBadge(r) + '<div class="small muted">' + esc(r.urgentReason) + '</div></li>'; }).join('') + '</ul>' : '<p class="muted">None.</p>';
    var dup = '<p>#2 Analytics tool is flagged as a potential duplicate of #3. Exposure if it was bought twice: <strong>' + money(m.dupSeedExposure) + '/mo (' + money(m.dupSeedExposure * 12) + '/yr)</strong>.</p>' +
      (m.dupRedirected.length ? '<p>Avoided this week: ' + m.dupRedirected.map(function (r) { return reqLink(r) + ' (' + esc(costText(r.cost, r.costBasis)) + ')'; }).join(', ') + '</p>' : '');
    return '<div class="page-head"><h1>Weekly summary</h1><p class="muted">For leadership. Copy it into an email or download it as text.</p></div>' +
      '<div class="card summary-doc">' +
      '<div class="sum-head"><div><div class="sum-co">' + esc(C.company) + '</div><div class="sum-title">Weekly request summary</div><div class="muted">Week of ' + esc(fmtDay(m.weekStart, true)) + ' · as of ' + esc(fmtAt(S.now)) + ' ET</div></div>' +
      '<div class="btn-row"><button class="btn" data-action="copy-summary">Copy text</button><button class="btn" data-action="download-summary">Download .txt</button><span id="copyMsg" class="muted small"></span></div></div>' +
      '<div class="kpis kpis-4">' + kpi('Approved this week', m.approved.length) + kpi('Stuck', m.stuck.length, m.stuck.length ? 'warn' : '') + kpi('Bypasses on record', m.bypasses.length, 'warn') + kpi('New recurring spend', money(m.spendVendor + m.spendHire) + '/mo') + '</div>' +
      sec(1, 'What was approved', approved) + sec(2, 'What is stuck', stuck) + sec(3, 'What went around the process', around) +
      sec(4, 'Urgent requests', urgent) + sec(5, 'Potential duplicate spend', dup) +
      sec(6, 'Turnaround', '<p>Average approval turnaround: <strong>' + (m.avgDays == null ? 'n/a' : m.avgDays.toFixed(1) + ' days') + '</strong> across ' + m.samples.length + ' requests' + (m.avgLiveHours != null ? '. In the app: <strong>' + m.avgLiveHours.toFixed(1) + ' working hours</strong> on average, against 19 days for #5 in the log' : '') + '.</p>' +
        m.timeToFill.map(function (r) { return '<p class="small muted">Time to fill is tracked separately: #' + r.num + ' ' + esc(r.name) + ', ' + r.timeToFillDays + ' days.</p>'; }).join('')) +
      '<details class="mt"><summary>Plain text version</summary><pre class="summary">' + esc(summaryText()) + '</pre></details></div>';
  }

  /* =========================================================
   * Routing and render
   * ========================================================= */
  function currentRoute() {
    var parts = (location.hash || '').replace(/^#/, '').split('/'), name = parts[0];
    var ceo = me().kind === 'ceo';
    if (!name) name = ceo ? 'dashboard' : 'work';
    if (ceo && ['dashboard', 'summary', 'inbox'].indexOf(name) < 0) name = 'dashboard';
    return { name: name, arg: parts[1] };
  }
  function render() {
    var rt = currentRoute(), html;
    switch (rt.name) {
      case 'work': html = renderWork(); break;
      case 'inbox': html = renderInbox(); break;
      case 'new': html = renderNew(); break;
      case 'requests': html = renderRequests(); break;
      case 'request': html = renderDetail(rt.arg); break;
      case 'notifications': html = renderNotifications(); break;
      case 'dashboard': html = renderDashboard(); break;
      case 'summary': html = renderSummary(); break;
      default: html = renderWork();
    }
    renderHeader();
    $('main').innerHTML = html;
    if (rt.name === 'new') updateForm();
  }

  /* =========================================================
   * Events
   * ========================================================= */
  function val(id) { var el = $(id); return el ? el.value.trim() : ''; }
  function flash(msg) {
    var t = $('toast'); if (!t) return;
    t.textContent = msg; t.classList.add('show');
    clearTimeout(flash._t); flash._t = setTimeout(function () { t.classList.remove('show'); }, 2800);
  }
  function openDoc(id) {
    var d = null;
    S.requests.forEach(function (r) { (r.docs || []).forEach(function (x) { if (x.id === id) d = x; }); });
    if (!d) return;
    if (d.kind === 'link') { window.open(d.url, '_blank', 'noopener'); return; }
    var parts = d.dataUrl.split(','), mime = (parts[0].match(/data:([^;]+)/) || [])[1] || 'application/octet-stream';
    var bin = atob(parts[1]), arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    var url = URL.createObjectURL(new Blob([arr], { type: mime }));
    var w = window.open(url, '_blank');
    if (!w) { var a = document.createElement('a'); a.href = url; a.download = d.name; document.body.appendChild(a); a.click(); a.remove(); }
  }
  function act(fn, msg) { fn(); save(); render(); if (msg) flash(msg); }

  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-action]');
    if (!b || b.disabled || b.tagName === 'INPUT') return;
    var a = b.getAttribute('data-action'), num = b.getAttribute('data-num'), r = num ? req(num) : null;
    var step = r && b.getAttribute('data-step') ? findStep(r, b.getAttribute('data-step')) : null;
    var key = r && step ? r.num + '-' + step.id : '';
    switch (a) {
      case 'advance': act(function () { S.now += Number(b.getAttribute('data-mins')); sweepEscalations(); }); flash('Now ' + fmtAt(S.now) + ' ET'); return;
      case 'reset':
        if (!confirm('Reset all demo data to the starting state?')) return;
        var keep = S.personaId; freshState(); S.personaId = keep; pendingFiles = {}; save(); render(); flash('Demo data reset'); return;
      case 'switch': S.personaId = b.getAttribute('data-person'); S.lastResultNum = null; save(); location.hash = me().kind === 'ceo' ? '#dashboard' : (location.hash.indexOf('#request/') === 0 ? location.hash : '#work'); render(); flash('Now viewing as ' + plabel(S.personaId)); return;
      case 'prefill': prefill(b.getAttribute('data-id')); return;
      case 'dismiss-result': S.lastResultNum = null; save(); render(); return;
      case 'open-doc': e.preventDefault(); openDoc(b.getAttribute('data-doc')); return;
      case 'decide': {
        var decision = b.getAttribute('data-decision'), text = val('c-' + key);
        if (decision !== 'approve' && !text) { flash(decision === 'comment' ? 'Write a comment first' : 'A comment is required to ' + (decision === 'reject' ? 'reject' : 'request info')); return; }
        act(function () { decide(r, step, decision, text, S.personaId); }, { approve: 'Approved', reject: 'Rejected', info: 'Question sent to ' + pname(r.requesterId), comment: 'Comment added' }[decision]);
        return;
      }
      case 'salary': {
        var low = Number(val('sal-low-' + key)), high = Number(val('sal-high-' + key)), basis = val('sal-basis-' + key);
        if (!(low > 0) || !(high >= low)) { flash('Enter a low and high salary (high at least low)'); return; }
        act(function () { setSalary(r, step, low, high, basis, val('c-' + key), S.personaId); }, 'Salary range set; next reviews started');
        return;
      }
      case 'redirect': act(function () { redirectDuplicate(r, step, val('c-' + key), S.personaId); }, 'Redirected to the existing tool; request closed'); return;
      case 'respond': {
        var t = val('ans-' + key), link = val('ans-link-' + key);
        if (!t) { flash('Write an answer first'); return; }
        if (link && !isUrl(link)) { flash('Links must start with https://'); return; }
        act(function () { respond(r, step, t, { link: link, file: pendingFiles['ans-' + key] || null }); delete pendingFiles['ans-' + key]; }, 'Answer sent to ' + pname(step.assigneeId));
        return;
      }
      case 'complete': act(function () { markComplete(r, S.personaId); }, '#' + r.num + ' marked done'); return;
      case 'escalate-ceo': {
        var note = val('ceoNote-' + r.num);
        if (!note) { flash('A note is required to escalate to the CEO'); return; }
        act(function () { escalateToCeo(r, note); }, 'Escalation recorded; the request stays with you'); return;
      }
      case 'exception': {
        var reason = val('exReason-' + r.num);
        if (!reason) { flash('A reason is required for a documented exception'); return; }
        act(function () { recordException(r, $('exCover-' + r.num).value, reason, $('exBy-' + r.num).value); }, 'Documented exception recorded'); return;
      }
      case 'reassign': {
        var rs = findStep(r, $('raStep-' + r.num).value), to = $('raTo-' + r.num).value, why = val('raReason-' + r.num);
        if (!why) { flash('A reason is required to reassign'); return; }
        if (!reassignCandidates(r, rs).some(function (p) { return p.id === to; })) { flash(pname(to) + ' can\'t take this step (requester, business approver or current owner)'); return; }
        act(function () { reassignStep(r, rs, to, why); }, rs.name + ' reassigned to ' + pname(to)); return;
      }
      case 'vp-reject': {
        var vr = val('vpReject-' + r.num);
        if (!vr) { flash('A reason is required to reject'); return; }
        act(function () { vpReject(r, vr); }, '#' + r.num + ' rejected'); return;
      }
      case 'decline-blocked': {
        var dn = val('declineNote-' + r.num);
        if (!dn) { flash('A reason is required to decline'); return; }
        act(function () { declineBlocked(r, dn); }, '#' + r.num + ' declined'); return;
      }
      case 'copy-summary': {
        var txt = summaryText(), done = function () { $('copyMsg').textContent = 'Copied.'; };
        var fallback = function () {
          var ta = document.createElement('textarea'); ta.value = txt; document.body.appendChild(ta); ta.select();
          try { document.execCommand('copy'); done(); } catch (x) { $('copyMsg').textContent = 'Open "Plain text version" and copy manually.'; }
          ta.remove();
        };
        if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(txt).then(done, fallback); else fallback();
        return;
      }
      case 'download-summary': {
        var aEl = document.createElement('a');
        aEl.href = URL.createObjectURL(new Blob([summaryText()], { type: 'text/plain' }));
        aEl.download = 'harbor-pine-weekly-summary-' + isoDate(S.now) + '.txt';
        document.body.appendChild(aEl); aEl.click(); aEl.remove();
        return;
      }
    }
  });

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.id === 'personaSel') { S.personaId = t.value; S.lastResultNum = null; save(); location.hash = me().kind === 'ceo' ? '#dashboard' : '#work'; render(); return; }
    if (t.getAttribute('data-action') === 'check') {
      var r = req(t.getAttribute('data-num')), step = findStep(r, t.getAttribute('data-step')), idx = Number(t.getAttribute('data-idx'));
      var note = val('note-' + r.num + '-' + step.id + '-' + idx);
      act(function () { toggleCheck(r, step, idx, note, S.personaId); });
      return;
    }
    if (t.type === 'file' && t.getAttribute('data-file-key')) {
      var k = t.getAttribute('data-file-key'), file = t.files[0];
      if (!file) return;
      if (file.size > MAX_FILE) { flash('Files must be 1 MB or smaller in this demo (browser storage is small). Paste a link instead.'); t.value = ''; return; }
      var fr = new FileReader();
      fr.onload = function () {
        pendingFiles[k] = { name: file.name, size: file.size, dataUrl: fr.result };
        var lab = $('fname-' + k); if (lab) lab.innerHTML = fileLabel(k);
        if ($('reqForm')) updateForm();
      };
      fr.readAsDataURL(file);
      return;
    }
    var form = t.closest && t.closest('#reqForm');
    if (form) {
      if (t.name === 'type') { S.formType = t.value; pendingFiles = {}; $('intakeFields').innerHTML = intakeFieldsHtml(t.value); form.dataset.touched = ''; delete form.dataset.tried; }
      if (t.name === 'requesterId') { var p = person(t.value); if (C.businessDepartments.indexOf(p.department) >= 0) form.department.value = p.department; }
      markTouched(t); updateForm();
    }
  });
  function markTouched(t) {
    var f = $('reqForm'); if (!f || !t.name) return;
    var k = t.name.replace(/_(amount|basis|low|high|link)$/, '');
    if ((f.dataset.touched || '').indexOf('|' + k + '|') < 0) f.dataset.touched = (f.dataset.touched || '') + '|' + k + '|';
  }
  document.addEventListener('input', function (e) { if (e.target.closest && e.target.closest('#reqForm')) updateForm(); });
  document.addEventListener('focusout', function (e) { if (e.target.closest && e.target.closest('#reqForm')) { markTouched(e.target); updateForm(); } });
  document.addEventListener('submit', function (e) { if (e.target.id === 'reqForm') onSubmit(e); });
  window.addEventListener('hashchange', render);

  load();
  sweepEscalations();
  render();
})();
