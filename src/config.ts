import type { BusinessProfile, CurrencyCode } from './types'

export const REPORT_ABUSE_EMAIL = 'abuse@example.com'

export const ISO_4217_ALLOW_LIST: CurrencyCode[] = [
  'USD',
  'EUR',
  'GBP',
  'NGN',
  'KES',
  'GHS',
  'ZAR',
]

export const DEFAULT_BUSINESS_PROFILE: BusinessProfile = {
  name: '',
  address: '',
  email: '',
  bankName: '',
  accountName: '',
  accountNumber: '',
  phone: '',
  website: '',
  taxId: '',
  currency: 'NGN',
  defaultTaxRatePercent: 0,
  paymentTermsDays: 14,
  paymentInstructions: '',
  footerNote: '',
  invoicePrefix: 'INV-',
  receiptPrefix: 'RCT-',
}
