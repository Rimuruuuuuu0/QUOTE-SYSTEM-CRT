import React, { useEffect, useMemo, useRef, useState } from 'react'
import { onAuthStateChanged, signInWithEmailAndPassword, signOut, type User } from 'firebase/auth'
import { LogOut, Cloud, CloudOff, Plus, FileText, Package, Settings as SettingsIcon, LayoutDashboard, Printer, X, Pencil, Trash2, Save, FolderOpen, Search, Download, Upload, Bot, Sun, Moon, Monitor, ChevronsLeft, ChevronsRight, Building2, ArrowUp, ArrowDown } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input, Textarea, Select } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { importLoyverseCsv } from '@/lib/loyverse'
import { auth, ensureShared, saveShared, subscribeShared, loadUserProfile, saveUserProfile, subscribeUserProfile, loadSuppliers, saveSupplier, deleteSupplier, importLoyverseCsvToSupplier, deleteSupplierProduct, saveSupplierProduct, uploadProductImage, deleteProductImage } from '@/lib/firebase'
import { saveLocalFile, listLocalFiles, getLocalFileData, deleteLocalFile, migrateLocalFiles, type LocalFileMeta } from '@/lib/localFiles'
import { useStore, blankQuote, newQuoteNo } from '@/lib/store'
import { money, photoOf, uid } from '@/lib/utils'
import { totals, srp, type Product, type Quote, type QuoteItem, type QuoteStatus } from '@/lib/types'
import { cn } from '@/lib/utils'

type Tab = 'dash' | 'new' | 'quotes' | 'products' | 'suppliers' | 'ai' | 'settings' | 'invoice'

type ConfirmBox = {
  title: string
  message: React.ReactNode
  confirmLabel: string
  destructive: boolean
  onConfirm: () => void
}

export class CrashBox extends React.Component<{ children: React.ReactNode }, { err: Error | null }> {
  state = { err: null as Error | null }
  static getDerivedStateFromError(err: Error) { return { err } }
  render() {
    if (this.state.err) {
      return (
        <div className="min-h-screen grid place-items-center p-4">
          <Card className="w-full max-w-md"><CardContent className="space-y-3 pt-6">
            <h1 className="font-semibold text-red-600">Something broke. Please screenshot this:</h1>
            <pre className="text-xs whitespace-pre-wrap bg-slate-100 dark:bg-slate-800 p-3 rounded-md">{String(this.state.err?.message || this.state.err)}</pre>
            <div className="flex gap-2">
              <Button variant="outline" className="flex-1" onClick={() => { localStorage.clear(); location.reload() }}>Clear data + reload</Button>
              <Button className="flex-1" onClick={() => signOut(auth)}>Sign out</Button>
            </div>
          </CardContent></Card>
        </div>
      )
    }
    return this.props.children
  }
}

const TABS: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'dash', label: 'Overview', icon: <LayoutDashboard size={15} /> },
  { id: 'new', label: 'New quote', icon: <Plus size={15} /> },
  { id: 'quotes', label: 'Quotes', icon: <FileText size={15} /> },
  { id: 'products', label: 'Products', icon: <Package size={15} /> },
  { id: 'suppliers', label: 'Suppliers', icon: <Building2 size={15} /> },
  { id: 'invoice', label: 'Invoices', icon: <FileText size={15} /> },
  { id: 'ai', label: 'Assistant', icon: <Bot size={15} /> },
  { id: 'settings', label: 'Settings', icon: <SettingsIcon size={15} /> },
]

import { assistQuery, type Pick as APick } from '@/lib/assistant'
import { needsVariant } from '@/lib/variants'
import LoginFX from '@/components/LoginFX'
import RigShowcase from '@/components/RigShowcase'
import { CATS } from '@/lib/categories'
import { Supplier, SupplierProduct } from '@/lib/types'

const useCountUp = (target: number, dur = 700) => {
  const [v, setV] = useState(target)
  const prev = useRef(target)
  useEffect(() => {
    const from = prev.current
    if (from === target) return
    let raf = 0
    const start = performance.now()
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / dur)
      setV(from + (target - from) * (1 - Math.pow(1 - p, 3)))
      if (p < 1) raf = requestAnimationFrame(step)
      else prev.current = target
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [target, dur])
  return v
}

