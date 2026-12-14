export type CurrencyCode =
  | 'USD'
  | 'EUR'
  | 'GBP'
  | 'NGN'
  | 'KES'
  | 'GHS'
  | 'ZAR'

export interface BusinessProfile {
  name: string
  address: string
  email: string
  bankName: string
  accountName: string
  accountNumber: string
  phone: string
  website: string
  taxId: string
  currency: CurrencyCode
  defaultTaxRatePercent: number
  paymentTermsDays: number
  paymentInstructions: string
  footerNote: string
  invoicePrefix: string
  receiptPrefix: string
}

export interface InvoiceLine {
  id: string
  description: string
  quantity: number
  unitPriceMinor: number
  taxPercent?: number
}

export interface InvoiceDraft {
  id: string
  number: string
  currency: CurrencyCode
  issueDate: string
  dueDate: string
  customerName: string
  customerEmail: string
  customerPhone: string
  customerAddress: string
  lines: InvoiceLine[]
  discountPercent: number
  shippingMinor: number
  notes: string
  terms: string
  amountPaidMinor: number
}

export type InvoiceStatus =
  | 'Draft'
  | 'Sent'
  | 'Partially Paid'
  | 'Paid'
  | 'Overdue'

export interface PaymentRecord {
  id: string
  paymentDate: string
  method: 'cash' | 'bank_transfer' | 'card' | 'mobile_money' | 'other'
  amountMinor: number
  reference: string
}

export interface InvoiceRecord extends InvoiceDraft {
  createdAt: string
  updatedAt: string
  payments: PaymentRecord[]
  manualStatus: 'Draft' | 'Sent'
}

export interface ReceiptRecord {
  id: string
  number: string
  invoiceId: string
  invoiceNumber: string
  currency: CurrencyCode
  paymentId: string
  paymentDate: string
  paymentMethod: PaymentRecord['method']
  paidAmountMinor: number
  cumulativePaidMinor: number
  remainingBalanceMinor: number
  reference: string
  createdAt: string
}

export interface AppState {
  business: BusinessProfile
  invoices: InvoiceRecord[]
  receipts: ReceiptRecord[]
  activeInvoiceId: string
  nextInvoiceSeq: number
  nextReceiptSeq: number
  hasSeenNotice: boolean
}
