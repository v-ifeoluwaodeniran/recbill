import { describe, expect, it } from 'vitest'
import {
  calculateInvoiceTotals,
  calculatePaymentSummary,
  validatePaymentEntry,
} from './money'
import type { InvoiceDraft } from '../types'

const makeInvoice = (overrides: Partial<InvoiceDraft> = {}): InvoiceDraft => {
  return {
    id: 'inv-2',
    number: 'INV-0099',
    currency: 'NGN',
    issueDate: '2026-12-14',
    dueDate: '2026-12-21',
    customerName: 'Globex',
    customerEmail: '',
    customerPhone: '',
    customerAddress: '',
    lines: [
      {
        id: 'line-1',
        description: 'Service A',
        quantity: 3,
        unitPriceMinor: 20_000,
        taxPercent: 5,
      },
    ],
    discountPercent: 10,
    shippingMinor: 5_000,
    notes: '',
    terms: '',
    amountPaidMinor: 0,
    ...overrides,
  }
}

describe('invoice-payment-pdf consistency', () => {
  it('keeps remaining balance aligned between payment summary and invoice totals after deposit', () => {
    const invoice = makeInvoice()
    const summary = calculatePaymentSummary(invoice, 30_000)

    expect(validatePaymentEntry('deposit', summary)).toBeNull()

    const updatedInvoice: InvoiceDraft = {
      ...invoice,
      amountPaidMinor: summary.nextPaidMinor,
    }

    const updatedTotals = calculateInvoiceTotals(updatedInvoice)
    expect(updatedTotals.balanceDueMinor).toBe(summary.nextBalanceMinor)
  })

  it('full payment produces a zero balance in both payment summary and invoice totals', () => {
    const invoice = makeInvoice({ amountPaidMinor: 20_000 })
    const outstanding = calculatePaymentSummary(invoice, 0).outstandingMinor
    const summary = calculatePaymentSummary(invoice, outstanding)

    expect(validatePaymentEntry('full', summary)).toBeNull()
    expect(summary.nextBalanceMinor).toBe(0)

    const updatedInvoice: InvoiceDraft = {
      ...invoice,
      amountPaidMinor: summary.nextPaidMinor,
    }

    const updatedTotals = calculateInvoiceTotals(updatedInvoice)
    expect(updatedTotals.balanceDueMinor).toBe(0)
  })

  it('stays consistent across multiple partial payments', () => {
    const invoice = makeInvoice()

    const first = calculatePaymentSummary(invoice, 20_000)
    expect(validatePaymentEntry('deposit', first)).toBeNull()

    const afterFirst: InvoiceDraft = {
      ...invoice,
      amountPaidMinor: first.nextPaidMinor,
    }

    const second = calculatePaymentSummary(afterFirst, 10_000)
    expect(validatePaymentEntry('deposit', second)).toBeNull()

    const afterSecond: InvoiceDraft = {
      ...afterFirst,
      amountPaidMinor: second.nextPaidMinor,
    }

    const totalsAfterSecond = calculateInvoiceTotals(afterSecond)
    expect(totalsAfterSecond.balanceDueMinor).toBe(second.nextBalanceMinor)

    const remainingAfterSecond = calculatePaymentSummary(afterSecond, 0).outstandingMinor
    const final = calculatePaymentSummary(afterSecond, remainingAfterSecond)
    expect(validatePaymentEntry('full', final)).toBeNull()

    const paidOff: InvoiceDraft = {
      ...afterSecond,
      amountPaidMinor: final.nextPaidMinor,
    }

    const finalTotals = calculateInvoiceTotals(paidOff)
    expect(finalTotals.balanceDueMinor).toBe(0)
  })
})
