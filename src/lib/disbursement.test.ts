import { describe, expect, it } from 'vitest'
import {
  PAYMENT_METHODS,
  disbursementSummary,
  isPaymentMethod,
  paymentMethodLabel,
  proofRequiredFor,
  proofRequirementReason,
  referenceRequiredFor,
  validateDisbursement,
} from './disbursement'

/**
 * The proof-of-payment rules, migration 043.
 *
 * These are the readable half of a check that lives inside disburse_tranche() — the database is
 * the authority and refuses regardless of what this file says. What is tested here is the rule
 * the accountant is shown before pressing the button, because a rule stated in two places and
 * tested in neither is a rule that drifts.
 */

describe('which payment methods exist', () => {
  it('recognises exactly the four the disbursements table allows', () => {
    expect([...PAYMENT_METHODS]).toEqual(['CASH', 'MOBILE_MONEY', 'BANK_TRANSFER', 'CHEQUE'])
    for (const m of PAYMENT_METHODS) expect(isPaymentMethod(m)).toBe(true)
    // Anything else is not a payment method, rather than being guessed at.
    expect(isPaymentMethod('BITCOIN')).toBe(false)
    expect(isPaymentMethod('')).toBe(false)
    expect(isPaymentMethod(null)).toBe(false)
    expect(isPaymentMethod(undefined)).toBe(false)
  })

  it('labels them for the form', () => {
    expect(paymentMethodLabel('BANK_TRANSFER')).toBe('Bank transfer')
    expect(paymentMethodLabel('cash')).toBe('Cash')
    // An unknown value is shown as itself rather than as a blank or a crash.
    expect(paymentMethodLabel('WIRE')).toBe('WIRE')
    expect(paymentMethodLabel(null)).toBe('—')
  })
})

describe('proof of payment', () => {
  it('is mandatory only for bank transfers and cheques', () => {
    expect(proofRequiredFor('CASH')).toBe(false)
    expect(proofRequiredFor('MOBILE_MONEY')).toBe(false)
    expect(proofRequiredFor('BANK_TRANSFER')).toBe(true)
    expect(proofRequiredFor('CHEQUE')).toBe(true)
    // An unrecognised channel cannot be used to skip the rule: it is simply not a method, and
    // validateDisbursement() refuses it before the proof question is even asked.
    expect(proofRequiredFor('BITCOIN')).toBe(false)
  })

  it('says why it is required, next to the field', () => {
    expect(proofRequirementReason('BANK_TRANSFER')).toContain('evidence that the money left')
    expect(proofRequirementReason('MOBILE_MONEY')).toBe('')
    expect(proofRequirementReason('CASH')).toBe('')
  })

  it('is required as a sentence the accountant can act on', () => {
    const problem = validateDisbursement({
      method: 'BANK_TRANSFER',
      reference: 'FT2412001',
      proof: null,
      confirmed: true,
    })
    expect(problem).toContain('Attach proof of payment')
  })
})

describe('transaction references', () => {
  it('are required for everything except cash', () => {
    expect(referenceRequiredFor('CASH')).toBe(false)
    expect(referenceRequiredFor('MOBILE_MONEY')).toBe(true)
    expect(referenceRequiredFor('BANK_TRANSFER')).toBe(true)
    expect(referenceRequiredFor('CHEQUE')).toBe(true)
    expect(referenceRequiredFor('NOT_A_METHOD')).toBe(false)
  })

  it('refuse a missing one with the method named', () => {
    expect(
      validateDisbursement({ method: 'MOBILE_MONEY', reference: '   ', proof: null, confirmed: true }),
    ).toContain('mobile money')
    expect(
      validateDisbursement({ method: 'BANK_TRANSFER', reference: '', proof: null, confirmed: true }),
    ).toContain('bank transfer')
    // Cash has no reference to give and must not be asked for one.
    expect(
      validateDisbursement({ method: 'CASH', reference: '', proof: null, confirmed: true }),
    ).toBeNull()
  })

  it('refuse a reference too long for the column', () => {
    expect(
      validateDisbursement({
        method: 'CASH',
        reference: 'x'.repeat(121),
        proof: null,
        confirmed: true,
      }),
    ).toContain('too long')
  })
})

describe('a disbursement is only sent when the server will accept it', () => {
  it('refuses an unknown payment method', () => {
    expect(
      validateDisbursement({ method: 'GOLD_BARS', reference: '1', proof: null, confirmed: true }),
    ).toContain('Choose how the money is being paid')
    expect(
      validateDisbursement({ method: null, reference: null, proof: null, confirmed: true }),
    ).toContain('Choose how the money is being paid')
  })

  it('records cash with no proof and no reference', () => {
    expect(validateDisbursement({ method: 'CASH', reference: '', proof: null, confirmed: true })).toBeNull()
  })

  it('records mobile money with a reference and no proof', () => {
    expect(
      validateDisbursement({ method: 'MOBILE_MONEY', reference: 'MP241200.1', proof: null, confirmed: true }),
    ).toBeNull()
  })

  it('records a bank transfer only with both', () => {
    expect(
      validateDisbursement({
        method: 'BANK_TRANSFER',
        reference: 'FT2412001',
        proof: null,
        confirmed: true,
      }),
    ).not.toBeNull()
    expect(
      validateDisbursement({
        method: 'BANK_TRANSFER',
        reference: 'FT2412001',
        proof: false,
        confirmed: true,
      }),
    ).not.toBeNull()
    expect(
      validateDisbursement({
        method: 'BANK_TRANSFER',
        reference: 'FT2412001',
        proof: { name: 'proof.pdf' },
        confirmed: true,
      }),
    ).toBeNull()
  })

  it('always demands the confirmation that the money actually left', () => {
    expect(
      validateDisbursement({ method: 'CASH', reference: '', proof: null, confirmed: false }),
    ).toContain('actually been paid')
    expect(
      validateDisbursement({
        method: 'BANK_TRANSFER',
        reference: 'FT1',
        proof: { name: 'proof.pdf' },
        confirmed: false,
      }),
    ).toContain('actually been paid')
  })

  it('reports the rule on one line for the form', () => {
    expect(disbursementSummary('CASH')).toBe('Cash · no reference · proof of payment optional')
    expect(disbursementSummary('BANK_TRANSFER')).toBe(
      'Bank transfer · reference required · proof of payment required',
    )
    expect(disbursementSummary('MOBILE_MONEY')).toContain('proof of payment optional')
    expect(disbursementSummary('CHEQUE')).toContain('proof of payment required')
  })
})
