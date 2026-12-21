'use strict';
/** The invoice email's due date matches the PDF (was a day early in Perth, 3 Dec 2026). */
const D = require('../billing/invoice-delivery');

test('a DATE column (local midnight) is not shifted a day back', () => {
  const due = new Date(2026, 9, 18);   // how pg returns DATE 2026-10-18
  const e = D.defaultEmail({ invoice_number: 'INV-1', total: '529.55', amount_paid: '0', due_date: due, payer_name: 'Noah Mathew' }, { name: 'Opal Therapy Pty Ltd' });
  expect(e.body).toContain('is due on 18 Oct 2026');
  expect(e.subject).toBe('Invoice INV-1 from Opal Therapy Pty Ltd');
});
