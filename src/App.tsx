import { useEffect, useMemo, useState } from 'react'
import './App.css'
import { DEFAULT_BUSINESS_PROFILE, ISO_4217_ALLOW_LIST } from './config'
import { appDb } from './lib/db'
import {
  calculatePaymentSummary,
  calculateInvoiceTotals,
  formatMoney,
  parseMinorUnitsFromInput,
  validatePaymentEntry,
} from './lib/money'
import {
  clampCurrency,
  createInitialState,
  invoiceNumberFromSeq,
  nowIso,
  receiptNumberFromSeq,
  sanitizeAppState,
  sanitizeBusinessProfile,
  sanitizeInvoiceRecord,
  type AppState,
  type InvoiceLine,
} from './lib/validate'
import type { InvoiceRecord, InvoiceStatus, PaymentRecord } from './types'

const getInvoiceStatus = (invoice: InvoiceRecord): InvoiceStatus => {
  const totals = calculateInvoiceTotals(invoice)
  if (totals.balanceDueMinor <= 0) {
    return 'Paid'
  }

  if (invoice.amountPaidMinor > 0) {
    return 'Partially Paid'
  }

  const today = new Date()
  const due = new Date(`${invoice.dueDate}T00:00:00Z`)
  if (!Number.isNaN(due.valueOf()) && due < today && invoice.manualStatus === 'Sent') {
    return 'Overdue'
  }

  return invoice.manualStatus
}

const PAYMENT_METHOD_OPTIONS: Array<{
  value: PaymentRecord['method']
  label: string
}> = [
  { value: 'cash', label: 'Cash' },
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'card', label: 'Card' },
  { value: 'mobile_money', label: 'Mobile Money' },
  { value: 'other', label: 'Other' },
]

