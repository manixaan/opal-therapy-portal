'use strict';

/**
 * PAYROLL SETUP — a review of what onboarding already gathered.
 *
 * Pure. Given the profile as it stands and the open reconciliation items,
 * lay the payroll set out one line at a time — Name, Employment Type, Hours,
 * Salary, Bank Details, Super, Tax — and say whether the set is ready for the
 * Owner to approve. Each line is one of:
 *
 *   ready     on file and agreed
 *   missing   nothing received
 *   unread    the document is in, but this was not read from it
 *   partial   some of it is on file; the note says what is not
 *   review    a person has to confirm it
 *   conflict  the documents disagree
 *
 * Payroll does not proceed while anything on it is missing or in conflict;
 * the Owner resolves that in Requires Your Attention, not here.
 */

const LINES = [
  { key: 'name', label: 'Name', fields: ['legal_first_name', 'middle_name', 'surname'], from: ['PACK_NEW_EMPLOYEE_DETAILS'] },
  { key: 'dob', label: 'Date of birth', fields: ['date_of_birth'], from: ['PACK_NEW_EMPLOYEE_DETAILS'] },
  { key: 'address', label: 'Address', fields: ['address_line1', 'suburb', 'state', 'postcode'], from: ['PACK_NEW_EMPLOYEE_DETAILS'] },
  { key: 'employment_type', label: 'Employment Type', fields: ['employment_type'] },
  { key: 'start_date', label: 'Commencement', fields: ['start_date'] },
  { key: 'hours', label: 'Hours', fields: ['hours_per_week'] },
  { key: 'pay', label: 'Salary', fields: ['salary_annual', 'hourly_rate'] },
  { key: 'bank', label: 'Bank Details', fields: ['bsb', 'account_number', 'account_holder_name'], from: ['PACK_NEW_EMPLOYEE_DETAILS'] },
  { key: 'super', label: 'Super', fields: ['super_fund_name', 'super_fund_abn', 'super_usi', 'super_member_number', 'super_choice_type'], from: ['PACK_SUPER_CHOICE'] },
  { key: 'tax', label: 'Tax Details', fields: [] },
];

const TYPE_LABELS = { full_time: 'Full-Time', part_time: 'Part-Time', casual: 'Casual', fixed_term: 'Fixed-Term', contractor: 'Contractor' };
const fmtDate = (v) => (v ? new Date(v).toLocaleDateString('en-AU', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }) : null);
const money = (n) => (n == null ? null : `$${Number(n).toLocaleString('en-AU', { minimumFractionDigits: Number.isInteger(Number(n)) ? 0 : 2, maximumFractionDigits: 2 })}`);

/** "Primary Alex", "Alex Alex": the signs of a name read together with its label, or read twice. */
function oddName(name) {
  const words = String(name || '').toLowerCase().split(/\s+/).filter(Boolean);
  return words.some((w) => ['primary', 'legal', 'surname', 'given', 'name', 'names'].includes(w)) || words.slice(0, -1).some((w, i) => words.indexOf(w) !== i);
}

/**
 * @param {object} p
 * @param {object|null} p.profile   profileSummary() output
 * @param {object[]} p.fields       resolved fields (key, outcome, status)
 * @param {object|null} p.payroll   raw payroll row bits { bank_status, bank_verified_at, tax_setup_status, super_status, payroll_approved_at, payroll_approved_by_name }
 * @param {object} p.assignment
 * @param {string[]} p.received    codes of the documents that have come back
 */
