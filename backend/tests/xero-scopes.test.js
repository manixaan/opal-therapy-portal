// Xero apps created after 2 March 2026 only accept granular scopes; asking for a
// retired broad scope makes Connect Xero fail with invalid_scope.
const { SCOPES } = require('../xero-api');

describe('Xero OAuth scopes', () => {
  test('never requests the retired broad scopes', () => {
    expect(SCOPES).not.toContain('accounting.transactions');
    expect(SCOPES).not.toContain('accounting.transactions.read');
    expect(SCOPES).not.toContain('accounting.reports.read');
  });
  test('covers what the portal reads and writes', () => {
    for (const s of ['offline_access', 'accounting.invoices', 'accounting.invoices.read',
      'accounting.payments.read', 'accounting.contacts', 'accounting.settings.read',
      'accounting.reports.profitandloss.read']) expect(SCOPES).toContain(s);
  });
});
