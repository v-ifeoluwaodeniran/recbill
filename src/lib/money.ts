import type { InvoiceDraft } from '../types'

export interface InvoiceTotals {
  subtotalMinor: number
  discountMinor: number
  taxMinor: number
  totalMinor: number
  balanceDueMinor: number
}

export interface PaymentSummary {
  totalDueMinor: number
  alreadyPaidMinor: number
  outstandingMinor: number
  enteredMinor: number
  appliedMinor: number
  nextPaidMinor: number
  nextBalanceMinor: number
}

export type PaymentIntent = 'deposit' | 'full'

const MINOR_UNITS_PER_MAJOR = 100

export const parseMinorUnitsFromInput = (raw: string): number => {
  const amount = Number.parseFloat(raw)
  if (!Number.isFinite(amount) || amount < 0) {
    return 0
  }

  return Math.round(amount * MINOR_UNITS_PER_MAJOR)
}

const safeInt = (value: number): number => {
  if (!Number.isFinite(value) || value < 0) {
    return 0
  }

  return Math.round(value)
}

const lineTotalMinor = (quantity: number, unitPriceMinor: number): number => {
  if (!Number.isFinite(quantity) || quantity < 0 || quantity > 1_000_000) {
    return 0
  }

  return Math.round(quantity * safeInt(unitPriceMinor))
}

export const calculateInvoiceTotals = (invoice: InvoiceDraft): InvoiceTotals => {
  const subtotalMinor = safeInt(
    invoice.lines.reduce((sum, line) => {
      return sum + lineTotalMinor(line.quantity, line.unitPriceMinor)
    }, 0),
  )

  const discountPercent = Math.max(0, Math.min(100, invoice.discountPercent || 0))
  const discountMinor = safeInt((subtotalMinor * discountPercent) / 100)

  const taxableBaseMinor = Math.max(0, subtotalMinor - discountMinor)
  const taxRatePercent = Math.max(0, Math.min(100, invoice.lines[0]?.taxPercent ?? 0))
  const taxMinor = safeInt((taxableBaseMinor * taxRatePercent) / 100)

  const totalMinor = safeInt(
    taxableBaseMinor + taxMinor + safeInt(invoice.shippingMinor),
  )
  const amountPaidMinor = safeInt(invoice.amountPaidMinor)
  const balanceDueMinor = Math.max(0, totalMinor - amountPaidMinor)

  return {
    subtotalMinor,
    discountMinor,
    taxMinor,
    totalMinor,
    balanceDueMinor,
  }
}

export const calculatePaymentSummary = (
  invoice: InvoiceDraft,
  enteredMinorRaw: number,
): PaymentSummary => {
  const totals = calculateInvoiceTotals(invoice)
  const totalDueMinor = totals.totalMinor
  const alreadyPaidMinor = Math.min(safeInt(invoice.amountPaidMinor), totalDueMinor)
  const outstandingMinor = Math.max(0, totalDueMinor - alreadyPaidMinor)
  const enteredMinor = safeInt(enteredMinorRaw)
  const appliedMinor = Math.min(enteredMinor, outstandingMinor)
  const nextPaidMinor = Math.min(totalDueMinor, alreadyPaidMinor + appliedMinor)
  const nextBalanceMinor = Math.max(0, totalDueMinor - nextPaidMinor)

  return {
    totalDueMinor,
    alreadyPaidMinor,
    outstandingMinor,
    enteredMinor,
    appliedMinor,
    nextPaidMinor,
    nextBalanceMinor,
  }
}

export const validatePaymentEntry = (
  intent: PaymentIntent,
  summary: PaymentSummary,
): string | null => {
  if (summary.outstandingMinor <= 0) {
    return 'This invoice is already fully paid.'
  }

  if (summary.enteredMinor <= 0) {
    return 'Payment amount must be greater than zero.'
  }

  if (summary.enteredMinor > summary.outstandingMinor) {
    return 'Payment amount cannot be greater than the remaining balance.'
  }

  if (intent === 'full' && summary.enteredMinor !== summary.outstandingMinor) {
    return 'Full Payment amount must exactly match the remaining balance.'
  }

  return null
}

export const formatMoney = (minor: number, currency: string): string => {
  const safeCurrency = currency.trim().toUpperCase() || 'USD'
  return new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: safeCurrency,
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  }).format(safeInt(minor) / MINOR_UNITS_PER_MAJOR)
}