const todayLocalIso = (): string => {
  const now = new Date()
  const year = now.getFullYear()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

interface PendingReceiptDraft {
  invoiceId: string
  invoiceNumber: string
  currency: InvoiceRecord['currency']
  payment: PaymentRecord
  cumulativePaidMinor: number
  remainingBalanceMinor: number
}

interface FinalizedReceiptInfo {
  id: string
  number: string
  customerName: string
}

const sanitizeFilenameToken = (value: string): string => {
  const withoutControlChars = Array.from(value)
    .map((char) => {
      const code = char.charCodeAt(0)
      return code < 32 ? ' ' : char
    })
    .join('')

  const cleaned = withoutControlChars
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

  const compact = cleaned.replace(/[^A-Za-z0-9]/g, '')
  return compact || 'Unknown'
}

const makeReceiptPrintTitle = (receiptNumber: string, customerName: string): string => {
  return `${sanitizeFilenameToken(receiptNumber)}_${sanitizeFilenameToken(customerName)}`
}

function App() {
  const baseUrl = import.meta.env.BASE_URL
  const logoCandidates = [
    `${baseUrl}recbill-logo.png`,
    `${baseUrl}recbill-logo.webp`,
    `${baseUrl}recbill-logo.jpg`,
    `${baseUrl}logo.png`,
    `${baseUrl}logo.jpg`,
  ]
  const [state, setState] = useState<AppState>(createInitialState(DEFAULT_BUSINESS_PROFILE))
  const [isSaving, setIsSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<'All' | InvoiceStatus>('All')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [paymentAmountInput, setPaymentAmountInput] = useState('')
  const [paymentMethod, setPaymentMethod] = useState<PaymentRecord['method']>('bank_transfer')
  const [paymentDate, setPaymentDate] = useState(() => todayLocalIso())
  const [paymentReference, setPaymentReference] = useState('')
  const [paymentIntent, setPaymentIntent] = useState<'deposit' | 'full' | null>(null)
  const [mobileEditorSection, setMobileEditorSection] = useState<
    'business' | 'invoice' | 'payment' | 'receipt'
  >('invoice')
  const [isPhoneViewport, setIsPhoneViewport] = useState(() =>
    window.matchMedia('(max-width: 700px)').matches,
  )
  const [activeView, setActiveView] = useState<'invoice' | 'dashboard'>('invoice')
  const [formError, setFormError] = useState<string | null>(null)
  const [lineDrafts, setLineDrafts] = useState<Record<string, { quantity?: string; amount?: string }>>({})
  const [printTarget, setPrintTarget] = useState<
    | { kind: 'invoice'; id: string }
    | { kind: 'receipt'; id: string }
    | null
  >(null)
  const [logoIndex, setLogoIndex] = useState(0)
  const [pendingReceipt, setPendingReceipt] = useState<PendingReceiptDraft | null>(null)

  const productSuggestions = useMemo(() => {
    const names = new Set<string>()
    for (const invoice of state.invoices) {
      for (const line of invoice.lines) {
        const name = line.description.trim()
        if (name.length > 0) {
          names.add(name)
        }
      }
    }
    return Array.from(names).slice(0, 80)
  }, [state.invoices])

  useEffect(() => {
    let isMounted = true
    appDb
      .get<AppState>('app-state')
      .then((saved) => {
        if (!saved || !isMounted) {
          return
        }

        setState(sanitizeAppState(saved))
      })
      .catch(() => {
        if (isMounted) {
          setSaveError('Could not load saved data.')
        }
      })

    return () => {
      isMounted = false
    }
  }, [])

  useEffect(() => {
    const onAfterPrint = () => {
      setPrintTarget(null)
    }
    window.addEventListener('afterprint', onAfterPrint)
    return () => {
      window.removeEventListener('afterprint', onAfterPrint)
    }
  }, [])

  useEffect(() => {
    const mediaQuery = window.matchMedia('(max-width: 700px)')
    const onChange = (event: MediaQueryListEvent) => {
      setIsPhoneViewport(event.matches)
    }

    mediaQuery.addEventListener('change', onChange)
    return () => {
      mediaQuery.removeEventListener('change', onChange)
    }
  }, [])

  const activeInvoice = useMemo(() => {
    return (
      state.invoices.find((invoice) => invoice.id === state.activeInvoiceId) ||
      state.invoices[0]
    )
  }, [state.invoices, state.activeInvoiceId])

  const totals = useMemo(() => {
    return calculateInvoiceTotals(activeInvoice)
  }, [activeInvoice])

  const enteredPaymentMinor = parseMinorUnitsFromInput(paymentAmountInput)
  const paymentSummary = useMemo(() => {
    return calculatePaymentSummary(activeInvoice, enteredPaymentMinor)
  }, [activeInvoice, enteredPaymentMinor])

  const updateAndSave = async (next: AppState): Promise<void> => {
    setState(next)
    setIsSaving(true)
    setSaveError(null)
    try {
      await appDb.set('app-state', next)
    } catch {
      setSaveError('Could not save locally. Check browser storage settings.')
    } finally {
      setIsSaving(false)
    }
  }

  const updateBusinessField = (field: keyof AppState['business'], value: string) => {
    const next = {
      ...state,
      business: sanitizeBusinessProfile({ ...state.business, [field]: value }),
    }
    void updateAndSave(next)
  }

  const updateInvoiceRecord = (updater: (invoice: InvoiceRecord) => InvoiceRecord): void => {
    const nextInvoices = state.invoices.map((invoice) => {
      if (invoice.id !== activeInvoice.id) {
        return invoice
      }

      const updated = sanitizeInvoiceRecord(updater(invoice))
      return {
        ...updated,
        updatedAt: nowIso(),
      }
    })

    if (paymentIntent === 'full') {
      const updatedActiveInvoice =
        nextInvoices.find((invoice) => invoice.id === activeInvoice.id) || activeInvoice
      const fullOutstandingMinor = calculatePaymentSummary(updatedActiveInvoice, 0).outstandingMinor
      setPaymentAmountInput((fullOutstandingMinor / 100).toFixed(2))
    }

    const next = { ...state, invoices: nextInvoices }
    void updateAndSave(next)
  }

  const updateInvoiceField = (field: keyof InvoiceRecord, value: string) => {
    updateInvoiceRecord((invoice) => ({ ...invoice, [field]: value }))
  }

  const updateLine = (lineId: string, field: keyof InvoiceLine, value: string): void => {
    const nextLines = activeInvoice.lines.map((line) => {
      if (line.id !== lineId) {
        return line
      }

      if (field === 'unitPriceMinor') {
        return {
          ...line,
          unitPriceMinor: parseMinorUnitsFromInput(value),
        }
      }

      if (field === 'quantity') {
        const quantity = Number.parseFloat(value)
        return {
          ...line,
          quantity: Number.isFinite(quantity) && quantity >= 0 ? quantity : 0,
        }
      }

      return {
        ...line,
        [field]: value,
      }
    })

    updateInvoiceRecord((invoice) => ({ ...invoice, lines: nextLines }))
  }

  const setLineDraft = (lineId: string, field: 'quantity' | 'amount', value: string): void => {
    setLineDrafts((prev) => ({
      ...prev,
      [lineId]: {
        ...prev[lineId],
        [field]: value,
      },
    }))
  }

  const commitLineDraft = (lineId: string, field: 'quantity' | 'amount'): void => {
    const draft = lineDrafts[lineId]?.[field] ?? ''
    if (field === 'quantity') {
      updateLine(lineId, 'quantity', draft)
    } else {
      updateLine(lineId, 'unitPriceMinor', draft)
    }

    setLineDrafts((prev) => {
      const current = prev[lineId]
      if (!current) {
        return prev
      }
      const nextEntry = { ...current }
      delete nextEntry[field]
      if (Object.keys(nextEntry).length === 0) {
        const next = { ...prev }
        delete next[lineId]
        return next
      }
      return {
        ...prev,
        [lineId]: nextEntry,
      }
    })
  }

  const addLine = (): void => {
    if (activeInvoice.lines.length >= 200) {
      return
    }
    updateInvoiceRecord((invoice) => ({
      ...invoice,
      lines: [
        ...invoice.lines,
        { id: crypto.randomUUID(), description: '', quantity: 1, unitPriceMinor: 0 },
      ],
    }))
  }

  const removeLine = (lineId: string): void => {
    if (activeInvoice.lines.length <= 1) {
      return
    }

    updateInvoiceRecord((invoice) => ({
      ...invoice,
      lines: invoice.lines.filter((line) => line.id !== lineId),
    }))
  }

  const createInvoice = (): void => {
    const seedInvoice = createInitialState(state.business).invoices[0]
    const number = invoiceNumberFromSeq(state.business.invoicePrefix, state.nextInvoiceSeq)
    const now = nowIso()
    const newInvoice = sanitizeInvoiceRecord({
      ...seedInvoice,
      id: crypto.randomUUID(),
      number,
      currency: state.business.currency,
      manualStatus: 'Draft',
      amountPaidMinor: 0,
      payments: [],
      createdAt: now,
      updatedAt: now,
    })

    const next = {
      ...state,
      invoices: [newInvoice, ...state.invoices],
      activeInvoiceId: newInvoice.id,
      nextInvoiceSeq: state.nextInvoiceSeq + 1,
    }

    setFormError(null)
    setPaymentAmountInput('')
    setPaymentMethod('bank_transfer')
    setPaymentDate(todayLocalIso())
    setPaymentReference('')
    setPaymentIntent(null)
    setPendingReceipt(null)
    setLineDrafts({})
    setMobileEditorSection('invoice')
    void updateAndSave(next)
  }

  const duplicateInvoice = (): void => {
    const number = invoiceNumberFromSeq(state.business.invoicePrefix, state.nextInvoiceSeq)
    const copy = sanitizeInvoiceRecord({
      ...activeInvoice,
      id: crypto.randomUUID(),
      number,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      amountPaidMinor: 0,
      payments: [],
      manualStatus: 'Draft',
    })
    const next = {
      ...state,
      invoices: [copy, ...state.invoices],
      activeInvoiceId: copy.id,
      nextInvoiceSeq: state.nextInvoiceSeq + 1,
    }
    void updateAndSave(next)
  }

  const deleteInvoice = (): void => {
    deleteInvoiceById(activeInvoice.id)
  }

  const deleteInvoiceById = (invoiceId: string): void => {
    const target = state.invoices.find((invoice) => invoice.id === invoiceId)
    if (!target) {
      return
    }
    const confirmed = window.confirm(`Delete invoice ${target.number}? This cannot be undone.`)
    if (!confirmed) {
      return
    }

    const kept = state.invoices.filter((invoice) => invoice.id !== invoiceId)
    if (kept.length === 0) {
      const replacement = sanitizeInvoiceRecord({
        ...createInitialState(state.business).invoices[0],
        id: crypto.randomUUID(),
        number: invoiceNumberFromSeq(state.business.invoicePrefix, state.nextInvoiceSeq),
        currency: state.business.currency,
        createdAt: nowIso(),
        updatedAt: nowIso(),
      })

      const reset = {
        ...state,
        invoices: [replacement],
        receipts: [],
        activeInvoiceId: replacement.id,
        nextInvoiceSeq: state.nextInvoiceSeq + 1,
      }
      void updateAndSave(reset)
      return
    }

    const next = {
      ...state,
      invoices: kept,
      receipts: state.receipts.filter((receipt) => receipt.invoiceId !== invoiceId),
      activeInvoiceId:
        state.activeInvoiceId === invoiceId ? kept[0].id : state.activeInvoiceId,
    }
    void updateAndSave(next)
  }

  const deleteReceiptById = (receiptId: string): void => {
    const target = state.receipts.find((receipt) => receipt.id === receiptId)
    if (!target) {
      return
    }

    const confirmed = window.confirm(`Delete receipt ${target.number}?`)
    if (!confirmed) {
      return
    }

    const next = {
      ...state,
      receipts: state.receipts.filter((receipt) => receipt.id !== receiptId),
    }
    void updateAndSave(next)
  }

  const createPendingReceipt = (): void => {
    setFormError(null)

    if (
      state.business.name.trim().length === 0 ||
      activeInvoice.customerName.trim().length === 0
    ) {
      setFormError('Business name and customer name are required.')
      return
    }

    if (!paymentIntent) {
      setFormError('Pick either Deposit or Full Payment before recording payment.')
      return
    }

    const validationError = validatePaymentEntry(paymentIntent, paymentSummary)
    if (validationError) {
      setFormError(validationError)
      return
    }

    const amountMinor = paymentSummary.enteredMinor

    const payment: PaymentRecord = {
      id: crypto.randomUUID(),
      paymentDate,
      method: paymentMethod,
      amountMinor,
      reference: paymentReference.slice(0, 200),
    }

    setPendingReceipt({
      invoiceId: activeInvoice.id,
      invoiceNumber: activeInvoice.number,
      currency: activeInvoice.currency,
      payment,
      cumulativePaidMinor: paymentSummary.nextPaidMinor,
      remainingBalanceMinor: paymentSummary.nextBalanceMinor,
    })

    setMobileEditorSection('receipt')
  }

  const finalizeReceipt = (): FinalizedReceiptInfo | null => {
    if (!pendingReceipt) {
      setFormError('Create a payment draft in the Invoice tab first.')
      return null
    }

    const receiptNumber = receiptNumberFromSeq(
      state.business.receiptPrefix,
      state.nextReceiptSeq,
    )

    const receipt = {
      id: crypto.randomUUID(),
      number: receiptNumber,
      invoiceId: pendingReceipt.invoiceId,
      invoiceNumber: pendingReceipt.invoiceNumber,
      currency: pendingReceipt.currency,
      paymentId: pendingReceipt.payment.id,
      paymentDate: pendingReceipt.payment.paymentDate,
      paymentMethod: pendingReceipt.payment.method,
      paidAmountMinor: pendingReceipt.payment.amountMinor,
      cumulativePaidMinor: pendingReceipt.cumulativePaidMinor,
      remainingBalanceMinor: pendingReceipt.remainingBalanceMinor,
      reference: pendingReceipt.payment.reference,
      createdAt: nowIso(),
    }

    const nextInvoices = state.invoices.map((invoice) => {
      if (invoice.id !== pendingReceipt.invoiceId) {
        return invoice
      }

      return sanitizeInvoiceRecord({
        ...invoice,
        amountPaidMinor: pendingReceipt.cumulativePaidMinor,
        payments: [...invoice.payments, pendingReceipt.payment],
        manualStatus: pendingReceipt.remainingBalanceMinor <= 0 ? 'Sent' : invoice.manualStatus,
        updatedAt: nowIso(),
      })
    })

    const receiptInvoice =
      state.invoices.find((invoice) => invoice.id === pendingReceipt.invoiceId) || null

    const next = {
      ...state,
      invoices: nextInvoices,
      receipts: [receipt, ...state.receipts],
      nextReceiptSeq: state.nextReceiptSeq + 1,
    }
    setPaymentAmountInput('')
    setPaymentReference('')
    setPaymentIntent(null)
    setPendingReceipt(null)
    setMobileEditorSection('payment')
    void updateAndSave(next)
    return {
      id: receipt.id,
      number: receipt.number,
      customerName: receiptInvoice?.customerName || 'Customer',
    }
  }

  const saveReceiptPdf = (): void => {
    const receipt = finalizeReceipt()
    if (!receipt) {
      return
    }
    startPrint(
      { kind: 'receipt', id: receipt.id },
      makeReceiptPrintTitle(receipt.number, receipt.customerName),
    )
  }

  const filteredInvoices = useMemo(() => {
    const q = search.trim().toLowerCase()
    return state.invoices.filter((invoice) => {
      const status = getInvoiceStatus(invoice)
      const searchable = `${invoice.number} ${invoice.customerName}`.toLowerCase()
      const issue = new Date(`${invoice.issueDate}T00:00:00Z`).valueOf()
      const from = dateFrom ? new Date(`${dateFrom}T00:00:00Z`).valueOf() : Number.NEGATIVE_INFINITY
      const to = dateTo ? new Date(`${dateTo}T23:59:59Z`).valueOf() : Number.POSITIVE_INFINITY

      return (
        (q.length === 0 || searchable.includes(q)) &&
        (statusFilter === 'All' || status === statusFilter) &&
        issue >= from &&
        issue <= to
      )
    })
  }, [state.invoices, search, statusFilter, dateFrom, dateTo])

  const printableInvoice = useMemo(() => {
    if (!printTarget || printTarget.kind !== 'invoice') {
      return null
    }
    return state.invoices.find((invoice) => invoice.id === printTarget.id) || null
  }, [printTarget, state.invoices])

  const printableReceipt = useMemo(() => {
    if (!printTarget || printTarget.kind !== 'receipt') {
      return null
    }
    return state.receipts.find((receipt) => receipt.id === printTarget.id) || null
  }, [printTarget, state.receipts])

  const printableReceiptInvoice = useMemo(() => {
    if (!printableReceipt) {
      return null
    }
    return state.invoices.find((invoice) => invoice.id === printableReceipt.invoiceId) || null
  }, [printableReceipt, state.invoices])

  const printableInvoiceTotals = useMemo(() => {
    if (!printableInvoice) {
      return null
    }
    return calculateInvoiceTotals(printableInvoice)
  }, [printableInvoice])

  const printableInvoiceLiveSummary = useMemo(() => {
    if (!printableInvoice || !printTarget || printTarget.kind !== 'invoice') {
      return null
    }

    const isActiveInvoice = printableInvoice.id === activeInvoice.id
    const hasDraftPayment = paymentIntent !== null && enteredPaymentMinor > 0
    if (!isActiveInvoice || !hasDraftPayment) {
      return null
    }

    return calculatePaymentSummary(printableInvoice, enteredPaymentMinor)
  }, [
    printableInvoice,
    printTarget,
    activeInvoice.id,
    paymentIntent,
    enteredPaymentMinor,
  ])

  const printableInvoicePaidMinor = useMemo(() => {
    if (!printableInvoiceTotals) {
      return 0
    }

    if (printableInvoiceLiveSummary) {
      return printableInvoiceLiveSummary.nextPaidMinor
    }

    if (!printableInvoice) {
      return 0
    }

    return Math.max(0, Math.min(printableInvoice.amountPaidMinor, printableInvoiceTotals.totalMinor))
  }, [printableInvoice, printableInvoiceTotals, printableInvoiceLiveSummary])

  const printableInvoiceBalanceDueMinor = useMemo(() => {
    if (printableInvoiceLiveSummary) {
      return printableInvoiceLiveSummary.nextBalanceMinor
    }

    if (!printableInvoiceTotals) {
      return 0
    }
    return Math.max(0, printableInvoiceTotals.totalMinor - printableInvoicePaidMinor)
  }, [
    printableInvoiceLiveSummary,
    printableInvoiceTotals,
    printableInvoicePaidMinor,
  ])

  const startPrint = (
    target: { kind: 'invoice'; id: string } | { kind: 'receipt'; id: string },
    printTitle?: string,
  ) => {
    setPrintTarget(target)
    const previousTitle = document.title
    if (printTitle && printTitle.trim().length > 0) {
      document.title = printTitle
    }
    window.setTimeout(() => {
      window.print()
      if (printTitle && printTitle.trim().length > 0) {
        window.setTimeout(() => {
          document.title = previousTitle
        }, 200)
      }
    }, 80)
  }

  const openInvoiceForEditing = (invoiceId: string): void => {
    setActiveView('invoice')
    setMobileEditorSection('invoice')
    setState((prev) => ({ ...prev, activeInvoiceId: invoiceId }))
    window.setTimeout(() => {
      document.getElementById('invoice-editor')?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      })
    }, 20)
  }

  const setPaymentPreset = (preset: 'deposit' | 'full'): void => {
    setPaymentIntent(preset)
    setFormError(null)
    if (preset === 'full') {
      const fullOutstandingMinor = calculatePaymentSummary(activeInvoice, 0).outstandingMinor
      setPaymentAmountInput((fullOutstandingMinor / 100).toFixed(2))
      return
    }

    setPaymentAmountInput('')
  }

  return (
    <main className="layout theme-tech-neon">
      <header className="topbar">
        <div className="brand">
          <img
            src={logoCandidates[logoIndex]}
            alt="Recbill logo"
            className="brand-logo"
            loading="eager"
            fetchPriority="high"
            decoding="async"
            onError={(event) => {
              if (logoIndex < logoCandidates.length - 1) {
                setLogoIndex((prev) => prev + 1)
                return
              }
              event.currentTarget.style.display = 'none'
            }}
          />
        </div>
        <div className="topbar-right">
          <nav className="view-nav" aria-label="Page sections">
            <button
              type="button"
              className={activeView === 'invoice' ? 'secondary active-choice' : 'secondary'}
              onClick={() => setActiveView('invoice')}
            >
              Invoice
            </button>
            <button
              type="button"
              className={activeView === 'dashboard' ? 'secondary active-choice' : 'secondary'}
              onClick={() => setActiveView('dashboard')}
            >
              Dashboard
            </button>
          </nav>
          <div className="status-pill" aria-live="polite">
            {isSaving ? 'Saving...' : 'Saved in this browser only'}
          </div>
        </div>
      </header>

      {!state.hasSeenNotice ? (
        <section className="notice" role="status">
          <p>
            First-run notice: Data is saved only in this browser profile. Back up often and avoid shared computers.
          </p>
          <button
            type="button"
            onClick={() => void updateAndSave({ ...state, hasSeenNotice: true })}
          >
            I understand
          </button>
        </section>
      ) : null}

      {saveError ? <p className="error-text">{saveError}</p> : null}
      {formError ? <p className="error-text">{formError}</p> : null}

      {activeView === 'invoice' ? (
        <section className="workspace">
          {isPhoneViewport ? (
            <nav className="mobile-editor-tabs" aria-label="Invoice editor sections">
              <button
                type="button"
                className={mobileEditorSection === 'business' ? 'secondary active-choice' : 'secondary'}
                onClick={() => setMobileEditorSection('business')}
              >
                Business
              </button>
              <button
                type="button"
                className={mobileEditorSection === 'invoice' ? 'secondary active-choice' : 'secondary'}
                onClick={() => setMobileEditorSection('invoice')}
              >
                Invoice
              </button>
              <button
                type="button"
                className={mobileEditorSection === 'payment' ? 'secondary active-choice' : 'secondary'}
                onClick={() => setMobileEditorSection('payment')}
              >
                Payment
              </button>
              <button
                type="button"
                className={mobileEditorSection === 'receipt' ? 'secondary active-choice' : 'secondary'}
                onClick={() => setMobileEditorSection('receipt')}
              >
                Receipt
              </button>
            </nav>
          ) : null}

          <form id="invoice-editor" className="panel" onSubmit={(event) => event.preventDefault()}>
            {isPhoneViewport && mobileEditorSection !== 'business' ? null : (
              <>
                <h2>Business Profile</h2>

            <label>
              Business Name <span className="required-mark">*</span>
              <input
                value={state.business.name}
                onChange={(event) => updateBusinessField('name', event.target.value)}
                maxLength={200}
                required
              />
            </label>

            <label>
              Business Email
              <input
                value={state.business.email}
                onChange={(event) => updateBusinessField('email', event.target.value)}
                maxLength={200}
              />
            </label>

            <label>
              Bank Name
              <input
                value={state.business.bankName}
                onChange={(event) => updateBusinessField('bankName', event.target.value)}
                maxLength={200}
              />
            </label>

            <label>
              Account Name
              <input
                value={state.business.accountName}
                onChange={(event) => updateBusinessField('accountName', event.target.value)}
                maxLength={200}
              />
            </label>

            <label>
              Account Number
              <input
                value={state.business.accountNumber}
                onChange={(event) => updateBusinessField('accountNumber', event.target.value)}
                maxLength={64}
              />
            </label>

                <label>
                  Currency
                  <select
                    value={state.business.currency}
                    onChange={(event) => {
                      const currency = clampCurrency(event.target.value)
                      void updateAndSave({
                        ...state,
                        business: sanitizeBusinessProfile({ ...state.business, currency }),
                        invoices: state.invoices.map((invoice) =>
                          sanitizeInvoiceRecord({ ...invoice, currency }),
                        ),
                      })
                    }}
                  >
                    {ISO_4217_ALLOW_LIST.map((code) => (
                      <option key={code} value={code}>
                        {code}
                      </option>
                    ))}
                  </select>
                </label>

                {isPhoneViewport ? (
                  <div className="flow-actions">
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => setMobileEditorSection('invoice')}
                    >
                      Next: Invoice
                    </button>
                  </div>
                ) : null}
              </>
            )}

            {isPhoneViewport && mobileEditorSection !== 'invoice' ? null : (
              <>
                <div className="invoice-head-row">
                  <h2 className="section-heading">Invoices</h2>
                  <button type="button" className="secondary" onClick={createInvoice}>
                    New Invoice
                  </button>
                </div>

          <label>
            Invoice Number
            <input
              value={activeInvoice.number}
              onChange={(event) => updateInvoiceField('number', event.target.value)}
              maxLength={50}
            />
          </label>

          <label>
            Customer Name <span className="required-mark">*</span>
            <input
              value={activeInvoice.customerName}
              onChange={(event) => updateInvoiceField('customerName', event.target.value)}
              maxLength={200}
              required
            />
          </label>

          <label>
            Due Date
            <input
              type="date"
              value={activeInvoice.dueDate}
              onChange={(event) => updateInvoiceField('dueDate', event.target.value)}
            />
          </label>

          <div className="line-items">
            <div className="line-items-head">
              <h3>Product Items</h3>
              <button type="button" onClick={addLine}>
                Add Line
              </button>
            </div>

            <div className="line-grid-labels" aria-hidden="true">
              <span>Product name</span>
              <span>Quantity</span>
              <span>Amount</span>
              <span></span>
            </div>

            {activeInvoice.lines.map((line) => (
              <div key={line.id} className="line-row">
                <input
                  aria-label="Product Item"
                  placeholder="Product name"
                  list="product-item-suggestions"
                  value={line.description}
                  onChange={(event) => updateLine(line.id, 'description', event.target.value)}
                  maxLength={500}
                />
                <input
                  aria-label="Product Quantity"
                  type="number"
                  placeholder="Quantity"
                  min="0"
                  max="1000000"
                  step="0.01"
                  value={lineDrafts[line.id]?.quantity ?? (line.quantity === 0 ? '' : String(line.quantity))}
                  onChange={(event) => setLineDraft(line.id, 'quantity', event.target.value)}
                  onBlur={() => commitLineDraft(line.id, 'quantity')}
                />
                <input
                  aria-label="Amount"
                  type="number"
                  placeholder="Amount"
                  min="0"
                  step="0.01"
                  value={lineDrafts[line.id]?.amount ?? (line.unitPriceMinor === 0 ? '' : String(line.unitPriceMinor / 100))}
                  onChange={(event) => setLineDraft(line.id, 'amount', event.target.value)}
                  onBlur={() => commitLineDraft(line.id, 'amount')}
                />
                <button type="button" onClick={() => removeLine(line.id)}>
                  Remove
                </button>
              </div>
            ))}
          </div>

          <datalist id="product-item-suggestions">
            {productSuggestions.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>

          <div className="invoice-totals-inline" aria-live="polite">
            <p>
              Subtotal: <strong>{formatMoney(totals.subtotalMinor, activeInvoice.currency)}</strong>
            </p>
            <p>
              Discount: <strong>{formatMoney(totals.discountMinor, activeInvoice.currency)}</strong>
            </p>
            <p>
              Tax: <strong>{formatMoney(totals.taxMinor, activeInvoice.currency)}</strong>
            </p>
            <p>
              Shipping/Charges: <strong>{formatMoney(activeInvoice.shippingMinor, activeInvoice.currency)}</strong>
            </p>
            <p>
              Final Amount Due: <strong>{formatMoney(totals.totalMinor, activeInvoice.currency)}</strong>
            </p>
          </div>

            {isPhoneViewport ? (
              <div className="flow-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setMobileEditorSection('business')}
                >
                  Back: Business
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setMobileEditorSection('payment')}
                >
                  Next: Payment
                </button>
              </div>
            ) : null}
              </>
            )}

            {isPhoneViewport && mobileEditorSection !== 'payment' ? null : (
              <>
            <h3>Payment</h3>
            <div className="payment-presets">
              <button
                type="button"
                className={paymentIntent === 'deposit' ? 'secondary active-choice' : 'secondary'}
                onClick={() => setPaymentPreset('deposit')}
              >
                Deposit
              </button>
              <button
                type="button"
                className={paymentIntent === 'full' ? 'secondary active-choice' : 'secondary'}
                onClick={() => setPaymentPreset('full')}
              >
                Full Payment
              </button>
              <p>
                Balance due:{' '}
                <strong>
                  {formatMoney(
                    paymentIntent === 'deposit'
                      ? paymentSummary.nextBalanceMinor
                      : paymentSummary.outstandingMinor,
                    activeInvoice.currency,
                  )}
                </strong>
              </p>
            </div>
            <div className="payment-grid">
              <label>
                {paymentIntent === 'deposit' ? 'Amount Deposited' : 'Amount'}
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={paymentAmountInput}
                  onChange={(event) => setPaymentAmountInput(event.target.value)}
                />
              </label>
              <label>
                Date
                <input
                  type="date"
                  value={paymentDate}
                  onChange={(event) => setPaymentDate(event.target.value)}
                />
              </label>
              <label>
                Method
                <select
                  value={paymentMethod}
                  onChange={(event) => setPaymentMethod(event.target.value as PaymentRecord['method'])}
                >
                  {PAYMENT_METHOD_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Reference
                <input
                  value={paymentReference}
                  onChange={(event) => setPaymentReference(event.target.value)}
                  maxLength={200}
                />
              </label>
            </div>
            <div className="form-actions bottom-actions">
              {paymentIntent === 'full' ? (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    const validationError = validatePaymentEntry('full', paymentSummary)
                    if (validationError) {
                      setFormError(validationError)
                      return
                    }
                    updateInvoiceRecord((invoice) => ({ ...invoice, manualStatus: 'Sent' }))
                    createPendingReceipt()
                  }}
                >
                  Proceed To Receipt
                </button>
              ) : null}
              <button type="button" className="secondary" onClick={() => startPrint({ kind: 'invoice', id: activeInvoice.id })}>
                Generate Invoice
              </button>
              <button type="button" onClick={duplicateInvoice}>
                Duplicate
              </button>
              <button type="button" className="danger" onClick={deleteInvoice}>
                Delete
              </button>
            </div>

            {isPhoneViewport ? (
              <div className="flow-actions">
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setMobileEditorSection('invoice')}
                >
                  Back: Invoice
                </button>
                <button
                  type="button"
                  className="secondary"
                  onClick={() => {
                    if (!paymentIntent) {
                      setFormError('Pick either Deposit or Full Payment before recording payment.')
                      return
                    }
                    const validationError = validatePaymentEntry(paymentIntent, paymentSummary)
                    if (validationError) {
                      setFormError(validationError)
                      return
                    }
                    updateInvoiceRecord((invoice) => ({ ...invoice, manualStatus: 'Sent' }))
                    if (!pendingReceipt) {
                      createPendingReceipt()
                      return
                    }
                    setMobileEditorSection('receipt')
                  }}
                >
                  Next: Receipt
                </button>
              </div>
            ) : null}
              </>
            )}

            {!isPhoneViewport || mobileEditorSection === 'receipt' ? (
              <>
                <h3>Receipt</h3>
                {pendingReceipt ? (
                  <div className="receipt-draft">
                    <p><strong>Subtotal:</strong> {formatMoney(totals.subtotalMinor, activeInvoice.currency)}</p>
                    <p><strong>Discount:</strong> {formatMoney(totals.discountMinor, activeInvoice.currency)}</p>
                    <p><strong>Tax:</strong> {formatMoney(totals.taxMinor, activeInvoice.currency)}</p>
                    <p><strong>Total:</strong> {formatMoney(totals.totalMinor, activeInvoice.currency)}</p>
                    <p><strong>Invoice:</strong> {pendingReceipt.invoiceNumber}</p>
                    <p><strong>Date:</strong> {pendingReceipt.payment.paymentDate}</p>
                    <p><strong>Method:</strong> {pendingReceipt.payment.method}</p>
                    <p><strong>Amount Paid:</strong> {formatMoney(pendingReceipt.payment.amountMinor, pendingReceipt.currency)}</p>
                    <p><strong>Cumulative Paid:</strong> {formatMoney(pendingReceipt.cumulativePaidMinor, pendingReceipt.currency)}</p>
                    <p><strong>Balance Due:</strong> {formatMoney(pendingReceipt.remainingBalanceMinor, pendingReceipt.currency)}</p>
                    <div className="form-actions">
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => setMobileEditorSection('payment')}
                      >
                        Back: Payment
                      </button>
                      <button type="button" onClick={saveReceiptPdf}>
                        Save Receipt PDF
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className="payment-hint">
                    No pending receipt yet. Complete payment and tap Next: Receipt.
                  </p>
                )}
              </>
            ) : null}
          </form>

          {!isPhoneViewport || mobileEditorSection === 'receipt' ? (
            <aside className="panel preview">
              <h2>Preview</h2>
              <p>
                <strong>From:</strong> {state.business.name || 'Business name'}
              </p>
              {state.business.bankName.trim().length > 0 ? (
                <p>
                  <strong>Bank Name:</strong> {state.business.bankName}
                </p>
              ) : null}
              {state.business.accountName.trim().length > 0 ? (
                <p>
                  <strong>Account Name:</strong> {state.business.accountName}
                </p>
              ) : null}
              {state.business.accountNumber.trim().length > 0 ? (
                <p>
                  <strong>Account Number:</strong> {state.business.accountNumber}
                </p>
              ) : null}
              <p>
                <strong>To:</strong> {activeInvoice.customerName || 'Customer name'}
              </p>
              <p>
                <strong>Invoice:</strong> {activeInvoice.number}
              </p>
              <p>
                <strong>Status:</strong> {getInvoiceStatus(activeInvoice)}
              </p>

              <div className="totals">
                <div>
                  <span>Subtotal</span>
                  <strong>{formatMoney(totals.subtotalMinor, activeInvoice.currency)}</strong>
                </div>
                <div>
                  <span>Discount</span>
                  <strong>{formatMoney(totals.discountMinor, activeInvoice.currency)}</strong>
                </div>
                <div>
                  <span>Tax</span>
                  <strong>{formatMoney(totals.taxMinor, activeInvoice.currency)}</strong>
                </div>
                <div>
                  <span>Total</span>
                  <strong>{formatMoney(totals.totalMinor, activeInvoice.currency)}</strong>
                </div>
                <div>
                  <span>Balance Due</span>
                  <strong>{formatMoney(totals.balanceDueMinor, activeInvoice.currency)}</strong>
                </div>
              </div>
            </aside>
          ) : null}
        </section>
      ) : null}

      {activeView === 'dashboard' ? (
        <section className="dashboard panel">
        <h2>Dashboard</h2>
        <div className="filters-grid">
          <input
            placeholder="Search by invoice or customer"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as 'All' | InvoiceStatus)}
          >
            <option value="All">All Statuses</option>
            <option value="Draft">Draft</option>
            <option value="Sent">Sent</option>
            <option value="Partially Paid">Partially Paid</option>
            <option value="Paid">Paid</option>
            <option value="Overdue">Overdue</option>
          </select>
          <input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} />
          <input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} />
        </div>

        <h3>Invoices</h3>
        {isPhoneViewport ? (
          <div className="dashboard-cards" aria-label="Invoice cards">
            {filteredInvoices.map((invoice) => {
              const invoiceTotals = calculateInvoiceTotals(invoice)
              return (
                <article key={invoice.id} className="dashboard-card">
                  <div className="dashboard-card-head">
                    <strong>{invoice.number}</strong>
                    <span className={getInvoiceStatus(invoice) === 'Paid' ? 'tag paid' : 'tag partial'}>
                      {getInvoiceStatus(invoice)}
                    </span>
                  </div>
                  <p><strong>Customer:</strong> {invoice.customerName || 'N/A'}</p>
                  <p><strong>Issue Date:</strong> {invoice.issueDate}</p>
                  <p><strong>Total:</strong> {formatMoney(invoiceTotals.totalMinor, invoice.currency)}</p>
                  <p><strong>Balance:</strong> {formatMoney(invoiceTotals.balanceDueMinor, invoice.currency)}</p>
                  <div className="dashboard-card-actions">
                    <button type="button" onClick={() => openInvoiceForEditing(invoice.id)}>
                      Open/Edit
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => startPrint({ kind: 'invoice', id: invoice.id })}
                    >
                      PDF
                    </button>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => deleteInvoiceById(invoice.id)}
                    >
                      Delete
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        ) : null}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Invoice</th>
                <th>Customer</th>
                <th>Status</th>
                <th>Issue Date</th>
                <th>Total</th>
                <th>Balance</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredInvoices.map((invoice) => {
                const invoiceTotals = calculateInvoiceTotals(invoice)
                return (
                  <tr key={invoice.id}>
                    <td>{invoice.number}</td>
                    <td>{invoice.customerName || 'N/A'}</td>
                    <td>{getInvoiceStatus(invoice)}</td>
                    <td>{invoice.issueDate}</td>
                    <td>{formatMoney(invoiceTotals.totalMinor, invoice.currency)}</td>
                    <td>{formatMoney(invoiceTotals.balanceDueMinor, invoice.currency)}</td>
                    <td className="action-cell">
                      <button
                        type="button"
                        onClick={() => openInvoiceForEditing(invoice.id)}
                      >
                        Open/Edit
                      </button>
                      <button
                        type="button"
                        className="secondary"
                        onClick={() => startPrint({ kind: 'invoice', id: invoice.id })}
                      >
                        PDF
                      </button>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => deleteInvoiceById(invoice.id)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>

        <p className="pdf-note">
          Saved invoice records are editable here. PDF files are snapshots: open the invoice, update it, then save a new PDF.
        </p>

        <h3>Receipts</h3>
        {isPhoneViewport ? (
          <div className="dashboard-cards" aria-label="Receipt cards">
            {state.receipts.map((receipt) => (
              <article key={receipt.id} className="dashboard-card">
                <div className="dashboard-card-head">
                  <strong>{receipt.number}</strong>
                  <span className={receipt.remainingBalanceMinor <= 0 ? 'tag paid' : 'tag partial'}>
                    {receipt.remainingBalanceMinor <= 0 ? 'PAID' : 'PARTIAL'}
                  </span>
                </div>
                <p><strong>Invoice:</strong> {receipt.invoiceNumber}</p>
                <p><strong>Date:</strong> {receipt.paymentDate}</p>
                <p><strong>Paid:</strong> {formatMoney(receipt.paidAmountMinor, receipt.currency)}</p>
                <p><strong>Balance Left:</strong> {formatMoney(receipt.remainingBalanceMinor, receipt.currency)}</p>
                <div className="dashboard-card-actions">
                  <button
                    type="button"
                    className="secondary"
                    onClick={() => startPrint({ kind: 'receipt', id: receipt.id })}
                  >
                    Save PDF
                  </button>
                  <button
                    type="button"
                    className="danger"
                    onClick={() => deleteReceiptById(receipt.id)}
                  >
                    Delete
                  </button>
                </div>
              </article>
            ))}
          </div>
        ) : null}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Receipt</th>
                <th>Invoice</th>
                <th>Date</th>
                <th>Amount Paid</th>
                <th>Balance Left</th>
                <th>Status</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {state.receipts.map((receipt) => (
                <tr key={receipt.id}>
                  <td>{receipt.number}</td>
                  <td>{receipt.invoiceNumber}</td>
                  <td>{receipt.paymentDate}</td>
                  <td>{formatMoney(receipt.paidAmountMinor, receipt.currency)}</td>
                  <td>{formatMoney(receipt.remainingBalanceMinor, receipt.currency)}</td>
                  <td>
                    <span className={receipt.remainingBalanceMinor <= 0 ? 'tag paid' : 'tag partial'}>
                      {receipt.remainingBalanceMinor <= 0 ? 'PAID' : 'PARTIAL'}
                    </span>
                  </td>
                  <td className="action-cell">
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => startPrint({ kind: 'receipt', id: receipt.id })}
                    >
                      Save PDF
                    </button>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => deleteReceiptById(receipt.id)}
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {state.receipts.length > 0 ? (
          <article className="receipt-card">
            <header>
              <h3>Latest Receipt</h3>
              <span className={state.receipts[0].remainingBalanceMinor <= 0 ? 'stamp paid' : 'stamp partial'}>
                {state.receipts[0].remainingBalanceMinor <= 0 ? 'PAID' : 'PARTIAL'}
              </span>
            </header>
            <p>
              <strong>{state.receipts[0].number}</strong> for invoice {state.receipts[0].invoiceNumber}
            </p>
            <p>
              Paid: {formatMoney(state.receipts[0].paidAmountMinor, state.receipts[0].currency)} | Remaining:{' '}
              {formatMoney(state.receipts[0].remainingBalanceMinor, state.receipts[0].currency)}
            </p>
          </article>
        ) : null}
        </section>
      ) : null}

      <section className="print-sheet" aria-hidden="true">
        {printableInvoice && printableInvoiceTotals ? (
          <article className="print-document print-invoice">
            <header className="print-doc-header">
              <h1>Invoice {printableInvoice.number}</h1>
            </header>

            <section className="print-meta-grid">
              <div className="print-meta-card">
                <h2>From</h2>
                <p><strong>Business:</strong> {state.business.name || 'Business'}</p>
                {state.business.bankName.trim().length > 0 ? (
                  <p><strong>Bank Name:</strong> {state.business.bankName}</p>
                ) : null}
                {state.business.accountName.trim().length > 0 ? (
                  <p><strong>Account Name:</strong> {state.business.accountName}</p>
                ) : null}
                {state.business.accountNumber.trim().length > 0 ? (
                  <p><strong>Account Number:</strong> {state.business.accountNumber}</p>
                ) : null}
              </div>

              <div className="print-meta-card">
                <h2>Bill To</h2>
                <p><strong>Customer:</strong> {printableInvoice.customerName || 'Customer'}</p>
                <p><strong>Issue Date:</strong> {printableInvoice.issueDate}</p>
                <p><strong>Due Date:</strong> {printableInvoice.dueDate}</p>
              </div>
            </section>

            <table className="print-lines-table">
              <thead>
                <tr>
                  <th>Description</th>
                  <th>Qty</th>
                  <th>Unit Price</th>
                  <th>Line Total</th>
                </tr>
              </thead>
              <tbody>
                {printableInvoice.lines.map((line) => (
                  <tr key={line.id}>
                    <td>{line.description || '-'}</td>
                    <td>{line.quantity}</td>
                    <td>{formatMoney(line.unitPriceMinor, printableInvoice.currency)}</td>
                    <td>{formatMoney(Math.round(line.quantity * line.unitPriceMinor), printableInvoice.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="print-totals">
              <p><span>Subtotal</span><strong>{formatMoney(printableInvoiceTotals.totalMinor, printableInvoice.currency)}</strong></p>
              <p><span>Total</span><strong>{formatMoney(printableInvoiceTotals.totalMinor, printableInvoice.currency)}</strong></p>
              <p><span>Paid</span><strong>{formatMoney(printableInvoicePaidMinor, printableInvoice.currency)}</strong></p>
              <p><span>Balance Due</span><strong>{formatMoney(printableInvoiceBalanceDueMinor, printableInvoice.currency)}</strong></p>
            </div>
          </article>
        ) : null}

        {printableReceipt ? (
          <article className="print-document print-receipt">
            <div className="print-receipt-header">
              <h1>Receipt {printableReceipt.number}</h1>
              <span className={printableReceipt.remainingBalanceMinor <= 0 ? 'stamp paid' : 'stamp partial'}>
                {printableReceipt.remainingBalanceMinor <= 0 ? 'PAID' : 'PARTIAL'}
              </span>
            </div>

            <section className="print-meta-grid">
              <div className="print-meta-card">
                <h2>Receipt Details</h2>
                <p><strong>Linked Invoice:</strong> {printableReceipt.invoiceNumber}</p>
                <p><strong>Payment Date:</strong> {printableReceipt.paymentDate}</p>
                <p><strong>Payment Method:</strong> {printableReceipt.paymentMethod}</p>
                <p><strong>Reference:</strong> {printableReceipt.reference || '-'}</p>
              </div>

              <div className="print-meta-card">
                <h2>Parties</h2>
                <p><strong>Business:</strong> {state.business.name || 'Business'}</p>
                {state.business.bankName.trim().length > 0 ? (
                  <p><strong>Bank Name:</strong> {state.business.bankName}</p>
                ) : null}
                {state.business.accountName.trim().length > 0 ? (
                  <p><strong>Account Name:</strong> {state.business.accountName}</p>
                ) : null}
                {state.business.accountNumber.trim().length > 0 ? (
                  <p><strong>Account Number:</strong> {state.business.accountNumber}</p>
                ) : null}
                <p><strong>Customer:</strong> {printableReceiptInvoice?.customerName || 'Customer'}</p>
              </div>
            </section>

            <div className="print-totals">
              <p><span>Amount Paid</span><strong>{formatMoney(printableReceipt.paidAmountMinor, printableReceipt.currency)}</strong></p>
              <p><span>Cumulative Paid</span><strong>{formatMoney(printableReceipt.cumulativePaidMinor, printableReceipt.currency)}</strong></p>
              <p><span>Remaining Balance</span><strong>{formatMoney(printableReceipt.remainingBalanceMinor, printableReceipt.currency)}</strong></p>
            </div>
          </article>
        ) : null}
      </section>
    </main>
  )
}

export default App
