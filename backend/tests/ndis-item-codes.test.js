'use strict';
/** NDIS OT support items: the editor's list and the Early Intervention swap (3 Dec 2026). */
const NIC = require('../billing/ndis-item-codes');

describe('ndis-item-codes', () => {
  test('Early Intervention swaps registration group 0128 → 0118 and keeps the claim suffix', () => {
    expect(NIC.earlyInterventionCode('15_617_0128_1_3')).toBe('15_617_0118_1_3');
    for (const s of ['_CA', '_NF', '_PT', '_RR', '_TH']) expect(NIC.earlyInterventionCode('15_617_0128_1_3' + s)).toBe('15_617_0118_1_3' + s);
    expect(NIC.earlyInterventionCode('15_799_0128_1_3')).toBe('15_799_0118_1_3');
  });
  test('anything else is left alone', () => {
    expect(NIC.earlyInterventionCode(null)).toBeNull();
    expect(NIC.earlyInterventionCode('15_617_0118_1_3_TH')).toBe('15_617_0118_1_3_TH');
    expect(NIC.earlyInterventionCode('01_661_0128_1_3')).toBe('01_661_0128_1_3');
  });
  test('the list has both groups, every claim type, and each EI code is a listed code', () => {
    expect(NIC.ITEM_CODE_GROUPS.map(g => g.label)).toEqual(['Therapy (standard)', 'Early Intervention (Under 9)']);
    const [std, ei] = NIC.ITEM_CODE_GROUPS;
    expect(std.items.map(i => i.code)).toEqual(['15_617_0128_1_3', '15_617_0128_1_3_TH', '15_617_0128_1_3_RR', '15_617_0128_1_3_NF', '15_617_0128_1_3_PT', '15_617_0128_1_3_CA', '15_799_0128_1_3']);
    std.items.forEach((it, i) => expect(ei.items[i].code).toBe(NIC.earlyInterventionCode(it.code)));
    expect(std.items.find(i => i.code.endsWith('_PT')).national).toBe('97.00');
    expect(NIC.isKnownItemCode('15_617_0118_1_3_RR')).toBe(true);
    expect(NIC.isKnownItemCode('99_999')).toBe(false);
  });
});
