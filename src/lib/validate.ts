import { DEFAULT_BUSINESS_PROFILE, ISO_4217_ALLOW_LIST } from '../config'
import type {
  AppState,
  BusinessProfile,
  CurrencyCode,
  InvoiceDraft,
  InvoiceLine,
  InvoiceRecord,
  PaymentRecord,
  ReceiptRecord,
} from '../types'

const toSafeString = (value: unknown, maxLen: number): string => {
  if (typeof value !== 'string') {
    return ''
  }
  return value.trim().slice(0, maxLen)
}

const toSafeStringPreserveWhitespace = (value: unknown, maxLen: number): string => {
  if (typeof value !== 'string') {
    return ''
  }
  return value.slice(0, maxLen)
}

const clampNumber = (value: unknown, min: number, max: number): number => {
  const numeric = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numeric)) {
    return min
  }
  return Math.min(max, Math.max(min, numeric))
}

const todayIso = (): string => {
  const now = new Date()
  const y = now.getUTCFullYear()
  const m = String(now.getUTCMonth() + 1).padStart(2, '0')
  const d = String(now.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const addDaysIso = (iso: string, days: number): string => {
  const base = new Date(`${iso}T00:00:00Z`)
  if (Number.isNaN(base.valueOf())) {
    return iso
  }
  base.setUTCDate(base.getUTCDate() + days)
  const y = base.getUTCFullYear()
  const m = String(base.getUTCMonth() + 1).padStart(2, '0')
  const d = String(base.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export const nowIso = (): string => {
  return new Date().toISOString()
}

const safeDate = (value: unknown, fallback: string): string => {
  const text = toSafeString(value, 20)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) {
    return fallback
  }
  const date = new Date(`${text}T00:00:00Z`)
  if (Number.isNaN(date.valueOf())) {
    return fallback
  }
  if (date.getUTCFullYear() < 2000 || date.getUTCFullYear() > 2100) {
    return fallback
  }
  return text
}

const sanitizeLine = (line: Partial<InvoiceLine> | undefined): InvoiceLine => {
  return {
    id: toSafeString(line?.id, 100) || crypto.randomUUID(),
    description: toSafeStringPreserveWhitespace(line?.description, 500),
    quantity: clampNumber(line?.quantity, 0, 1_000_000),
    unitPriceMinor: Math.round(clampNumber(line?.unitPriceMinor, 0, 1_000_000_000_000)),
    taxPercent: clampNumber(line?.taxPercent ?? 0, 0, 100),
  }
}

export const clampCurrency = (value: unknown): CurrencyCode => {
  const candidate = toSafeString(value, 3).toUpperCase() as CurrencyCode
  if (ISO_4217_ALLOW_LIST.includes(candidate)) {
    return candidate
  }
  return 'NGN'
}

export const sanitizeBusinessProfile = (
  business: Partial<BusinessProfile> | undefined,
): BusinessProfile => {
  return {
    ...DEFAULT_BUSINESS_PROFILE,
    name: toSafeStringPreserveWhitespace(business?.name, 200),
    address: toSafeString(business?.address, 500),
    email: toSafeString(business?.email, 200),
    bankName: toSafeStringPreserveWhitespace(business?.bankName, 200),
    accountName: toSafeStringPreserveWhitespace(business?.accountName, 200),
    accountNumber: toSafeString(business?.accountNumber, 64),
    phone: toSafeString(business?.phone, 200),
    website: toSafeString(business?.website, 200),
    taxId: toSafeString(business?.taxId, 200),
    currency: clampCurrency(business?.currency),
    defaultTaxRatePercent: clampNumber(business?.defaultTaxRatePercent, 0, 100),
    paymentTermsDays: clampNumber(business?.paymentTermsDays, 0, 365),
    paymentInstructions: toSafeString(business?.paymentInstructions, 2000),
    footerNote: toSafeString(business?.footerNote, 2000),
    invoicePrefix: toSafeString(business?.invoicePrefix, 12) || 'INV-',
    receiptPrefix: toSafeString(business?.receiptPrefix, 12) || 'RCT-',
  }
}

export const blankInvoice = (currency: CurrencyCode): InvoiceDraft => {
  const issueDate = todayIso()
  return {
    id: crypto.randomUUID(),
    number: 'INV-0001',
    currency,
    issueDate,
    dueDate: addDaysIso(issueDate, 14),
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    customerAddress: '',
    lines: [
      {
        id: crypto.randomUUID(),
        description: '',
        quantity: 1,
        unitPriceMinor: 0,
      },
    ],
    discountPercent: 0,
    shippingMinor: 0,
    notes: '',
    terms: '',
    amountPaidMinor: 0,
  }
}

export const invoiceNumberFromSeq = (prefix: string, sequence: number): string => {
  return `${prefix}${String(Math.max(1, sequence)).padStart(4, '0')}`
}

export const receiptNumberFromSeq = (prefix: string, sequence: number): string => {
  return `${prefix}${String(Math.max(1, sequence)).padStart(4, '0')}`
}

const sanitizePayment = (payment: Partial<PaymentRecord> | undefined): PaymentRecord => {
  return {
    id: toSafeString(payment?.id, 100) || crypto.randomUUID(),
    paymentDate: safeDate(payment?.paymentDate, todayIso()),
    method:
      payment?.method === 'cash' ||
      payment?.method === 'bank_transfer' ||
      payment?.method === 'card' ||
      payment?.method === 'mobile_money' ||
      payment?.method === 'other'
        ? payment.method
        : 'other',
    amountMinor: Math.round(clampNumber(payment?.amountMinor, 0, 1_000_000_000_000)),
    reference: toSafeString(payment?.reference, 200),
  }
}

export const sanitizeInvoiceRecord = (
  invoice: Partial<InvoiceRecord> | undefined,
): InvoiceRecord => {
  const draft = sanitizeInvoiceDraft(invoice)
  const payments = Array.isArray(invoice?.payments)
    ? invoice.payments.slice(0, 100).map((payment) => sanitizePayment(payment))
    : []

  return {
    ...draft,
    createdAt: toSafeString(invoice?.createdAt, 40) || nowIso(),
    updatedAt: toSafeString(invoice?.updatedAt, 40) || nowIso(),
    payments,
    manualStatus:
      invoice?.manualStatus === 'Draft' || invoice?.manualStatus === 'Sent'
        ? invoice.manualStatus
        : 'Draft',
  }
}

export const sanitizeReceiptRecord = (
  receipt: Partial<ReceiptRecord> | undefined,
): ReceiptRecord => {
  return {
    id: toSafeString(receipt?.id, 100) || crypto.randomUUID(),
    number: toSafeString(receipt?.number, 50) || 'RCT-0001',
    invoiceId: toSafeString(receipt?.invoiceId, 100),
    invoiceNumber: toSafeString(receipt?.invoiceNumber, 50),
    currency: clampCurrency(receipt?.currency),
    paymentId: toSafeString(receipt?.paymentId, 100),
    paymentDate: safeDate(receipt?.paymentDate, todayIso()),
    paymentMethod:
      receipt?.paymentMethod === 'cash' ||
      receipt?.paymentMethod === 'bank_transfer' ||
      receipt?.paymentMethod === 'card' ||
      receipt?.paymentMethod === 'mobile_money' ||
      receipt?.paymentMethod === 'other'
        ? receipt.paymentMethod
        : 'other',
    paidAmountMinor: Math.round(clampNumber(receipt?.paidAmountMinor, 0, 1_000_000_000_000)),
    cumulativePaidMinor: Math.round(
      clampNumber(receipt?.cumulativePaidMinor, 0, 1_000_000_000_000),
    ),
    remainingBalanceMinor: Math.round(
      clampNumber(receipt?.remainingBalanceMinor, 0, 1_000_000_000_000),
    ),
    reference: toSafeString(receipt?.reference, 200),
    createdAt: toSafeString(receipt?.createdAt, 40) || nowIso(),
  }
}

const legacyToModernState = (legacy: {
  business?: BusinessProfile
  invoice?: InvoiceDraft
  hasSeenNotice?: boolean
}): AppState => {
  const business = sanitizeBusinessProfile(legacy.business)
  const invoice = sanitizeInvoiceRecord({
    ...legacy.invoice,
    number:
      legacy.invoice?.number || invoiceNumberFromSeq(business.invoicePrefix, 1),
  })

  return {
    business,
    invoices: [invoice],
    receipts: [],
    activeInvoiceId: invoice.id,
    nextInvoiceSeq: 2,
    nextReceiptSeq: 1,
    hasSeenNotice: Boolean(legacy.hasSeenNotice),
  }
}

export const createInitialState = (business: BusinessProfile): AppState => {
  const invoice = sanitizeInvoiceRecord({
    ...blankInvoice(business.currency),
    number: invoiceNumberFromSeq(business.invoicePrefix, 1),
  })

  return {
    business,
    invoices: [invoice],
    receipts: [],
    activeInvoiceId: invoice.id,
    nextInvoiceSeq: 2,
    nextReceiptSeq: 1,
    hasSeenNotice: false,
  }
}

export const sanitizeAppState = (raw: unknown): AppState => {
  if (!raw || typeof raw !== 'object') {
    return createInitialState(sanitizeBusinessProfile(undefined))
  }

  const candidate = raw as Partial<AppState> & {
    invoice?: InvoiceDraft
  }

  if (candidate.invoice) {
    return legacyToModernState(candidate)
  }

  const business = sanitizeBusinessProfile(candidate.business)
  const invoices = Array.isArray(candidate.invoices)
    ? candidate.invoices.map((invoice) => sanitizeInvoiceRecord(invoice)).slice(0, 500)
    : []
  const safeInvoices = invoices.length > 0 ? invoices : [
    sanitizeInvoiceRecord({
      ...blankInvoice(business.currency),
      number: invoiceNumberFromSeq(business.invoicePrefix, 1),
    }),
  ]
  const activeInvoiceId = toSafeString(candidate.activeInvoiceId, 100)
  const activeId = safeInvoices.some((invoice) => invoice.id === activeInvoiceId)
    ? activeInvoiceId
    : safeInvoices[0].id
  const receipts = Array.isArray(candidate.receipts)
    ? candidate.receipts.map((receipt) => sanitizeReceiptRecord(receipt)).slice(0, 2000)
    : []

  return {
    business,
    invoices: safeInvoices,
    receipts,
    activeInvoiceId: activeId,
    nextInvoiceSeq: Math.max(
      1,
      Math.round(clampNumber(candidate.nextInvoiceSeq, 1, 1_000_000)),
    ),
    nextReceiptSeq: Math.max(
      1,
      Math.round(clampNumber(candidate.nextReceiptSeq, 1, 1_000_000)),
    ),
    hasSeenNotice: Boolean(candidate.hasSeenNotice),
  }
}

export const sanitizeInvoiceDraft = (
  invoice: Partial<InvoiceDraft> | undefined,
): InvoiceDraft => {
  const issueDate = safeDate(invoice?.issueDate, todayIso())
  const lines = Array.isArray(invoice?.lines)
    ? invoice.lines.slice(0, 200).map((line) => sanitizeLine(line))
    : []

  return {
    id: toSafeString(invoice?.id, 100) || crypto.randomUUID(),
    number: toSafeString(invoice?.number, 50) || 'INV-0001',
    currency: clampCurrency(invoice?.currency),
    issueDate,
    dueDate: safeDate(invoice?.dueDate, addDaysIso(issueDate, 14)),
    customerName: toSafeStringPreserveWhitespace(invoice?.customerName, 200),
    customerEmail: toSafeString(invoice?.customerEmail, 200),
    customerPhone: toSafeString(invoice?.customerPhone, 200),
    customerAddress: toSafeString(invoice?.customerAddress, 500),
    lines: lines.length > 0 ? lines : [sanitizeLine(undefined)],
    discountPercent: clampNumber(invoice?.discountPercent, 0, 100),
    shippingMinor: Math.round(clampNumber(invoice?.shippingMinor, 0, 1_000_000_000_000)),
    notes: toSafeString(invoice?.notes, 2000),
    terms: toSafeString(invoice?.terms, 2000),
    amountPaidMinor: Math.round(clampNumber(invoice?.amountPaidMinor, 0, 1_000_000_000_000)),
  }
}

export type { AppState, InvoiceLine }
