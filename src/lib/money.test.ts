import { describe, expect, it } from 'vitest'
import {
  calculateInvoiceTotals,
  calculatePaymentSummary,
  validatePaymentEntry,
} from './money'
import type { InvoiceDraft } from '../types'

const makeInvoice = (overrides: Partial<InvoiceDraft> = {}): InvoiceDraft => {
  return {
    id: 'inv-1',
    number: 'INV-0001',
    currency: 'NGN',
    issueDate: '2026-12-14',
    dueDate: '2026-12-28',
    customerName: 'Acme Co',
    customerEmail: 'billing@acme.test',
    customerPhone: '',
    customerAddress: '',
    lines: [
      {
        id: 'line-1',
        description: 'Design work',
        quantity: 2,
        unitPriceMinor: 15_000,
        taxPercent: 7.5,
      },
      {
        id: 'line-2',
        description: 'Support',
        quantity: 1,
        unitPriceMinor: 10_000,
        taxPercent: 7.5,
      },
    ],
    discountPercent: 10,
    shippingMinor: 2_500,
    notes: '',
    terms: '',
    amountPaidMinor: 0,
    ...overrides,
  }
}

describe('invoice totals source of truth', () => {
  it('calculates subtotal, discount, tax and total consistently', () => {
    const invoice = makeInvoice()
    const totals = calculateInvoiceTotals(invoice)

    expect(totals.subtotalMinor).toBe(40_000)
    expect(totals.discountMinor).toBe(4_000)
    expect(totals.taxMinor).toBe(2_700)
    expect(totals.totalMinor).toBe(41_200)
    expect(totals.balanceDueMinor).toBe(41_200)
  })
})

describe('deposit flow calculations', () => {
  it('computes remaining balance from final total, not subtotal', () => {
    const invoice = makeInvoice()
    const summary = calculatePaymentSummary(invoice, 12_000)

    expect(summary.totalDueMinor).toBe(41_200)
    expect(summary.outstandingMinor).toBe(41_200)
    expect(summary.nextPaidMinor).toBe(12_000)
    expect(summary.nextBalanceMinor).toBe(29_200)
  })

  it('clamps applied amount to avoid negative balances', () => {
    const invoice = makeInvoice()
    const summary = calculatePaymentSummary(invoice, 50_000)

    expect(summary.appliedMinor).toBe(41_200)
    expect(summary.nextPaidMinor).toBe(41_200)
    expect(summary.nextBalanceMinor).toBe(0)
  })
})

describe('full payment validation', () => {
  it('accepts full payment only when amount matches outstanding exactly', () => {
    const invoice = makeInvoice({ amountPaidMinor: 10_000 })
    const exact = calculatePaymentSummary(invoice, 31_200)
    const short = calculatePaymentSummary(invoice, 31_100)

    expect(validatePaymentEntry('full', exact)).toBeNull()
    expect(validatePaymentEntry('full', short)).toBe(
      'Full Payment amount must exactly match the remaining balance.',
    )
  })

  it('rejects amount above outstanding in both payment modes', () => {
    const invoice = makeInvoice({ amountPaidMinor: 20_000 })
    const summary = calculatePaymentSummary(invoice, 30_000)

    expect(validatePaymentEntry('deposit', summary)).toBe(
      'Payment amount cannot be greater than the remaining balance.',
    )
    expect(validatePaymentEntry('full', summary)).toBe(
      'Payment amount cannot be greater than the remaining balance.',
    )
  })

  it('marks fully paid invoices as non-payable', () => {
    const invoice = makeInvoice({ amountPaidMinor: 41_200 })
    const summary = calculatePaymentSummary(invoice, 100)

    expect(summary.outstandingMinor).toBe(0)
    expect(validatePaymentEntry('deposit', summary)).toBe(
      'This invoice is already fully paid.',
    )
  })

  it('rejects zero or negative entered payment amounts', () => {
    const invoice = makeInvoice()
    const zero = calculatePaymentSummary(invoice, 0)
    const negative = calculatePaymentSummary(invoice, -1_000)

    expect(validatePaymentEntry('deposit', zero)).toBe(
      'Payment amount must be greater than zero.',
    )
    expect(validatePaymentEntry('full', negative)).toBe(
      'Payment amount must be greater than zero.',
    )
  })
})