export default function App() {
  const { products, setProducts, quotes, setQuotes, settings, setSettings } = useStore()
  const [tab, setTab] = useState<Tab>('dash')
  const [q, setQ] = useState<Quote>(() => ({ ...blankQuote(), ...newQuoteNo(settings) }))
  const [search, setSearch] = useState('')
  const [qsearch, setQsearch] = useState('')
  const [psearch, setPsearch] = useState('')
  const [catFilter, setCatFilter] = useState<string>('All')
  const [filter, setFilter] = useState<'all' | QuoteStatus>('all')
  const [quoteSort, setQuoteSort] = useState<'newest' | 'oldest'>('newest')
  const [confirmBox, setConfirmBox] = useState<ConfirmBox | null>(null)
  const [view, setView] = useState<Quote | null>(null)
  const [saving, setSaving] = useState(false)
  const [manualTotal, setManualTotal] = useState<number | null>(null)
  const [pf, setPf] = useState<(Omit<Product, 'id'> & { id?: number | string }) | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [email, setEmail] = useState('')
  const [pass, setPass] = useState('')
  const [loginErr, setLoginErr] = useState('')
  const [cloud, setCloud] = useState<'loading' | 'ready' | 'saving'>('loading')
  const savedRef = useRef('')
  const [preparedBy, setPreparedBy] = useState('')
  const [profileUnsub, setProfileUnsub] = useState<(() => void) | null>(null)
  const [subUnsub, setSubUnsub] = useState<(() => void) | null>(null)
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>(() => {
    try { return (localStorage.getItem('crt-theme') as 'light' | 'dark' | 'system') || 'system' } catch { return 'system' }
  })

  useEffect(() => {
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)
      document.documentElement.classList.toggle('dark', dark)
    }
    apply()
    try { localStorage.setItem('crt-theme', theme) } catch {}
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    mq.addEventListener('change', apply)
    return () => mq.removeEventListener('change', apply)
  }, [theme])

  const cycleTheme = () => setTheme((t) => (t === 'light' ? 'dark' : t === 'dark' ? 'system' : 'light'))
  const [amsgs, setAmsgs] = useState<{ role: 'u' | 'a'; text: string }[]>([])
  const [ainput, setAinput] = useState('')
  const [apicks, setApicks] = useState<APick[]>([])
  const [awarns, setAwarns] = useState<string[]>([])
  const [toasts, setToasts] = useState<{ id: number; msg: string }[]>([])
  const toast = (msg: string) => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, msg }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3800)
  }
  const [gemKey, setGemKey] = useState(() => { try { return localStorage.getItem('gemini-key') || '' } catch { return '' } })
  const [aiSmart, setAiSmart] = useState(true)
  const [aloading, setAloading] = useState(false)
  const [railOpen, setRailOpen] = useState(() => {
    try { return localStorage.getItem('crt-rail') !== 'closed' } catch { return true }
  })
  const toggleRail = () => setRailOpen((o) => {
    try { localStorage.setItem('crt-rail', o ? 'closed' : 'open') } catch {}
    return !o
  })

  // Supplier state
  const [suppliers, setSuppliers] = useState<Supplier[]>([])
  const [supplierProducts, setSupplierProducts] = useState<SupplierProduct[]>([])
  const [supplierFiles, setSupplierFiles] = useState<LocalFileMeta[]>([])
  const [selSupplier, setSelSupplier] = useState<Supplier | null>(null)
  const [supImport, setSupImport] = useState<string>('')
  const [previewFile, setPreviewFile] = useState<{ name: string; url: string } | null>(null)
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null)
  const [previewLoading, setPreviewLoading] = useState(false)

  // Paste image from clipboard into product dialog
  useEffect(() => {
    const handlePaste = async (e: ClipboardEvent) => {
      if (!pf) return
      if (!e.clipboardData) return
      for (let i = 0; i < e.clipboardData.items.length; i++) {
        const item = e.clipboardData.items[i]
        if (item.type.indexOf('image') === 0) {
          const blob = item.getAsFile()
          if (blob) {
            const reader = new FileReader()
            reader.onload = () => {
              setPf((prev) => (prev ? { ...prev, imageUrl: String(reader.result) } : prev))
            }
            reader.readAsDataURL(blob)
            e.preventDefault()
            break
          }
        }
      }
    }
    window.addEventListener('paste', handlePaste)
    return () => window.removeEventListener('paste', handlePaste)
  }, [pf])

  const ask = async (text: string) => {
    const query = text.trim()
    if (!query || aloading) return
    setAmsgs((m) => [...m, { role: 'u', text: query }])
    setAinput('')
    // Smart mode: keyless free AI for free-form computer Q&A; catalog actions stay local.
    // Optional Gemini key (Settings) is preferred for quality when present.
    // Question-like queries ALWAYS go to AI (no keyword limits); only clear
    // catalog actions (reorder, repeat-customer, budget builds) stay local.
    const isCatalogAction = /reorder|restock|low.?stock|same as|last time|again|build under|under ₱|under P/i.test(query)
    const looksLikeQuestion = /\?\s*$|^(what|why|how|when|which|who|difference|compare|explain|is |are |can |should|do i|does|versus|vs\b)/i.test(query)
    const smartOn = aiSmart && (!isCatalogAction || looksLikeQuestion)
    if (smartOn) {
      setAloading(true)
      try {
        const { webContext } = await import('@/lib/websearch')
        const webCtx = await webContext(query)
        let ans: string
        if (gemKey.trim()) {
          const { askGemini } = await import('@/lib/gemini')
          ans = await askGemini(gemKey, query, products, webCtx)
        } else {
          const { askFreeAI } = await import('@/lib/freeAI')
          ans = await askFreeAI(query, products, webCtx)
        }
        setAmsgs((m) => [...m, { role: 'a', text: ans }])
        setAloading(false)
        return
      } catch (e) {
        const msg = e instanceof Error ? e.message : 'Smart answers failed.'
        // Gemini failed (bad/retired model, bad key, limits): try keyless free AI.
        // Keyless was already the engine: go straight to local answers.
        if (gemKey.trim()) {
          try {
            const { askFreeAI } = await import('@/lib/freeAI')
            const { webContext } = await import('@/lib/websearch')
            const ans = await askFreeAI(query, products, await webContext(query))
            setAmsgs((m) => [...m, { role: 'a', text: ans }, { role: 'a', text: 'Note: Gemini key path failed (' + msg + ') — keyless mode answered. Check the key in Settings.' }])
            return
          } catch {
            setAmsgs((m) => [...m, { role: 'a', text: msg + ' Answered locally instead — check the key in Settings.' }])
          } finally {
            setAloading(false)
          }
        } else {
          setAmsgs((m) => [...m, { role: 'a', text: msg + ' Answered locally instead.' }])
          setAloading(false)
        }
      }
    }
    const r = assistQuery(query, products, quotes, settings.markup || 20)
    setAmsgs((m) => [...m, { role: 'a', text: r.reply }])
    setApicks(r.picks)
    setAwarns(r.warnings)
  }

  const applyPicks = () => {
    if (!apicks.length) return
    setQ((prev) => {
      const items = [...prev.items]
      for (const pk of apicks) {
        const ex = items.find((i) => i.pid === pk.product.id)
        if (ex) ex.qty += pk.qty
        else items.push(quoteLineFromProduct(pk.product, pk.qty))
      }
      return { ...prev, items }
    })
    setTab('new')
  }

  useEffect(() => onAuthStateChanged(auth, (u) => { setUser(u); setAuthReady(true) }), [])

  // Shared store: every account loads the SAME products/quotes, then stays
  // live — a sale on one account updates all accounts within seconds.
  // preparedBy is PER-USER, not shared — stored in users/{uid}.
  useEffect(() => {
    if (!user) return
    setCloud('loading')
    let unsub: (() => void) | null = null
    ensureShared(user.uid, { products, quotes, settings })
      .then((d) => {
        // Strip preparedBy from shared settings — it belongs to each user, not the shared store
        const { preparedBy: _, ...sharedSettings } = d.settings
        setProducts(d.products)
        setQuotes(d.quotes)
        setSettings((s) => ({ ...s, ...sharedSettings }))
        savedRef.current = JSON.stringify({ products: d.products, quotes: d.quotes, settings: sharedSettings })

        // Prepared by is fixed from the login email (part before @), per account — not editable
        const emailName = (user?.email || '').split('@')[0]
        const derivedName = emailName
          ? emailName.charAt(0).toUpperCase() + emailName.slice(1).toLowerCase()
          : 'Christian'
        setPreparedBy(derivedName)

        unsub = subscribeShared(
          (live) => {
            if (!live) return
            const snap = JSON.stringify(live)
            if (snap === savedRef.current) return // own echo
            const { preparedBy: _, ...sharedSettingsLive } = live.settings

            // Merge live products with local products (local wins on id conflicts)
            const mergedProducts = [...(live.products || [])]
            for (const lp of products) {
              if (!mergedProducts.some((cp) => String(cp.id) === String(lp.id))) {
                mergedProducts.push(lp)
              }
            }
            setProducts(mergedProducts)

            setQuotes((prev) => {
              const liveMap = new Map((live.quotes || []).map((q) => [q.id, q]))
              const merged = prev.map((localQ) => {
              const liveQ = liveMap.get(localQ.id)
              if (!liveQ) return localQ
              const statusRank: Record<string, number> = { Draft: 0, Sent: 1, Accepted: 2, Invoiced: 3, Declined: 0 }
              const localRank = statusRank[localQ.status] ?? 0
              const liveRank = statusRank[liveQ.status] ?? 0
              return localRank >= liveRank ? localQ : liveQ
            })
            for (const liveQ of live.quotes || []) {
              if (!merged.some((q) => q.id === liveQ.id)) {
                merged.push(liveQ)
              }
            }
            return merged
            })
            setSettings((s) => ({ ...s, ...sharedSettingsLive }))
            savedRef.current = snap
          },
          (err) => console.error('Shared store listener error:', err)
        )

        loadSuppliers().then(setSuppliers)
      })
      .catch(() => {})
      .finally(() => setCloud('ready'))
    return () => { if (unsub) unsub() }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user])

  // Load attached files from local storage for the selected supplier.
  useEffect(() => {
    if (!selSupplier) { setSupplierFiles([]); return }
    listLocalFiles(selSupplier.id).then(setSupplierFiles).catch(() => setSupplierFiles([]))
  }, [selSupplier])

  // Save to the shared store (debounced). Only saves when data differs.
  // preparedBy is NOT saved to shared — it goes to the user's own doc below.
  useEffect(() => {
    if (!user || cloud !== 'ready') return
    const { preparedBy: _, ...sharedSettings } = settings
    const data = { products, quotes, settings: sharedSettings }
    const snap = JSON.stringify(data)
    if (snap === savedRef.current) return
    const h = setTimeout(() => {
      setCloud('saving')
      saveShared(data)
        .then(() => { savedRef.current = snap })
        .catch(() => {})
        .finally(() => setCloud('ready'))
    }, 1500)
    return () => clearTimeout(h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [products, quotes, settings, user, cloud])

  // Save per-user preparedBy to users/{uid} (debounced)
  useEffect(() => {
    if (!user || cloud !== 'ready') return
    const h = setTimeout(() => {
      saveUserProfile(user.uid, preparedBy)
        .catch(() => {})
    }, 1500)
    return () => clearTimeout(h)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, preparedBy, cloud])

  const login = async () => {
    setLoginErr('')
    try {
      await signInWithEmailAndPassword(auth, email.trim(), pass)
    } catch {
      setLoginErr('Wrong email or password.')
    }
  }

  const matches = useMemo(() => {
    const s = search.toLowerCase()
    if (!s) return []
    return products.filter((p) => ((p.name || '') + ' ' + (p.variant || '') + (p.category || '')).toLowerCase().includes(s)).slice(0, 8)
  }, [search, products])

  const cQuotes = useCountUp(quotes.length)
  const cPend = useCountUp(quotes.filter((x) => ['Draft', 'Sent'].includes(x.status)).length)
  const cAcc = useCountUp(quotes.filter((x) => x.status === 'Accepted').reduce((s, x) => s + totals(x).total, 0))
  const cProd = useCountUp(products.length)

  if (!authReady) {
    return <div className="min-h-screen grid place-items-center text-slate-500 text-sm">Loading…</div>
  }

  if (!user) {
    return (
      <div
        className="tilt-stage relative min-h-screen grid place-items-center p-4 overflow-hidden bg-gradient-to-br from-brand-bluedark via-[#A9CBEF] to-brand-bluedark"
        onMouseMove={(e) => {
          const el = document.getElementById('login-card')
          if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
          const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect()
          const rx = ((e.clientY - r.top) / r.height - 0.5) * -7
          const ry = ((e.clientX - r.left) / r.width - 0.5) * 9
          el.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`
        }}
        onMouseLeave={() => {
          const el = document.getElementById('login-card')
          if (el) el.style.transform = 'rotateX(0deg) rotateY(0deg)'
        }}
      >
        <LoginFX className="absolute inset-0 h-full w-full" />
        <div className="orb h-72 w-72 left-[8%] top-[12%] bg-[#3E8FD9]/40" />
        <div className="orb orb-2 h-80 w-80 right-[6%] bottom-[10%] bg-[#A9CBEF]/50" />
        <Card id="login-card" className="tilt-card relative z-10 w-full max-w-sm border-t-4 border-t-brand-red overflow-hidden"><CardContent className="space-y-3 pt-6">
          <img src="/logo-banner.png" alt="CHRISRANDOMTECH" className="h-[62px] w-auto object-contain mx-auto" />
          <h1 className="text-xl font-semibold text-center">Sign in</h1>
          <Input type="email" placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          <Input type="password" placeholder="Password" value={pass} onChange={(e) => setPass(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && login()} />
          {loginErr && <p className="text-sm text-red-600">{loginErr}</p>}
          <Button className="w-full" onClick={login}>Sign in</Button>
        </CardContent></Card>
      </div>
    )
  }

  const resetQuote = () => {
    setQ({ ...blankQuote(), ...newQuoteNo(settings) })
    setManualTotal(null)
  }

  /** Build a line from a catalog product using the SAVED product price.
   * Adding an item must never change that price. The margin is only derived
   * from the saved price here so manual edits stay consistent — markup is
   * applied only when the clerk deliberately edits cost / % on the line. */
  const quoteLineFromProduct = (p: Product, qty = 1): QuoteItem => {
    const cost = p.cost || 0
    const savedPrice = p.price || 0
    const margin = cost > 0
      ? Math.round(Math.max(0, (savedPrice / cost - 1) * 100))
      : (settings.markup || 20)
    return { key: uid(), pid: p.id, name: p.name, variant: p.variant || '', imageUrl: photoOf(p), qty, cost, margin, price: savedPrice }
  }

  const addItem = (p: Product) => {
    setQ((prev) => {
      const ex = prev.items.find((i) => i.pid === p.id)
      if (ex) return { ...prev, items: prev.items.map((i) => (i.pid === p.id ? { ...i, qty: i.qty + 1 } : i)) }
      return { ...prev, items: [...prev.items, quoteLineFromProduct(p)] }
    })
    setSearch('')
  }

  /** Rearrange parts on the quotation sheet (up / down). */
  const moveItem = (from: number, to: number) =>
    setQ((prev) => {
      if (to < 0 || to >= prev.items.length || from === to) return prev
      const items = [...prev.items]
      const [moved] = items.splice(from, 1)
      items.splice(to, 0, moved)
      return { ...prev, items }
    })

  const setItem = (i: number, patch: Partial<QuoteItem>) => setQ((prev) => ({ ...prev, items: prev.items.map((x, xi) => (xi === i ? { ...x, ...patch } : x)) }))

  const setCostMargin = (i: number, cost: number, margin: number) =>
    setItem(i, { cost, margin, price: srp(cost, margin) })

  /** Bidirectional line editing: change any of cost / % / SRP and the others recompute. */
  const setItemCost = (i: number, cost: number) => {
    const it = q.items[i]
    const margin = it.margin ?? settings.markup ?? 20
    setItem(i, { cost, price: srp(cost, margin) })
  }

  const setItemMargin = (i: number, margin: number) => {
    const it = q.items[i]
    const cost = it.cost || 0
    setItem(i, { margin, price: srp(cost, margin) })
  }

  const setItemPrice = (i: number, price: number) => {
    const it = q.items[i]
    const cost = it.cost || 0
    const margin = cost > 0 ? Math.round(Math.max(0, (price / cost - 1) * 100)) : 0
    setItem(i, { price, margin })
  }

  /** A sale on ANY account deducts the SAME shared stocks for ALL accounts. */
  const adjustStock = (qt: Quote, dir: -1 | 1) =>
    setProducts((prev) =>
      prev.map((p) => {
        const line = qt.items.find((i) => i.pid === p.id)
        if (!line) return p
        return { ...p, stock: Math.max(0, p.stock + dir * (line.qty || 0)) }
      })
    )

  const changeStatus = async (r: Quote, s: QuoteStatus) => {
    if (s === 'Accepted' && r.status !== 'Accepted') {
      if (!confirm(`Mark ${r.no} Accepted and deduct stocks (sold)?`)) return
      adjustStock(r, -1)
      toast(`Sold! Stocks deducted on all accounts for ${r.no}.`)
    }
    if (r.status === 'Accepted' && s !== 'Accepted') adjustStock(r, 1)
    setQuotes((prev) => prev.map((x) => (x.id === r.id ? { ...x, status: s } : x)))
    try {
      const { preparedBy: _, ...sharedSettings } = settings
      saveShared({ products, quotes: quotes.map((x) => (x.id === r.id ? { ...x, status: s } : x)), settings: sharedSettings }).catch(() => {})
    } catch {}
  }

  const deleteQuote = (r: Quote) => {
    setConfirmBox({
      title: 'Permanently delete quotation?',
      message: <>
        You are about to permanently delete <b>{r.no}</b>{r.customer?.name ? <> for <b>{r.customer.name}</b></> : null}{r.date ? <> dated <b>{r.date}</b></> : null}.
        <span className="block mt-2 text-brand-reddark">This cannot be undone.</span>
      </>,
      confirmLabel: 'Delete permanently',
      destructive: true,
      onConfirm: () => {
        if (r.status === 'Accepted') adjustStock(r, 1)
        setQuotes((prev) => prev.filter((x) => x.id !== r.id))
        try {
          const { preparedBy: _, ...sharedSettings } = settings
          saveShared({ products, quotes: quotes.filter((x) => x.id !== r.id), settings: sharedSettings }).catch(() => {})
        } catch {}
        toast(`${r.no} permanently deleted.`)
      },
    })
  }

  const convertToInvoice = (r: Quote) => {
    if (r.status !== 'Accepted') {
      if (!confirm(`Convert ${r.no} to an invoice? This will mark it as Invoiced.`)) return
    }
    const invNo = `INV-${new Date().getFullYear()}-${String((quotes.filter((x) => x.status === 'Invoiced').length + 1)).padStart(4, '0')}`
    setQuotes((prev) => prev.map((x) => (x.id === r.id ? { ...x, status: 'Invoiced' as QuoteStatus, invoiceNo: invNo, invoiceDate: new Date().toISOString().slice(0, 10) } : x)))
    toast(`Invoice ${invNo} created for ${r.no}.`)
  }

  const persistQuote = (): Quote | null => {
    if (!q.items.length) { alert('Add at least one item before saving.'); return null }
    const copy = JSON.parse(JSON.stringify(q)) as Quote
    const isNew = !copy.id
    let newQuotes = quotes
    let newSettings = settings
    if (copy.id) {
      newQuotes = quotes.map((x) => (x.id === copy.id ? copy : x))
      setQuotes((prev) => prev.map((x) => (x.id === copy.id ? copy : x)))
    } else {
      copy.id = uid()
      newQuotes = [copy, ...quotes]
      setQuotes((prev) => [copy, ...prev])
      newSettings = { ...settings, counter: (settings.counter || 0) + 1 }
      setSettings((s) => ({ ...s, counter: (s.counter || 0) + 1 }))
    }
    // Update savedRef immediately so subscribeShared doesn't overwrite the new quote
    // before the cloud save completes. Without this, a live Firestore echo
    // arriving before the save can wipe the just-added quote from local state.
    try {
      const { preparedBy: _, ...sharedSettings } = newSettings
      savedRef.current = JSON.stringify({ products, quotes: newQuotes, settings: sharedSettings })
    } catch {}

    // Save to cloud immediately so changes persist even if user refreshes right away.
    try {
      const { preparedBy: _, ...sharedSettings } = newSettings
      saveShared({ products, quotes: newQuotes, settings: sharedSettings }).catch(() => {})
    } catch {}

    setQ(copy)
    return copy
  }

  const downloadQuoteImage = async () => {
    const copy = persistQuote()
    if (!copy) return
    setView(copy)
    setSaving(true)
    try {
      await new Promise((r) => setTimeout(r, 650))
      const { default: html2canvas } = await import('html2canvas')
      const el = document.getElementById('print')
      if (!el) throw new Error('missing')
      const canvas = await html2canvas(el, { scale: 2, useCORS: true, backgroundColor: '#ffffff' })
      const a = document.createElement('a')
      a.href = canvas.toDataURL('image/png')
      a.download = `${copy.no || 'quotation'}.png`
      a.click()
      toast('Quotation saved as image.')
    } catch {
      toast('Could not render image. Try Print / PDF instead.')
    } finally {
      setSaving(false)
    }
  }

  const downloadQuotePDF = async () => {
    const copy = persistQuote()
    if (!copy) return
    setView(copy)
    setSaving(true)
    try {
      await new Promise((r) => setTimeout(r, 650))
      const { default: html2canvas } = await import('html2canvas')
      const { default: jsPDF } = await import('jspdf')
      const el = document.getElementById('print')
      if (!el) throw new Error('missing')
      const canvas = await html2canvas(el, { scale: 2, useCORS: true, backgroundColor: '#ffffff' })
      const imgData = canvas.toDataURL('image/png')
      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
      const imgProps = pdf.getImageProperties(imgData)
      const pdfWidth = pdf.internal.pageSize.getWidth()
      const pdfHeight = (imgProps.height * pdfWidth) / imgProps.width
      pdf.addImage(imgData, 'PNG', 0, 0, pdfWidth, pdfHeight)
      pdf.save(`${copy.no || 'quotation'}.pdf`)
      toast('Quotation saved as PDF.')
    } catch {
      toast('Could not create PDF. Try Print / PDF instead.')
    } finally {
      setSaving(false)
    }
  }

  const printQuote = (qt: Quote) => {
    setView(qt)
    setSaving(true)
    try {
      setTimeout(() => window.print(), 400)
    } catch {
      toast('Could not print.')
    } finally {
      setSaving(false)
    }
  }

  const saveQuote = () => {
    persistQuote()
  }

  const filteredQuotes = quotes
    .map((r, idx) => ({ r, idx }))
    .filter(({ r }) => {
      const s = qsearch.toLowerCase()
      const items = Array.isArray(r.items) ? r.items : []
      const hay = ((r.no || '') + ' ' + (r.customer?.name || '') + ' ' + items.map((i) => (i.name || '') + ' ' + (i.variant || '')).join(' ')).toLowerCase()
      return (filter === 'all' || r.status === filter) && hay.includes(s)
    })
    .sort((a, b) => {
      // ISO dates (YYYY-MM-DD) sort lexicographically; use original position as tie-breaker.
      const cmp = String(a.r.date || '').localeCompare(String(b.r.date || '')) || (a.idx - b.idx)
      return quoteSort === 'newest' ? -cmp : cmp
    })
    .map(({ r }) => r)

  const t = totals(q)
  const accepted = quotes.filter((x) => x.status === 'Accepted')
  const acceptedVal = accepted.reduce((s, x) => s + totals(x).total, 0)
  const pendingCount = quotes.filter((x) => ['Draft', 'Sent'].includes(x.status)).length
  const lowCount = products.filter((p) => p.stock <= 2).length
  const monthKey = new Date().toISOString().slice(0, 7)
  const monthQ = accepted.filter((x) => (x.date || '').startsWith(monthKey))
  const monthVal = monthQ.reduce((s, x) => s + totals(x).total, 0)
  const monthProfit = monthQ.reduce((s, x) => s + totals(x).profit, 0)
  const todayIso = new Date().toISOString().slice(0, 10)
  const followUps = quotes.filter((x) => x.status === 'Sent' && x.valid && x.valid < todayIso).slice(0, 5)
  const lowTop = [...products].filter((p) => p.stock <= 2).sort((a, b) => a.stock - b.stock).slice(0, 5)
  const spark = (() => {
    const vals: number[] = []
    for (let i = 13; i >= 0; i--) {
      const d = new Date(Date.now() - i * 864e5).toISOString().slice(0, 10)
      vals.push(accepted.filter((x) => x.date === d).reduce((s, x) => s + totals(x).total, 0))
    }
    return vals
  })()
  const botd = (() => {
    const cpus = products.filter((p) => p.stock > 0 && /ryzen|athlon|intel|celeron|pentium|\bi[3579]\b/i.test(p.name)).sort((a, b) => a.price - b.price)
    if (!cpus.length) return null
    const cpu = cpus[new Date().getDate() % cpus.length]
    const amd = /ryzen|athlon|am4|am5/i.test(cpu.name)
    const boards = products.filter((p) => p.category === 'Motherboard' && p.stock > 0 && (amd ? /b550|a520|x570|b650|a620/i.test(p.name) : /b660|h610|b760|z790|h510|b560/i.test(p.name))).sort((a, b) => a.price - b.price)
    const rams = products.filter((p) => p.category === 'RAM' && p.stock > 0).sort((a, b) => a.price - b.price)
    if (!boards.length || !rams.length) return null
    const parts = [cpu, boards[0], rams[0]]
    return { parts, total: parts.reduce((s, p) => s + p.price, 0) }
  })()
  const quoteBuild = () => {
    if (!botd) return
    botd.parts.forEach((p) => addItem(p))
    setTab('new')
  }

  const saveProduct = async () => {
    if (!pf || !pf.name.trim()) { alert('Enter a product name.'); return }
    if (pf.id) {
      setProducts((prev) => prev.map((x) => (x.id === pf.id ? { ...pf, id: String(pf.id) } as Product : x)))
      const p = products.find((x) => x.id === pf.id)
      if (p) await saveShared({ products: products.map((x) => (x.id === p.id ? { ...p, id: String(p.id) } as Product : x)), quotes, settings }).catch(() => {})
    } else {
      const newId = uid()
      const newProduct = { ...pf, id: newId } as Product
      setProducts((prev) => [newProduct, ...prev])
      await saveShared({ products: [newProduct, ...products], quotes, settings }).catch(() => {})
    }
    setPf(null)
  }

  const updateSupplierProduct = (id: string, patch: Partial<SupplierProduct>) => {
    setSupplierProducts((prev) => {
      const next = prev.map((x) => (x.id === id ? { ...x, ...patch } : x))
      const updated = next.find((x) => x.id === id)
      if (selSupplier?.id && updated && !String(id).startsWith('tmp-')) {
        saveSupplierProduct(selSupplier.id, updated).catch(() => {})
      }
      return next
    })
  }

  const exportData = () => {
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([JSON.stringify({ products, quotes, settings }, null, 2)], { type: 'application/json' }))
    a.download = `quotation-backup-${new Date().toISOString().slice(0, 10)}.json`
    a.click()
  }

  const importData = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    if (!f) return
    f.text().then(async (txt) => {
      try {
        const d = JSON.parse(txt)
        if (d.products) setProducts(d.products)
        if (d.quotes) setQuotes(d.quotes)
        if (d.settings) setSettings((s) => ({ ...s, ...d.settings }))
        toast('Backup imported.')
      } catch { alert('That file is not a valid backup.') }
    })
  }

  return (
    <div className="min-h-screen tech-grid bg-gradient-to-br from-[#A9CBEF] via-[#F0F5FA] to-[#3E8FD9] dark:from-[#14171B] dark:via-[#17263F] dark:to-[#14171B]">
      <div className="flex h-2"><div className="flex-1 bg-brand-blue" /><div className="flex-1 bg-brand-red" /><div className="flex-1 bg-brand-blue" /></div>
      <div className="flex items-start">
        <aside className={`hidden lg:flex sticky top-0 h-screen shrink-0 flex-col gap-1.5 py-4 bg-[#F0F5FA]/50 dark:bg-[#17263F]/75 backdrop-blur-[12px] border-r border-white/50 dark:border-[#3E8FD9]/25 z-30 transition-all ${railOpen ? 'w-44 px-3' : 'w-[72px] px-0 items-center'}`}>
          <div className={`flex items-center gap-2 mb-1 ${railOpen ? 'px-1' : ''}`}>
            <img src="/logo.png" alt="CRT" className="h-[47px] w-[47px] rounded-lg object-contain bg-white shadow shrink-0" title="ChrisRandomTech" />
            {railOpen && <span className="text-xs font-bold tracking-wide text-[#17263F] dark:text-[#F0F5FA] flex-1">MENU</span>}
            <button onClick={toggleRail} title={railOpen ? 'Collapse sidebar' : 'Expand sidebar'} className="grid place-items-center h-7 w-7 rounded-lg text-slate-500 hover:bg-white/70 dark:hover:bg-white/10 shrink-0">
              {railOpen ? <ChevronsLeft size={15} /> : <ChevronsRight size={15} />}
            </button>
          </div>
          {TABS.map((tb) => {
            const active = tab === tb.id
            const badge = tb.id === 'quotes' ? pendingCount : tb.id === 'products' ? lowCount : 0
            const label = tb.label + (badge ? ` (${badge})` : '')
            return (
              <div key={tb.id} className={`group relative ${railOpen ? '' : 'mx-auto'}`}>
                <button
                  title={label}
                  onClick={() => { setTab(tb.id); window.scrollTo(0, 0) }}
                  className={`transition-all hover:scale-[1.03] ${railOpen ? 'flex items-center gap-2.5 h-11 w-full px-3' : 'grid place-items-center h-11 w-11'} chamfer-sm ${active ? 'bg-gradient-to-br from-[#17263F] to-[#2F6FAD] text-white shadow-[0_6px_16px_-4px_rgba(23,38,63,0.7)]' : 'text-slate-600 dark:text-[#F0F5FA] hover:bg-white/70 dark:hover:bg-white/10'}`}
                >
                  <span className="shrink-0">{tb.icon}</span>
                  {railOpen && <span className="text-sm font-medium flex-1 text-left">{tb.label}</span>}
                  {!!badge && <span className={`${railOpen ? '' : 'absolute top-0 right-0'} min-w-5 h-5 px-1 rounded-full text-[10px] font-bold grid place-items-center bg-brand-red text-[#17263F]`}>{badge}</span>}
                </button>
                {!railOpen && (
                  <span className="pointer-events-none absolute left-full ml-3 top-1/2 -translate-y-1/2 whitespace-nowrap rounded-lg bg-[#17263F] text-[#F0F5FA] text-xs font-medium px-2.5 py-1.5 shadow-lg opacity-0 scale-95 group-hover:opacity-100 group-hover:scale-100 group-active:opacity-100 group-active:scale-100 group-focus-visible:opacity-100 transition-all z-50">
                    {label}
                  </span>
                )}
              </div>
            )
          })}
          <div className={`mt-auto pb-1 text-[#17263F] dark:text-[#F0F5FA] ${railOpen ? 'flex items-center gap-2 px-1' : 'flex flex-col items-center gap-1.5'}`}>
            <span className={`h-2.5 w-2.5 rounded-full shrink-0 ${cloud === 'ready' ? 'bg-emerald-500' : cloud === 'saving' ? 'bg-brand-red animate-pulse' : 'bg-slate-400'}`} title={cloud === 'ready' ? 'Saved to cloud' : cloud} />
            <span className="num text-[10px] font-semibold" title="Accepted this month">{railOpen ? `Month ${monthVal >= 1000 ? `₱${Math.round(monthVal / 1000)}k` : money(monthVal)}` : monthVal >= 1000 ? `₱${Math.round(monthVal / 1000)}k` : money(monthVal)}</span>
          </div>
        </aside>
        <div className="flex-1 min-w-0">
      <header className="sticky top-0 z-20 border-b border-white/40 bg-[#F0F5FA]/60 dark:bg-[#17263F]/75 dark:border-[#3E8FD9]/25 backdrop-blur-[12px] shadow-[0_2px_16px_-6px_rgba(23,38,63,0.35)]">
        <div className="max-w-6xl mx-auto px-4 h-16 flex items-center gap-4">
          <div className="flex items-center gap-2 shrink-0">
            <span className="logo-anim"><img src="/logo-banner.png" alt="CHRISRANDOMTECH" className="h-[52px] w-auto object-contain" /></span>
          </div>
          <nav className="flex gap-1.5 text-sm overflow-x-auto flex-1 lg:hidden py-1">
            {TABS.map((tb) => (
              <Button
                key={tb.id}
                variant={tab === tb.id ? 'default' : 'ghost'}
                size="sm"
                onClick={() => { setTab(tb.id); window.scrollTo(0, 0) }}
                className={tab === tb.id ? '!rounded-full !bg-gradient-to-r !from-[#17263F] !to-[#2F6FAD] shadow-[0_4px_14px_-4px_rgba(23,38,63,0.6)]' : '!rounded-full'}
              >
                {tb.icon}{tb.label}
              </Button>
            ))}
          </nav>
          <button onClick={() => { setTab('quotes'); window.scrollTo(0, 0) }} title="Pending quotes" className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-[#3E8FD9]/20 border border-[#3E8FD9]/40 px-3 py-1 text-xs font-medium text-[#17263F] dark:text-[#F0F5FA] hover:bg-[#3E8FD9]/30">
            {new Date().toLocaleDateString('en-PH', { month: 'short', day: 'numeric' })} · {pendingCount} pending
          </button>
          <div className="flex items-center gap-1 shrink-0 text-xs text-slate-500 rounded-full bg-white/40 dark:bg-white/5 border border-white/50 dark:border-white/10 px-1.5 py-0.5">
            <Button variant="ghost" size="sm" title={`Theme: ${theme} (click to change)`} onClick={cycleTheme}>
              {theme === 'light' ? <Sun size={14} /> : theme === 'dark' ? <Moon size={14} /> : <Monitor size={14} />}
            </Button>
            {cloud === 'ready'
              ? <span className="inline-flex items-center gap-1 text-emerald-600"><Cloud size={13} /> Saved</span>
              : cloud === 'saving'
                ? <span className="inline-flex items-center gap-1"><Cloud size={13} /> Saving…</span>
                : <span className="inline-flex items-center gap-1"><CloudOff size={13} /> Offline</span>}
            <Button variant="ghost" size="sm" title={user.email || 'Sign out'} onClick={() => signOut(auth)}><LogOut size={14} /></Button>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6">
        <div key={tab} className="tab-enter">
        {tab === 'dash' && (
          <section className="relative space-y-6">
            <div className="orb h-64 w-64 -left-24 top-24 bg-[#3E8FD9]/25" />
            <div className="orb orb-2 h-72 w-72 -right-20 bottom-0 bg-[#A9CBEF]/40" />
            <div className="flex items-end justify-between flex-wrap gap-3">
              <div>
                <div className="hud-eyebrow hidden sm:block">SYS.01 // command deck</div>
                <h1 className="text-2xl font-semibold">Overview <span className="inline-block h-1.5 w-16 rounded-full bg-gradient-to-r from-brand-blue to-brand-red align-middle ml-1" /></h1>
              </div>
              <Button variant="accent" className="chamfer-sm glow-cta" onClick={() => { resetQuote(); setTab('new') }}><Plus size={15} /> New quote</Button>
            </div>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                { label: 'Total quotes', value: String(Math.round(cQuotes)), bar: '#A9CBEF' },
                { label: 'Pending (Draft + Sent)', value: String(Math.round(cPend)), bar: '#17263F' },
                { label: 'Accepted value', value: money(cAcc), bar: '#3E8FD9' },
                { label: 'Products', value: String(Math.round(cProd)), bar: '#A9CBEF' },
              ].map((s) => (
                <Card key={s.label} className="chamfer overflow-hidden border-t-4" style={{ borderTopColor: s.bar }}><CardContent><div className="text-slate-500 dark:text-slate-400 text-sm">{s.label}</div><div className={`num text-xl mt-1 font-semibold stat-glow text-slate-900 dark:text-slate-100`}>{s.value}</div></CardContent></Card>
              ))}
            </div>
            <div className="grid md:grid-cols-2 gap-3">
              <Card className="chamfer overflow-hidden border-t-4" style={{ borderTopColor: '#3E8FD9' }}>
                <CardHeader>Follow up <span className="text-xs font-normal text-slate-500">expired Sent quotes</span></CardHeader>
                {followUps.map((r) => (
                  <button key={r.id} onClick={() => setView(r)} className="w-full flex justify-between px-4 py-2.5 text-left text-sm hover:bg-[#3E8FD9]/15 dark:hover:bg-slate-800 border-b last:border-0 border-slate-100 dark:border-slate-800">
                    <span><span className="num">{r.no}</span><span className="ml-2">{r.customer?.name || 'No name'}</span></span>
                    <span className="text-brand-reddark text-xs">expired {r.valid}</span>
                  </button>
                ))}
                {!followUps.length && <p className="px-4 py-6 text-center text-sm text-slate-500">Nothing overdue. Every Sent quote is still valid.</p>}
              </Card>
              <Card className="chamfer overflow-hidden border-t-4" style={{ borderTopColor: '#17263F' }}>
                <CardHeader>Restock radar <span className="text-xs font-normal text-slate-500">≤2 left</span></CardHeader>
                {lowTop.map((p) => (
                  <button key={p.id} onClick={() => { setTab('products'); setPsearch(p.name) }} className="w-full flex justify-between px-4 py-2.5 text-left text-sm hover:bg-red-50 dark:hover:bg-slate-800 border-b last:border-0 border-slate-100 dark:border-slate-800">
                    <span>{p.name}{p.variant ? ` (${p.variant})` : ''}</span>
                    <span className="num text-brand-reddark font-semibold">{p.stock} left</span>
                  </button>
                ))}
                {!lowTop.length && <p className="px-4 py-6 text-center text-sm text-slate-500">Shelves healthy — nothing at reorder level.</p>}
              </Card>
            </div>
            <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
              <Card className="chamfer overflow-hidden border-t-4 lift" style={{ borderTopColor: '#A9CBEF' }}>
                <CardHeader>Sales pulse <span className="text-xs font-normal text-slate-500">accepted, last 14 days</span></CardHeader>
                <CardContent>
                  {(() => {
                    const max = Math.max(...spark, 1)
                    const pts = spark.map((v, i) => `${(i / (spark.length - 1)) * 260},${52 - (v / max) * 46}`).join(' ')
                    return (
                      <svg viewBox="0 0 260 56" className="w-full h-14">
                        <defs>
                          <linearGradient id="sparkfill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#3E8FD9" stopOpacity="0.55" />
                            <stop offset="100%" stopColor="#3E8FD9" stopOpacity="0.05" />
                          </linearGradient>
                        </defs>
                        <polygon points={`0,56 ${pts} 260,56`} fill="url(#sparkfill)" />
                        <polyline points={pts} fill="none" stroke="#17263F" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
                      </svg>
                    )
                  })()}
                  <div className="flex justify-between text-xs text-slate-500 mt-1"><span>14 days ago</span><span className="num font-semibold text-[#17263F]">{money(spark.reduce((s, v) => s + v, 0))} total</span><span>today</span></div>
                </CardContent>
              </Card>
              {botd ? (
                <Card className="chamfer overflow-hidden border-t-4 lift" style={{ borderTopColor: '#3E8FD9' }}>
                  <CardHeader>Build of the day <span className="text-xs font-normal text-slate-500">compatible trio, in stock</span></CardHeader>
                  <CardContent className="space-y-2">
                    {botd.parts.map((p) => {
                      const src = photoOf(p)
                      return (
                        <div key={p.id} className="flex items-center gap-2 text-sm">
                          {src ? <img src={src} alt="" className="h-9 w-9 rounded object-cover border" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }} /> : null}
                          <span className="flex-1">{p.name}{p.variant ? ` (${p.variant})` : ''}</span>
                          <span className="num">{money(p.price)}</span>
                        </div>
                      )
                    })}
                    <div className="flex justify-between items-center pt-1">
                      <span className="num font-semibold">{money(botd.total)}</span>
                      <Button size="sm" variant="accent" onClick={quoteBuild}><Plus size={14} /> Quote this build</Button>
                    </div>
                  </CardContent>
                </Card>
              ) : (
                <Card className="chamfer overflow-hidden border-t-4" style={{ borderTopColor: '#3E8FD9' }}>
                  <CardHeader>Build of the day</CardHeader>
                  <CardContent><p className="text-sm text-slate-500">Add an in-stock CPU, motherboard and RAM to unlock daily combos.</p></CardContent>
                </Card>
              )}
              <Card className="chamfer overflow-hidden border-t-4 lift md:col-span-2 xl:col-span-1" style={{ borderTopColor: '#17263F' }}>
                <CardHeader>Rig showcase <span className="text-xs font-normal text-slate-500">hover to orbit · click dims RGB</span></CardHeader>
                <CardContent>
                  <RigShowcase />
                </CardContent>
              </Card>
            </div>
            <Card className="chamfer">
              <CardHeader>Recent quotes</CardHeader>
              {quotes.slice(0, 5).map((r) => (
                <button key={r.id} onClick={() => setView(r)} className="w-full flex justify-between px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800 border-b last:border-0 border-slate-100 dark:border-slate-800">
                  <span><span className="num text-sm">{r.no}</span><span className="ml-2">{r.customer?.name || 'No name'}</span></span>
                  <span className="num">{money(totals(r).total)}</span>
                </button>
              ))}
              {!quotes.length && <p className="px-4 py-8 text-center text-slate-500">No quotes yet. Create your first quote.</p>}
            </Card>
          </section>
        )}

        {tab === 'new' && (
          <section className="grid lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2 space-y-6">
              <Card><CardContent className="space-y-3">
                <div className="flex justify-between items-center"><CardTitle>Customer</CardTitle><span className="num text-sm text-slate-500">{q.no}</span></div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <Input placeholder="Customer name" value={q.customer.name} onChange={(e) => setQ({ ...q, customer: { ...q.customer, name: e.target.value } })} />
                   <label className="text-sm font-medium text-slate-600 dark:text-slate-300">Mode of Payment
                     <Select className="mt-1" value={q.paymentMode || ''} onChange={(e) => setQ({ ...q, paymentMode: e.target.value })}>
                       <option value="">Select mode</option>
                       <option value="Cash">Cash</option>
                       <option value="GCash">GCash</option>
                       <option value="Bank Transfer">Bank Transfer</option>
                       <option value="Credit Card">Credit Card</option>
                       <option value="Cheque">Cheque</option>
                       <option value="Installment">Installment</option>
                     </Select>
                   </label>
                  <Input placeholder="Phone or email" value={q.customer.contact} onChange={(e) => setQ({ ...q, customer: { ...q.customer, contact: e.target.value } })} />
                  <Input className="sm:col-span-2" placeholder="Address" value={q.customer.address} onChange={(e) => setQ({ ...q, customer: { ...q.customer, address: e.target.value } })} />
                </div>
              </CardContent></Card>

              <Card><CardContent>
                <CardTitle>Items</CardTitle>
                <div className="relative mt-3">
                  <Input placeholder="Search products to add (e.g. RTX, SSD, Ryzen)" value={search} onChange={(e) => setSearch(e.target.value)} />
                  {!!search && (
                    <div className="absolute z-10 mt-1 w-full max-h-64 overflow-auto rounded-lg border bg-white dark:bg-slate-900 shadow-lg">
                      {matches.map((p) => (
                        <button key={p.id} onClick={() => addItem(p)} className="w-full flex justify-between px-3 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800">
                          <span>{p.name}{p.variant ? <span className="ml-1 text-brand-bluedark">[{p.variant}]</span> : null} <span className="text-slate-500">· {p.category}</span></span>
                          <span className="num">{money(p.price)}</span>
                        </button>
                      ))}
                      <button onClick={() => { setQ({ ...q, items: [...q.items, { key: uid(), pid: null, name: search, variant: '', imageUrl: '', qty: 1, cost: 0, margin: settings.markup || 20, price: 0, category: '' }] }); setSearch('') }} className="w-full px-3 py-2 text-left text-sm text-brand-reddark border-t">
                        Add "{search}" as custom item
                      </button>
                    </div>
                  )}
                </div>
                <div className="mt-4 overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-700 text-left">
                        <th className="py-2 px-3 text-xs text-slate-500 font-medium w-[52px]">QTY</th>
                        <th className="py-2 px-3 text-xs text-slate-500 font-medium w-[120px]">TYPE</th>
                        <th className="py-2 px-3 text-xs text-slate-500 font-medium min-w-[200px]">PRODUCT NAME</th>
                        <th className="py-2 px-3 text-xs text-slate-500 font-medium text-right w-[88px]">COST</th>
                        <th className="py-2 px-3 text-xs text-slate-500 font-medium text-right w-[56px]">%</th>
                        <th className="py-2 px-3 text-xs text-slate-500 font-medium text-right w-[92px]">SRP</th>
                        <th className="py-2 px-3 text-xs text-slate-500 font-medium text-right w-[96px]">AMOUNT</th>
                        <th className="py-2 px-3 text-xs text-slate-500 font-medium text-right w-[78px]">ORDER</th>
                      </tr>
                    </thead>
                    <tbody>
                      {q.items.map((it, i) => {
                        const src = it.imageUrl || photoOf(products.find((p) => p.id === it.pid) || { imageUrl: '', sku: '' })
                        const pc = it.pid ? products.find((p) => p.id === it.pid)?.category : (it.category || '')
                        const lineAmount = it.qty * it.price
                        return (
                          <tr key={it.key} className="border-b border-slate-100 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50">
                            <td className="py-2 px-3 text-right">
                              <Input type="number" min={1} className="num mt-0 text-xs w-16" value={it.qty} onChange={(e) => setItem(i, { qty: Number(e.target.value) })} />
                            </td>
                            <td className="py-2 px-3">
                              <Input placeholder="Category" className="num mt-0 text-xs w-full" value={it.category || pc} onChange={(e) => setItem(i, { category: e.target.value })} />
                            </td>
                            <td className="py-2 px-3">
                              <div className="flex items-start gap-2">
                                {src ? <img src={src} alt="" className="h-8 w-8 rounded-md object-cover border shrink-0" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }} /> : null}
                                <textarea value={it.name} onChange={(e) => setItem(i, { name: e.target.value })} className="bg-transparent border-none focus:ring-0 text-sm min-w-[160px] resize-none leading-tight" rows={2} style={{ lineHeight: '1.25' }} />
                              </div>
                            </td>
                            <td className="py-2 px-3 text-right">
                              <Input type="number" min={0} className="num mt-0 text-xs text-right w-20" value={it.cost || 0} onChange={(e) => setItemCost(i, Number(e.target.value))} />
                            </td>
                            <td className="py-2 px-3 text-right">
                              <Input type="number" min={0} className="num mt-0 text-xs text-right w-14" value={it.margin ?? settings.markup ?? 20} onChange={(e) => setItemMargin(i, Number(e.target.value))} />
                            </td>
                            <td className="py-2 px-3 text-right">
                              <Input type="number" min={0} className="num font-medium mt-0 text-xs text-right w-20" value={it.price} onChange={(e) => setItemPrice(i, Number(e.target.value))} />
                            </td>
                            <td className="py-2 px-3 text-right">
                              <Input type="number" min={0} className="num font-bold mt-0 text-xs text-right w-20" value={lineAmount} onChange={(e) => {
                                const val = Number(e.target.value)
                                if (!isNaN(val) && val >= 0) {
                                  const cost = it.cost || 0
                                  const margin = cost > 0 ? Math.round((val / it.qty / cost - 1) * 100) : 0
                                  const srp = cost > 0 ? Math.round(val / it.qty) : val
                                  setItem(i, { price: srp, margin })
                                }
                              }} />
                            </td>
                            <td className="py-2 px-3 text-right">
                              <div className="inline-flex items-center gap-0.5">
                                <button className="text-slate-400 hover:text-brand-blue disabled:opacity-25 disabled:hover:text-slate-400 px-0.5" title="Move part up" disabled={i === 0} onClick={() => moveItem(i, i - 1)}><ArrowUp size={14} /></button>
                                <button className="text-slate-400 hover:text-brand-blue disabled:opacity-25 disabled:hover:text-slate-400 px-0.5" title="Move part down" disabled={i === q.items.length - 1} onClick={() => moveItem(i, i + 1)}><ArrowDown size={14} /></button>
                                <button className="text-slate-400 hover:text-red-600 px-1" title="Remove line" onClick={() => setQ({ ...q, items: q.items.filter((_, xi) => xi !== i) })}><X size={14} /></button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                  {!q.items.length && <p className="py-8 text-center text-slate-500">No items yet. Search above to add products.</p>}
                  {!!q.items.length && <p className="py-2 text-xs text-slate-400">Use ↑ / ↓ to reorder parts. Saved product prices are used as-is — markup (%) only changes the SRP when you edit cost / % / SRP manually.</p>}
                </div>
              </CardContent></Card>

              <Card><CardContent className="space-y-3">
                <CardTitle>Notes and terms</CardTitle>
                <Textarea rows={3} value={q.notes} onChange={(e) => setQ({ ...q, notes: e.target.value })} />
              </CardContent></Card>
            </div>

            <aside className="space-y-4 lg:sticky lg:top-20 self-start">
              {(() => {
                const cust = q.customer.name.trim().toLowerCase()
                const hist = cust ? quotes.filter((x) => (x.customer?.name || '').toLowerCase() === cust) : []
                const histTotal = hist.reduce((s, x) => s + totals(x).total, 0)
                const alerts: string[] = []
                q.items.forEach((it) => {
                  const p = products.find((x) => x.id === it.pid)
                  if (p && p.stock < it.qty) alerts.push(`${it.name}: only ${p.stock} in stock for qty ${it.qty}`)
                  if (it.cost > 0 && it.price < it.cost) alerts.push(`${it.name}: selling below cost`)
                })
                if (!hist.length && !alerts.length) return null
                return (
                  <Card className="border-t-4" style={{ borderTopColor: '#A9CBEF' }}><CardContent className="space-y-2 text-sm">
                    <CardTitle className="text-sm uppercase tracking-wide text-slate-500">Clerk notes</CardTitle>
                    {!!hist.length && <div>Repeat buyer — <b>{hist.length}</b> past quote(s), <span className="num">{money(histTotal)}</span> lifetime. Last: {hist[0].no} ({hist[0].status}).</div>}
                    {alerts.map((a, i) => <div key={i} className="text-brand-reddark">⚠ {a}</div>)}
                  </CardContent></Card>
                )
              })()}
              <Card><CardContent className="space-y-3">
                <CardTitle>Summary</CardTitle>
                <div className="flex gap-2 items-center text-sm">
                  <span className="flex-1">Discount</span>
                  <Input type="number" min={0} className="num !w-24" value={manualTotal !== null ? Math.max(0, t.sub - manualTotal) : q.discount} onChange={(e) => { const val = Number(e.target.value); if (!isNaN(val)) { setManualTotal(null); setQ({ ...q, discount: val }) } }} />
                  <Select className="!w-16" value={manualTotal !== null ? '₱' : q.discountType} disabled={manualTotal !== null} onChange={(e) => setQ({ ...q, discountType: e.target.value as '%' | '₱' })}><option value="%">%</option><option value="₱">₱</option></Select>
                </div>
                <div className="flex gap-2 items-center text-sm">
                  <span className="flex-1 font-bold">Total</span>
                  <Input type="number" min={0} className="num !w-24 font-bold text-blue-600 dark:text-blue-400" value={manualTotal !== null ? manualTotal : t.total} onChange={(e) => { const val = Number(e.target.value); if (!isNaN(val)) { setManualTotal(val); setQ(prev => ({ ...prev, discount: Math.max(0, prev.items.reduce((s, i) => s + i.qty * i.price, 0) - val), discountType: '₱' as const })) } }} />
                </div>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button className="w-full sm:w-auto" onClick={() => saveQuote() }><Save size={15} /> Save quotation</Button>
                  <Button variant="outline" onClick={() => saveQuote() }>Save draft</Button>
                  <Button variant="outline" onClick={() => setTab('quotes')}><FolderOpen size={15} /> Load</Button>
                  <Button variant="secondary" className="w-full sm:w-auto" disabled={saving} onClick={downloadQuoteImage}><Download size={15} /> {saving ? 'Rendering…' : 'Save as image'}</Button>
                  <Button variant="secondary" className="w-full sm:w-auto" disabled={saving} onClick={downloadQuotePDF}><FileText size={15} /> Save as PDF</Button>
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" onClick={() => { const copy = persistQuote(); if (copy) printQuote(copy) }}><Printer size={15} /> Print quotation</Button>
                  <Button variant="ghost" size="sm" className="flex-1" onClick={() => setConfirmBox({
                    title: 'Clear this quotation?',
                    message: <>This will discard the quotation currently on the sheet{q.no ? <> (<b>{q.no}</b>)</> : null}{q.customer?.name ? <> for <b>{q.customer.name}</b></> : null}. Saved quotations will not be affected.</>,
                    confirmLabel: 'Clear quotation',
                    destructive: true,
                    onConfirm: () => { resetQuote(); toast('Quotation cleared.') },
                  })}>Clear</Button>
                </div>
              </CardContent></Card>
              <Card className="border-dashed"><CardContent className="space-y-2">
                <CardTitle className="text-sm uppercase tracking-wide text-slate-500">Costing · internal only</CardTitle>
                <div className="flex justify-between text-sm"><span>Supplier cost</span><span className="num">{money(t.cost)}</span></div>
                <div className="flex justify-between text-sm"><span>Margin</span><span className="num">{t.sub ? Math.round((t.profit / t.sub) * 100) : 0}%</span></div>
                <div className="flex justify-between pt-2 border-t font-semibold text-emerald-600"><span>Est. profit</span><span className="num">{money(t.profit)}</span></div>
                <p className="text-[11px] text-slate-400">Not shown on the customer printout.</p>
              </CardContent></Card>
            </aside>
          </section>
        )}

        {tab === 'quotes' && (
          <section className="space-y-4">
            <div className="flex flex-wrap gap-3 justify-between items-center">
              <h1 className="text-2xl font-semibold">Saved quotations <span className="inline-block h-1.5 w-16 rounded-full bg-gradient-to-r from-brand-blue to-brand-red align-middle ml-1" /></h1>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => document.getElementById('load-quote-file')?.click()}><Upload size={13} /> Load from file</Button>
                <input id="load-quote-file" type="file" accept=".json" className="hidden" onChange={(e) => {
                  const f = e.target.files?.[0]; if (!f) return
                  f.text().then(async (txt) => {
                    try {
                      const d = JSON.parse(txt)
                      const list = Array.isArray(d) ? d : d.quotes || [d]
                      const fixed = list.map((r: Quote) => ({ ...r, id: r.id || uid() }))
                      setQuotes((prev) => [...fixed, ...prev]); toast(`Loaded ${fixed.length} quotation(s).`)
                    } catch { alert('Not a valid quotation file.') }
                  }); e.target.value = ''
                }} />
              </div>
            </div>
            <Card><CardContent className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <Input className="pl-9" placeholder="Search quotation — customer, number, item…" value={qsearch} onChange={(e) => setQsearch(e.target.value)} />
              </div>
              <Select className="sm:!w-40" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}>
                <option value="all">All statuses</option><option>Draft</option><option>Sent</option><option>Accepted</option><option>Declined</option>
              </Select>
              <Select className="sm:!w-40" value={quoteSort} onChange={(e) => setQuoteSort(e.target.value as typeof quoteSort)} title="Sort quotations by date">
                <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
              </Select>
              {(qsearch || filter !== 'all') && <Button variant="ghost" size="sm" onClick={() => { setQsearch(''); setFilter('all') }}>Clear</Button>}
            </CardContent></Card>
            <p className="text-sm text-slate-500">{filteredQuotes.length} of {quotes.length} quotations {qsearch && <>matching “{qsearch}”</>}</p>
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[720px]">
                  <thead className="text-left text-slate-500"><tr className="border-b"><th className="p-3 font-medium">No.</th><th>Customer</th><th><button className="inline-flex items-center gap-1 hover:text-slate-700 dark:hover:text-slate-200" title="Toggle date sorting" onClick={() => setQuoteSort((d) => d === 'newest' ? 'oldest' : 'newest')}>Date {quoteSort === 'newest' ? <ArrowDown size={12} /> : <ArrowUp size={12} />}</button></th><th>Status</th><th className="text-right">Total</th><th className="p-3 text-right">Actions</th></tr></thead>
                  <tbody>
                    {filteredQuotes.map((r) => (
                      <tr key={r.id} className="border-b last:border-0 border-slate-100 dark:border-slate-800">
                        <td className="p-3 num">{r.no}</td>
                        <td>{r.customer?.name || '—'}</td>
                        <td>{r.date}</td>
                        <td>
                          <Select className="!w-32 !py-1" value={r.status} onChange={(e) => changeStatus(r, e.target.value as QuoteStatus)}>
                            <option>Draft</option><option>Sent</option><option>Accepted</option><option>Declined</option>
                          </Select>
                        </td>
                        <td className="num text-right">{money(totals(r).total)}</td>
                        <td className="p-3 text-right whitespace-nowrap space-x-1">
                          <Button variant="default" size="sm" onClick={() => { setManualTotal(null); setQ(JSON.parse(JSON.stringify(r))); setTab('new') }}><FolderOpen size={12} /> Load</Button>
                          <Button variant="outline" size="sm" title="Duplicate as a new quotation" onClick={() => {
                            const copy = JSON.parse(JSON.stringify(r)) as Quote
                            copy.id = null
                            copy.status = 'Draft'
                            setManualTotal(null)
                            setQ(copy)
                            const saved = persistQuote()
                            if (saved) {
                              setQ(saved)
                              setTab('new')
                              toast('Duplicated and saved as a new quotation.')
                            }
                          }}><Plus size={12} /> Duplicate</Button>
                          <Button variant="outline" size="sm" onClick={() => setView(r)}>View</Button>
                          {r.status === 'Accepted' && <Button variant="accent" size="sm" onClick={() => convertToInvoice(r)}><FileText size={12} /> Invoice</Button>}
                          <Button variant="outline" size="sm" title="Save this quotation to a file" onClick={() => {
                            const a = document.createElement('a')
                            a.href = URL.createObjectURL(new Blob([JSON.stringify(r, null, 2)], { type: 'application/json' }))
                            a.download = `${r.no}.json`; a.click()
                          }}><Download size={12} /> Save</Button>
                          <Button variant="ghost" size="sm" className="text-red-600" onClick={() => deleteQuote(r)}><Trash2 size={12} /></Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!filteredQuotes.length && <p className="py-10 text-center text-slate-500">No quotations found. Try another search.</p>}
              </div>
            </Card>
          </section>
        )}

        {tab === 'invoice' && (
          <section className="space-y-4">
            <div className="flex flex-wrap gap-3 justify-between items-center">
              <h1 className="text-2xl font-semibold">Invoices <span className="inline-block h-1.5 w-16 rounded-full bg-gradient-to-r from-brand-blue to-brand-red align-middle ml-1" /></h1>
            </div>
            <Card><CardContent className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1">
                <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <Input className="pl-9" placeholder="Search invoices — customer, number, invoice no…" value={qsearch} onChange={(e) => setQsearch(e.target.value)} />
              </div>
              {(qsearch) && <Button variant="ghost" size="sm" onClick={() => { setQsearch('') }}>Clear</Button>}
            </CardContent></Card>
            <p className="text-sm text-slate-500">{quotes.filter((r) => r.status === 'Invoiced').length} invoice(s)</p>
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[720px]">
                  <thead className="text-left text-slate-500"><tr className="border-b"><th className="p-3 font-medium">Invoice No.</th><th>Quotation No.</th><th>Customer</th><th>Date</th><th className="text-right">Total</th><th className="p-3 text-right">Actions</th></tr></thead>
                  <tbody>
                    {quotes.filter((r) => r.status === 'Invoiced').map((r) => (
                      <tr key={r.id} className="border-b last:border-0 border-slate-100 dark:border-slate-800">
                        <td className="p-3 num">{r.invoiceNo || '—'}</td>
                        <td className="p-3 num">{r.no}</td>
                        <td>{r.customer?.name || '—'}</td>
                        <td>{r.invoiceDate || r.date}</td>
                        <td className="num text-right">{money(totals(r).total)}</td>
                        <td className="p-3 text-right whitespace-nowrap space-x-1">
                          <Button variant="default" size="sm" onClick={() => { setQ(JSON.parse(JSON.stringify(r))); setTab('new') }}><FolderOpen size={12} /> Load</Button>
                          <Button variant="outline" size="sm" onClick={() => setView(r)}>View</Button>
                          {r.status === 'Accepted' && <Button variant="accent" size="sm" onClick={() => convertToInvoice(r)}><FileText size={12} /> Invoice</Button>}
                          <Button variant="ghost" size="sm" className="text-red-600" onClick={() => { changeStatus(r, 'Accepted') }}>Revert</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {!quotes.filter((r) => r.status === 'Invoiced').length && <p className="py-10 text-center text-slate-500">No invoices yet. Accept a quotation and convert it to an invoice.</p>}
            </Card>
          </section>
        )}

        {tab === 'products' && (
          <section className="space-y-4">
            <div className="flex flex-wrap gap-3 justify-between items-center">
              <h1 className="text-2xl font-semibold">Product catalog <span className="inline-block h-1.5 w-16 rounded-full bg-gradient-to-r from-brand-blue to-brand-red align-middle ml-1" /></h1>
              <div className="flex gap-2 flex-wrap">
                <Input className="!w-56" placeholder="Search products" value={psearch} onChange={(e) => setPsearch(e.target.value)} />
                <Button variant="outline" onClick={() => document.getElementById('loyverse-csv')?.click()}><Upload size={13} /> Import</Button>
                <Button variant="outline" title="Set all product prices to 0" onClick={() => { if (confirm('Remove ALL prices? Every product price becomes 0.')) setProducts((prev) => prev.map((p) => ({ ...p, price: 0 }))) }}>Clear prices</Button>
                <input id="loyverse-csv" type="file" accept=".csv" className="hidden" onChange={(e) => {
                  const f = e.target.files?.[0]; if (!f) return
                  f.text().then(async (txt) => {
                    try {
                      const r = importLoyverseCsv(txt, products)
                      setProducts([...r.products])
                      toast(`Loyverse import done. Added ${r.added}, updated ${r.updated}, skipped ${r.skipped}.`)
                    } catch (x: unknown) { alert(x instanceof Error ? x.message : 'Could not read that CSV.') }
                  }); e.target.value = ''
                }} />
                <Button onClick={() => setPf({ name: '', variant: '', category: 'Other', price: 0, stock: 0 })}>Add product</Button>
              </div>
            </div>
            <Card>
              <CardContent className="flex flex-wrap gap-2">
                {['All', ...CATS].map((c) => {
                  const n = c === 'All' ? products.length : products.filter((p) => p.category === c).length
                  if (c !== 'All' && n === 0) return null
                  const active = catFilter === c
                  return (
                    <button
                      key={c}
                      onClick={() => setCatFilter(c)}
                      className={active
                        ? 'inline-flex items-center gap-1.5 rounded-full bg-brand-blue px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wide text-white'
                        : 'inline-flex items-center gap-1.5 rounded-full border border-slate-300 dark:border-slate-700 px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wide hover:bg-slate-100 dark:hover:bg-slate-800'}
                    >
                      {c}<span className={active ? 'opacity-80 num' : 'text-slate-400 num'}>{n}</span>
                    </button>
                  )
                })}
              </CardContent>
            </Card>
            <Card>
              <div className="overflow-x-auto">
                <table className="w-full text-sm min-w-[680px]">
                  <thead className="text-left text-slate-500"><tr className="border-b"><th className="p-3 font-medium">Photo</th><th className="font-medium">Product</th><th>Variant</th><th>Category</th><th className="text-right">Cost</th><th className="text-right">SRP</th><th className="text-right">Stock</th><th className="p-3" /></tr></thead>
                  <tbody>
                    {products.filter((x) => (catFilter === 'All' || x.category === catFilter) && (x.name + ' ' + (x.variant || '') + x.category).toLowerCase().includes(psearch.toLowerCase())).map((p) => (
                      <tr key={p.id} className="border-b last:border-0 border-slate-100 dark:border-slate-800">
                        <td className="p-3">{photoOf(p) ? <img src={photoOf(p)} alt="" className="h-10 w-10 rounded object-cover border" onError={(e) => { (e.target as HTMLImageElement).style.display = 'none' }} /> : <span className="text-slate-300 text-xs">No photo</span>}</td>
                        <td className="p-3">{p.name}</td><td className="text-brand-bluedark">{p.variant || '—'}</td><td><Badge className="uppercase tracking-wide">{p.category}</Badge></td>
                        <td className="num text-right text-slate-500">{p.cost ? money(p.cost) : '—'}</td>
                        <td className="num text-right">{money(p.price)}</td>
                        <td className={cn('num text-right', p.stock <= 2 && 'text-brand-reddark font-semibold')}>{p.stock}</td>
                        <td className="p-3 text-right whitespace-nowrap space-x-1">
                          <Button variant="outline" size="sm" onClick={() => setPf({ ...p })}>Edit</Button>
                          <Button variant="ghost" size="sm" className="text-red-600" onClick={() => setProducts((prev) => prev.filter((x) => x.id !== p.id))}>Delete</Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!products.filter((x) => (catFilter === 'All' || x.category === catFilter) && (x.name + ' ' + (x.variant || '') + x.category).toLowerCase().includes(psearch.toLowerCase())).length && (
                  <p className="py-10 text-center text-slate-500">No products in {catFilter}. Try another category or search.</p>
                )}
              </div>
            </Card>
          </section>
        )}

        {tab === 'suppliers' && (
          <section className="space-y-4">
            <div className="flex flex-wrap gap-3 justify-between items-center">
              <h1 className="text-2xl font-semibold">Supplier catalog <span className="inline-block h-1.5 w-16 rounded-full bg-gradient-to-r from-brand-blue to-brand-red align-middle ml-1" /></h1>
              <div className="flex gap-2 flex-wrap">
                <Button variant="outline" onClick={() => setSelSupplier({ id: '', name: '', contact: '', address: '', createdAt: Date.now() })}>New supplier</Button>
                <input id="sup-csv" type="file" accept=".csv" className="hidden" onChange={(e) => {
                  const f = e.target.files?.[0]; if (!f || !selSupplier) return
                  f.text().then(async (txt) => {
                    try {
                      const parsed = await importLoyverseCsvToSupplier(selSupplier.id, txt)
                      setSupplierProducts([...supplierProducts, ...parsed])
                      toast(`Imported ${parsed.length} product(s) into ${selSupplier.name}`)
                    } catch (x: unknown) { alert(x instanceof Error ? x.message : 'Could not read CSV.') }
                  }); e.target.value = ''
                }} />
              </div>
            </div>

            <Card>
              <CardContent className="space-y-4">
                <div className="flex flex-wrap gap-3">
                  {suppliers.map((s) => (
                    <button key={s.id} onClick={() => setSelSupplier(s)} className={`
                      inline-flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-all
                      ${selSupplier?.id === s.id ? 'bg-brand-blue text-white shadow-lg' : 'bg-white/60 dark:bg-white/5 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'}
                    `}>
                      <div className="flex flex-col">
                        <span className="font-semibold">{s.name}</span>
                        <span className="text-xs text-slate-500">{s.contact || ''}</span>
                      </div>
                    </button>
                  ))}
                  <button onClick={() => setSelSupplier({ id: '', name: '', contact: '', address: '', createdAt: Date.now() })} className="flex flex-col items-center gap-2 rounded-lg px-4 py-2.5 border border-slate-300 dark:border-slate-700 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
                    <Plus size={14} />
                    <span className="text-xs">New supplier</span>
                  </button>
                </div>
              </CardContent>
            </Card>

            {selSupplier && (
              <div className="space-y-4">
                <Card className="border-t-4 border-brand-blue">
                  <CardHeader className="flex justify-between items-center">
                    <div className="flex items-center gap-3">
                      <span className="text-brand-bluedark text-lg font-bold">{selSupplier.name}</span>
                    </div>
                    <div className="flex gap-2">
                      <Button variant="outline" size="sm" onClick={() => setSelSupplier(null)}>Back</Button>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="flex gap-4 pt-2">
                      <div className="flex-1">
                        <label className="text-xs text-slate-500 uppercase tracking-wide mb-1 block">Supplier name</label>
                        <Input className="w-full" value={selSupplier.name} onChange={(e) => setSelSupplier({ ...selSupplier, name: e.target.value })} />
                      </div>
                      <div className="flex-1">
                        <label className="text-xs text-slate-500 uppercase tracking-wide mb-1 block">Contact</label>
                        <Input className="w-full" value={selSupplier.contact || ''} onChange={(e) => setSelSupplier({ ...selSupplier, contact: e.target.value })} />
                      </div>
                      <div className="flex-1">
                        <label className="text-xs text-slate-500 uppercase tracking-wide mb-1 block">Address</label>
                        <Input className="w-full" value={selSupplier.address || ''} onChange={(e) => setSelSupplier({ ...selSupplier, address: e.target.value })} />
                      </div>
                    </div>
                    <div className="flex gap-2 mt-2">
                      <Button variant="outline" onClick={async () => {
                        try {
                          if (!selSupplier?.name?.trim()) { alert('Enter a supplier name.'); return }
                          if (!selSupplier.id) {
                            const newId = uid()
                            const updated: Supplier = { ...selSupplier, id: newId, createdAt: Date.now() }
                            await migrateLocalFiles('', newId).catch(() => {})
                            await saveSupplier(updated)
                            setSelSupplier(updated)
                            setSuppliers((prev) => [...prev, updated])
                            toast('Supplier saved.')
                          } else {
                            await saveSupplier(selSupplier)
                            setSuppliers((prev) => prev.map((s) => s.id === selSupplier.id ? selSupplier : s))
                            toast('Supplier saved.')
                          }
                        } catch (err) {
                          alert('Save failed: ' + (err instanceof Error ? err.message : String(err)))
                        }
                      }}>Save supplier</Button>
                      <Button variant="outline" onClick={() => { if (!confirm('Delete supplier "' + selSupplier.name + '"? This cannot be undone.')) return; if (selSupplier.id) { deleteSupplier(selSupplier.id).catch(() => {}) } setSelSupplier(null); setSupplierProducts([]); setSupplierFiles([]) }}>Delete supplier</Button>
                    </div>
                  </CardContent>
                </Card>

                <Card className="border-t-4 border-brand-blue">
                  <CardHeader className="flex justify-between items-center">
                    <span className="text-sm font-semibold">Attached files</span>
                    <label className="inline-flex items-center gap-1 text-sm text-brand-blue hover:underline cursor-pointer">
                      <Upload size={13} /> Upload files
                      <input type="file" multiple accept=".pdf,.xlsx,.xls,.csv,.doc,.docx" className="hidden" onChange={async (e) => {
                        const files = Array.from(e.target.files || [])
                        if (!files.length || !selSupplier) return
                        if (!selSupplier.id) { alert('Save the supplier first before attaching files.'); e.target.value = ''; return }
                        for (const f of files) {
                          if (f.size > 5 * 1024 * 1024) { alert(f.name + ' is larger than 5MB, skipped.'); continue }
                          try {
                            toast('Uploading ' + f.name + '...')
                            const meta = await saveLocalFile(selSupplier.id, f)
                            setSupplierFiles((prev) => [...prev, meta])
                          } catch (err) { alert('Could not upload ' + f.name + ': ' + (err instanceof Error ? err.message : String(err))) }
                        }
                        toast('Upload complete.')
                        e.target.value = ''
                      }} />
                    </label>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {supplierFiles.length === 0 && (
                      <p className="text-xs text-slate-400">No files attached yet. Upload PDFs, spreadsheets, or docs (max 5MB each).</p>
                    )}
                    <ul className="space-y-1">
                      {supplierFiles.map((fl) => (
                        <li key={fl.id} className="flex items-center justify-between text-sm border rounded px-2 py-1">
                          <button type="button" onClick={async () => {
                            setPreviewFile({ name: fl.name, url: "" })
                            setPreviewLoading(true)
                            try {
                              const buf = await getLocalFileData(selSupplier.id, fl.id)
                              if (!buf) throw new Error("not found")
                              const blob = new Blob([buf], { type: fl.type || "application/octet-stream" })
                              const u = URL.createObjectURL(blob)
                              setPreviewBlobUrl(u)
                            } catch { setPreviewBlobUrl(null) } finally { setPreviewLoading(false) }
                          }} className="text-brand-blue hover:underline truncate">{fl.name}</button>
                          <span className="text-xs text-slate-400 ml-2">{(fl.size / 1024).toFixed(0)} KB</span>
                          <button type="button" className="text-red-600 text-xs ml-2" onClick={async () => {
                            try { await deleteLocalFile(selSupplier.id, fl.id) } catch {}
                            setSupplierFiles((prev) => prev.filter((x) => x.id !== fl.id))
                          }}>Delete</button>
                        </li>
                      ))}
                    </ul>
                  </CardContent>
                </Card>

                <Card className="border-t-4 border-brand-blue">
                  <CardHeader className="flex justify-between items-center">
                    <span className="text-sm font-semibold">Products in {selSupplier.name}</span>
                    <Button variant="outline" size="sm" onClick={() => {
                      const np = { id: 'tmp-' + Date.now(), supplierId: selSupplier.id, name: '', srp: 0 }
                      setSupplierProducts([...supplierProducts, np])
                    }}>+ Add product</Button>
                  </CardHeader>
                  <CardContent>
                    <table className="w-full text-sm min-w-[720px]">
                      <thead className="text-left text-slate-500"><tr className="border-b"><th className="p-3 font-medium">Product name</th><th className="p-3 font-medium text-right">Category</th><th className="p-3 font-medium text-right">Cost</th><th className="p-3 font-medium text-right">SRP</th><th className="p-3 font-medium text-right">SKU</th><th className="p-3 text-right">SKU</th></tr></thead>
                      <tbody>
                        {supplierProducts.map((p) => (
                          <tr key={p.id} className="border-b last:border-0 border-slate-100 dark:border-slate-800">
                            <td className="p-3">
                              <Input className="w-full text-sm" value={p.name} onChange={(e) => updateSupplierProduct(p.id, { name: e.target.value })} />
                            </td>
                            <td className="p-3">
                              <Input className="w-full text-sm" value={p.category || ''} onChange={(e) => updateSupplierProduct(p.id, { category: e.target.value })} />
                            </td>
                            <td className="num text-right p-3">
                              <Input type="number" min={0} className="num mt-0 text-xs text-right w-20" value={p.cost || 0} onChange={(e) => updateSupplierProduct(p.id, { cost: Number(e.target.value) || 0 })} />
                            </td>
                            <td className="num text-right p-3">
                              <Input type="number" min={0} className="num mt-0 text-xs text-right w-20" value={p.srp || 0} onChange={(e) => updateSupplierProduct(p.id, { srp: Number(e.target.value) || 0 })} />
                            </td>
                            <td className="p-3">
                              <Input className="w-full text-sm" value={p.sku || ''} onChange={(e) => updateSupplierProduct(p.id, { sku: e.target.value })} />
                            </td>
                            <td className="p-3 text-right">
                              <button onClick={() => {
                                if (selSupplier?.id && !String(p.id).startsWith('tmp-')) {
                                  deleteSupplierProduct(selSupplier.id, p.id).catch(() => {})
                                }
                                setSupplierProducts((prev) => prev.filter((x) => x.id !== p.id))
                              }} className="text-red-600">Delete</button>
                            </td>
                          </tr>
                        ))}
                        {supplierProducts.length === 0 && (
                          <tr><td className="py-8 text-center text-slate-500" colSpan={6}>No products yet. Add products or import CSV.</td></tr>
                        )}
                      </tbody>
                    </table>
                  </CardContent>
                </Card>
              </div>
            )}
          </section>
        )}          {tab === 'ai' && (
          <section className="max-w-2xl space-y-4">
            <h1 className="text-2xl font-semibold">Assistant <span className="text-sm font-normal text-slate-500">free · offline · uses your catalog</span></h1>
            <Card><CardContent className="space-y-3">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={aiSmart} onChange={(e) => setAiSmart(e.target.checked)} />
                Smart answers (free, computer topics only){aloading ? ' — thinking…' : ''}
              </label>
              {aiSmart && !gemKey.trim() && (
                <p className="text-xs text-slate-500">No key needed — uses the free AI. Optional Gemini key in Settings for better quality.</p>
              )}
              <div className="flex flex-wrap gap-2">
                {['8GB DDR4 under ₱2000', 'Gaming build under 50k', 'What needs reorder?', 'Ryzen B550 combo'].map((s) => (
                  <Button key={s} variant="outline" size="sm" onClick={() => ask(s)}>{s}</Button>
                ))}
              </div>
              <div className="space-y-2 max-h-72 overflow-auto">
                {!amsgs.length && <p className="text-sm text-slate-500">Ask for items, budgets, compatibility, reorders, or repeat customers — e.g. "same as last time for Jenigg".</p>}
                {amsgs.map((m, i) => (
                  <div key={i} className={m.role === 'u' ? 'text-right' : 'text-left'}>
                    <span className={m.role === 'u' ? 'inline-block bg-brand-blue text-white rounded-lg px-3 py-2 text-sm' : 'inline-block bg-slate-100 dark:bg-slate-800 rounded-lg px-3 py-2 text-sm'}>{m.text}</span>
                  </div>
                ))}
              </div>
              {!!awarns.length && (
                <div className="rounded-lg border border-[#3E8FD9]/60 bg-[#3E8FD9]/10 p-3 text-sm space-y-1">
                  {awarns.map((w, i) => <div key={i}>⚠ {w}</div>)}
                </div>
              )}
              {!!apicks.length && (
                <div className="rounded-lg border p-3 text-sm space-y-1">
                  {apicks.map((k, i) => (
                    <div key={i} className="flex justify-between gap-2">
                      <span>{k.product.name}{k.product.variant ? ` (${k.product.variant})` : ''} × {k.qty}{k.reason ? <span className="text-slate-500"> · {k.reason}</span> : null}</span>
                      <span className="num">{money(k.product.price * k.qty)}</span>
                    </div>
                  ))}
                  <Button className="w-full mt-2" onClick={applyPicks}><Plus size={15} /> Add all to quote</Button>
                </div>
              )}
              <div className="flex gap-2">
                <Input placeholder="Ask — items, budget, compatibility…" value={ainput} onChange={(e) => setAinput(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && ask(ainput)} />
                <Button onClick={() => ask(ainput)}>Ask</Button>
              </div>
            </CardContent></Card>
          </section>
        )}

        {tab === 'settings' && (
          <section className="max-w-xl space-y-4">
            <h1 className="text-2xl font-semibold">Settings <span className="inline-block h-1.5 w-16 rounded-full bg-gradient-to-r from-brand-blue to-brand-red align-middle ml-1" /></h1>
            <Card><CardContent className="space-y-3">
              <label className="block text-sm">Store name<Input className="mt-1" value={settings.store} onChange={(e) => setSettings({ ...settings, store: e.target.value })} /></label>
              <label className="block text-sm">Company address<Input className="mt-1" value={settings.address} onChange={(e) => setSettings({ ...settings, address: e.target.value })} /></label>
              <label className="block text-sm">Phone or email<Input className="mt-1" value={settings.contact} onChange={(e) => setSettings({ ...settings, contact: e.target.value })} /></label>
              <label className="block text-sm">Prepared by (from login)</label>
              <div className="mt-1 text-sm text-slate-600 dark:text-slate-400">{preparedBy || 'Christian'}</div>
              <label className="block text-sm">Free Gemini key (optional, stays in this browser only)<Input type="password" className="mt-1" placeholder="Paste from aistudio.google.com" value={gemKey} onChange={(e) => { setGemKey(e.target.value); try { localStorage.setItem('gemini-key', e.target.value) } catch {} }} /></label>
              <p className="text-[11px] text-slate-400">Get a free key at aistudio.google.com → Get API key. Never shared to the cloud. Powers Smart answers in the Assistant tab.</p>
              <div className="grid grid-cols-3 gap-3">
                <label className="block text-sm">Default markup %<Input type="number" className="mt-1 num" value={settings.markup} onChange={(e) => setSettings({ ...settings, markup: Number(e.target.value) })} /></label>
                <label className="block text-sm">Valid days<Input type="number" className="mt-1 num" value={settings.validity} onChange={(e) => setSettings({ ...settings, validity: Number(e.target.value) })} /></label>
                <label className="block text-sm">Prefix<Input className="mt-1" value={settings.prefix} onChange={(e) => setSettings({ ...settings, prefix: e.target.value })} /></label>
              </div>
            </CardContent></Card>
            <div className="flex gap-2">
              <Button variant="outline" onClick={exportData}>Export backup</Button>
              <label className="inline-flex items-center rounded-md border px-4 py-2 text-sm cursor-pointer">Import backup<input type="file" accept=".json" className="hidden" onChange={importData} /></label>
            </div>
          </section>
        )}
        </div>
      </main>
        </div>
      </div>

      <div className="fixed bottom-4 right-4 z-50 space-y-2 max-w-xs">
        {toasts.map((tst) => (
          <div key={tst.id} className="toast-in rounded-lg bg-[#17263F] text-[#F0F5FA] text-sm px-4 py-2.5 shadow-lg">{tst.msg}</div>
        ))}
      </div>
      <Dialog open={!!pf} onOpenChange={(o) => !o && setPf(null)}>
        <DialogContent>
          <DialogTitle>{pf?.id ? 'Edit product' : 'Add product'}</DialogTitle>
          {pf && (
            <div className="space-y-3">
              <Input placeholder="Product name" value={pf.name} onChange={(e) => setPf({ ...pf, name: e.target.value })} />
              {needsVariant(pf.category) && <Input placeholder="Variant (e.g. 8GB, White, 3200MHz)" value={(pf as Product).variant || ''} onChange={(e) => setPf({ ...pf, variant: e.target.value })} />}
              <label className="block text-sm">Photo URL<Input placeholder="https://…" className="mt-1" value={(pf as Product).imageUrl || ''} onChange={(e) => setPf({ ...pf, imageUrl: e.target.value })} /></label>
              <label className="inline-flex items-center rounded-md border px-4 py-2 text-sm cursor-pointer">Upload photo<input type="file" accept="image/*" className="hidden" onChange={async (e) => {
                const f = e.target.files?.[0]; if (!f) return
                if (f.size > 5 * 1024 * 1024) { alert('Photo too large (max 5MB).'); e.target.value = ''; return }
                try {
                  toast('Uploading photo…')
                  const id = pf.id || String(Date.now())
                  const url = await uploadProductImage(f, id)
                  setPf((prev) => prev ? { ...prev, imageUrl: url } : prev)
                  toast('Photo uploaded.')
                } catch (err) { alert('Upload failed: ' + (err instanceof Error ? err.message : String(err))) }
                e.target.value = ''
              }} /></label>
              {(pf as Product).imageUrl ? <img src={(pf as Product).imageUrl} alt="" className="h-20 w-20 rounded object-cover border" /> : null}
              <Select value={pf.category} onChange={(e) => setPf({ ...pf, category: e.target.value })}>
                {CATS.map((c) => <option key={c}>{c}</option>)}
              </Select>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm">Supplier cost<Input type="number" min={0} className="num mt-1" value={pf.cost || 0} onChange={(e) => setPf({ ...pf, cost: Number(e.target.value), price: srp(Number(e.target.value), settings.markup || 20) })} /></label>
                <label className="text-sm">SRP<Input type="number" min={0} className="num mt-1" value={pf.price} onChange={(e) => setPf({ ...pf, price: Number(e.target.value) })} /></label>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <label className="text-sm">Stock<Input type="number" min={0} className="num mt-1" value={pf.stock} onChange={(e) => setPf({ ...pf, stock: Number(e.target.value) })} /></label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" onClick={() => setPf(null)}>Cancel</Button>
                <Button onClick={saveProduct}>Save product</Button>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!confirmBox} onOpenChange={(o) => { if (!o) setConfirmBox(null) }}>
        <DialogContent>
          <DialogTitle>{confirmBox?.title}</DialogTitle>
          <div className="text-sm text-slate-600 dark:text-slate-300">{confirmBox?.message}</div>
          <div className="flex justify-end gap-2 pt-5">
            <Button variant="outline" onClick={() => setConfirmBox(null)}>Cancel</Button>
            <Button variant={confirmBox?.destructive ? 'destructive' : 'default'} onClick={() => {
              const action = confirmBox?.onConfirm
              setConfirmBox(null)
              action?.()
            }}>{confirmBox?.confirmLabel || 'Confirm'}</Button>
          </div>
        </DialogContent>
      </Dialog>

      {view && (
        <div className="fixed inset-0 z-40 bg-black/60 overflow-auto p-4">
          <div className="max-w-3xl mx-auto">
            <div className="flex justify-end gap-2 mb-3">
              <Button onClick={() => window.print()}><Printer size={15} /> Print / PDF</Button>
              <Button variant="secondary" disabled={saving} onClick={downloadQuoteImage}><Download size={15} /> {saving ? 'Rendering…' : 'Save as image'}</Button>
              <Button variant="secondary" onClick={() => setView(null)}>Close</Button>
            </div>
            <div id="print" className="bg-white text-slate-900 rounded-xl shadow-xl p-8">
              <div className="bg-brand-blue text-white rounded-t-lg px-4 py-2 flex justify-between items-center">
                <span className="inline-block"><img src="/logo-banner.png" alt="CHRISRANDOMTECH" className="h-24 w-auto object-contain" /></span>
                <span className="italic">{view.status === 'Invoiced' ? 'Invoice' : 'Quotation'}</span>
              </div>
              <div className="flex justify-between border-b-2 border-brand-blue pb-4 pt-3">
                <div>
                  <div className="text-sm text-slate-600">Company Address: {settings.address || settings.store}</div>
                  <div className="text-sm text-slate-600">Tel No.: {settings.contact}</div>
                  {view.invoiceNo ? <div className="text-sm text-slate-600">Invoice No.: <span className="num">{view.invoiceNo}</span></div> : <div className="text-sm text-slate-600">Qtn No.: <span className="num">{view.no}</span></div>}
                </div>
                <div className="text-right">
                  <div className="text-sm text-slate-600">Date: {view.date}</div>
                  <div className="text-sm text-slate-600">Quotation &amp; Invoice Guide</div>
                </div>
              </div>
              <div className="flex justify-between py-3 text-sm">
                <div>
                  <div>{view.status === 'Invoiced' ? 'Invoice For:' : 'Quotation For:'} <span className="font-semibold">{view.customer?.name}</span></div>
                  <div>Address: {view.customer?.address}</div>
                  <div>Email: {view.customer?.contact}</div>
                  <div>Contact No.: {view.customer?.contact}</div>
                </div>
                <div className="text-right">
                  {view.status !== 'Invoiced' && <div>Quotation validity: {view.valid}</div>}
                  <div>Prepared by: {preparedBy || 'Christian'}</div>
                  {view.paymentMode && <div>Mode of Payment: {view.paymentMode}</div>}
                </div>
              </div>
              {(view.items || []).some((it) => it.imageUrl || photoOf(products.find((p) => p.id === it.pid) || { imageUrl: '', sku: '' })) && (
                <div className="flex gap-4 pb-4">
                  {(view.items || []).map((it) => ({ it, src: it.imageUrl || photoOf(products.find((p) => p.id === it.pid) || { imageUrl: '', sku: '' }) })).filter((x) => x.src).slice(0, 3).map((x) => (
                    <img key={x.it.key} src={x.src} alt={x.it.name} className="h-32 w-48 rounded border object-contain bg-slate-50" />
                  ))}
                </div>
              )}
              <div className="py-2 text-sm"></div>
              <table className="w-full text-sm border-collapse">
                <thead><tr className="bg-brand-bluesoft text-left"><th className="p-2 text-xs text-slate-500 font-medium text-right">QTY</th><th className="p-2 text-xs text-slate-500 font-medium text-left">TYPE</th><th className="p-2 text-xs text-slate-500 font-medium text-left">PRODUCT NAME</th><th className="p-2 text-xs text-slate-500 font-medium text-right">PRICE</th><th className="p-2 text-xs text-slate-500 font-medium text-right">TOTAL</th></tr></thead>
                <tbody>{(view.items || []).map((it) => {
                  const prod = products.find((p) => p.id === it.pid)
                  const src = it.imageUrl || photoOf(prod || { imageUrl: '', sku: '' })
                  return (<tr key={it.key} className="border-b border-slate-100 dark:border-slate-800"><td className="p-2 text-right">{it.qty}</td><td className="p-2">{it.category || prod?.category || ''}</td><td className="p-2">{it.name}</td><td className="num text-right px-3">{money(it.price)}</td><td className="num text-right p-2">{money(it.qty * it.price)}</td></tr>)
                })}</tbody>
              </table>
              <div className="ml-auto w-64 mt-4 text-sm space-y-1">
                <div className="flex justify-between"><span>Subtotal</span><span className="num">{money(totals(view).sub)}</span></div>
                {totals(view).disc > 0 && <div className="flex justify-between"><span>Package Discount</span><span className="num">-{money(totals(view).disc)}</span></div>}
                <div className="flex justify-between text-base font-bold border-t pt-2"><span>TOTAL</span><span className="num">{money(totals(view).total)}</span></div>
              </div>
              {view.notes && <div className="mt-6 text-sm text-slate-600 whitespace-pre-line">{view.notes}</div>}
              <div className="mt-6 text-[11px] text-slate-500">If you have any questions concerning this quotation, please contact us.<br />Tel No./CP No. {settings.contact}</div>
          </div>
        </div>
</div>
)
}
</div>
)
}