function buildPayrollSetup({ profile, fields = [], payroll = null, assignment = {}, integration = null, received = [] }) {
  const pe = (profile && profile.personal) || {};
  const e = (profile && profile.employment) || {};
  const pay = (profile && profile.payroll) || {};
  const open = new Map(fields.filter((f) => f.status === 'proposed').map((f) => [f.key, f.outcome]));

  const state = (keys, present) => {
    if (keys.some((k) => open.get(k) === 'conflict')) return 'conflict';
    if (keys.some((k) => open.get(k) === 'review')) return 'review';
    return present ? 'ready' : 'missing';
  };
  const back = new Set(received);

  const rows = [];
  const push = (line, value, present, { part = null, ...extra } = {}) => {
    const row = { key: line.key, label: line.label, value: value || null, status: state(line.fields, present), ...extra };
    if (row.status === 'missing' && part) Object.assign(row, { status: 'partial', note: part });
    else if (row.status === 'missing' && (line.from || []).some((c) => back.has(c))) Object.assign(row, { status: 'unread', note: 'The document is in, but this was not read from it. Open the document and type it in.' });
    rows.push(row);
  };

  const byKey = Object.fromEntries(LINES.map((l) => [l.key, l]));
  push(byKey.name, pe.name, !!pe.name);
  // A label swept up with the name, or the same name twice, is asked about; once a person has settled it, it is theirs.
  const name = rows[rows.length - 1];
  const settledByPerson = fields.some((f) => ['legal_first_name', 'middle_name', 'surname'].includes(f.key) && f.resolution === 'owner');
  if (name.status === 'ready' && !settledByPerson && oddName(pe.name)) Object.assign(name, { status: 'review', note: 'This may have picked up a word from the form, or a name twice. Check it against a document.' });
  push(byKey.dob, pe.dateOfBirth ? fmtDate(pe.dateOfBirth) : null, !!pe.dateOfBirth);
  const lacks = (pairs) => pairs.filter(([, v]) => !v).map(([l]) => l).join(', ').replace(/, ([^,]*)$/, ' and $1');
  const ad = pe.addressParts;
  const wholeAddress = ad ? !!(ad.line1 && ad.suburb && ad.state && ad.postcode) : !!pe.address;
  push(byKey.address, pe.address, wholeAddress, { part: ad && pe.address ? `Still needed: ${lacks([['street', ad.line1], ['suburb', ad.suburb], ['state', ad.state], ['postcode', ad.postcode]])}` : null });
  push(byKey.employment_type, TYPE_LABELS[e.employmentType] || null, !!e.employmentType);
  push(byKey.start_date, e.startDate ? fmtDate(e.startDate) : null, !!e.startDate);
  const casual = e.employmentType === 'casual';
  push(byKey.hours, e.hoursPerWeek != null ? `${e.hoursPerWeek}/week` : (casual ? 'Casual — as rostered' : null), e.hoursPerWeek != null || casual);
  push(byKey.pay, e.payRate != null ? `${money(e.payRate)}${e.payBasis === 'hourly' ? ' per hour' : ' per annum'}` : null, e.payRate != null, { label: e.payBasis === 'hourly' ? 'Hourly Rate' : 'Salary' });
  const bankPresent = !!(pay.bsbMasked && pay.accountLast4);
  push(byKey.bank, bankPresent ? `BSB ${pay.bsbMasked} · account ••••${pay.accountLast4}${pay.bankStatus === 'verified' ? ' · approved' : ''}` : null, bankPresent,
    { part: pay.bsbMasked || pay.accountLast4 || pay.accountName ? `Still needed: ${lacks([['BSB', pay.bsbMasked], ['account number', pay.accountLast4]])}` : null });
  if (bankPresent && pay.bankStatus === 'provided') rows[rows.length - 1].note = 'Approving the payroll set approves these.';
  const usesDefault = pay.superChoice === 'employer_default' || !!(payroll && payroll.super_status === 'default_fund_applied');
  push(byKey.super, pay.superFund || (usesDefault ? 'Employer default fund' : null), !!pay.superFund || usesDefault);
  const taxStatus = payroll ? payroll.tax_setup_status : null;
  const taxReady = ['employee_completed', 'processed', 'exemption_recorded', 'payroll_action_required'].includes(taxStatus);
  push(byKey.tax, taxReady ? (taxStatus === 'processed' ? 'Processed' : 'Employee Tax Details Summary received') : null, taxReady, taxReady ? {} : { note: 'The Employee Tax Details Summary (from myGov) has not come back.' });

  const blockers = rows.filter((r) => r.status !== 'ready').map((r) => `${r.label}: ${r.status === 'conflict' ? 'conflicting information' : r.status === 'review' ? 'needs your confirmation' : r.status === 'unread' ? 'received, but not read' : r.status === 'partial' ? 'incomplete' : 'not received'}`);
  const approved = !!(payroll && payroll.payroll_approved_at);
  const ready = blockers.length === 0;
  const status = approved ? 'approved' : ready ? 'ready_for_review' : rows.some((r) => r.status === 'conflict') ? 'conflict' : rows.some((r) => r.status === 'review') ? 'review' : 'gathering';
  const labels = { approved: 'Approved', ready_for_review: 'Ready for Review', conflict: 'Blocked — conflicting information', review: 'Blocked — needs confirmation', gathering: 'Gathering information' };
  return {
    status, label: labels[status], ready, approved, rows, blockers,
    approvedAt: approved ? payroll.payroll_approved_at : null, approvedByName: approved ? payroll.payroll_approved_by_name || null : null,
    integration: integration || { available: false, system: 'Xero Payroll', note: 'The Xero payroll connection is not set up. Once approved, create the employee in Xero from these details; the internal task records it.' },
    readyCount: rows.filter((r) => r.status === 'ready').length, total: rows.length,
  };
}

module.exports = { LINES, TYPE_LABELS, buildPayrollSetup };
