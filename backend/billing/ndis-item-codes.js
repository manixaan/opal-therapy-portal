'use strict';

/**
 * NDIS support items an Opal occupational therapist claims — the list the
 * invoice editor offers in its Item code dropdown, and the one place the
 * Early Intervention (Under 9) code swap is defined.
 *
 * Source: NDIS Pricing Schedule 2026-27 v1.1 (Appendix 5 Early Childhood
 * Supports, and the Therapy Supports table) as supplied by the owner on
 * 3 Dec 2026; the 2025-26 Support Catalogue carries the same base items.
 * Prices here are for display in the picker only — billing still prices
 * from the rate card.
 *
 * Every claim type is a suffix on one base item: direct service (none),
 * _CA cancellation, _NF non-face-to-face, _PT provider travel, _RR NDIA
 * requested report, _TH telehealth. Early Intervention swaps the
 * registration group 0128 (Therapeutic Supports) for 0118 (Early Childhood
 * Supports); everything else about the line is unchanged.
 */

const STANDARD_BASE = '15_617_0128_1_3';
const EI_BASE = '15_617_0118_1_3';
const STANDARD_COSTS = '15_799_0128_1_3';
const EI_COSTS = '15_799_0118_1_3';

const SESSION = { national: '193.99', remote: '271.59', veryRemote: '290.99' };
const TRAVEL = { national: '97.00', remote: '135.80', veryRemote: '145.50' };

const CLAIM_TYPES = [
  { suffix: '', label: 'Direct Service', price: SESSION },
  { suffix: '_TH', label: 'Telehealth', price: SESSION },
  { suffix: '_RR', label: 'NDIA Requested Reports', price: SESSION },
  { suffix: '_NF', label: 'Non-Face-to-Face', price: SESSION },
  { suffix: '_PT', label: 'Provider Travel', price: TRAVEL },
  { suffix: '_CA', label: 'Cancellation', price: SESSION },
];

function group(label, base, costs, namePrefix, earlyIntervention) {
  return {
    label,
    earlyIntervention,
    items: CLAIM_TYPES.map(t => ({
      code: base + t.suffix,
      name: `${namePrefix} - Occupational Therapist - ${t.label}`,
      unit: 'Hour',
      ...t.price,
    })).concat([{ code: costs, name: 'Provider travel - non-labour costs', unit: 'Each', national: '1.00', remote: '1.00', veryRemote: '1.00' }]),
  };
}

const ITEM_CODE_GROUPS = Object.freeze([
  group('Therapy (standard)', STANDARD_BASE, STANDARD_COSTS, 'Therapy', false),
  group('Early Intervention (Under 9)', EI_BASE, EI_COSTS, 'ECI Professional', true),
]);

const ALL_CODES = new Set(ITEM_CODE_GROUPS.flatMap(g => g.items.map(i => i.code)));

function isKnownItemCode(code) { return ALL_CODES.has(String(code || '')); }

/**
 * The Early Intervention (Under 9) version of a standard OT code:
 * 15_617_0128_1_3_TH → 15_617_0118_1_3_TH, 15_799_0128_1_3 → 15_799_0118_1_3.
 * Any other code (null, already 0118, a hand-typed one) is returned as is.
 */
function earlyInterventionCode(code) {
  if (!code) return code;
  return String(code).replace(/^(15_(?:617|799))_0128_1_3(_[A-Z]{2})?$/, (m, item, sfx) => `${item}_0118_1_3${sfx || ''}`);
}

module.exports = { ITEM_CODE_GROUPS, isKnownItemCode, earlyInterventionCode, STANDARD_BASE, EI_BASE };
