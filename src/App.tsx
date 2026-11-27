import { createContext, useContext, useEffect, useState } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes, useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import type { Me } from './types/api'
import { getMe } from './api/me'
import { getCategories } from './api/marketplace'
import { ApiRequestError } from './api/client'
import LoginPage from './pages/LoginPage'
import MarketplacePage from './pages/MarketplacePage'
import ListingDetailPage from './pages/ListingDetailPage'
import StorePage from './pages/StorePage'
import ProfilePage from './pages/ProfilePage'
import SellerDashboardPage from './pages/SellerDashboardPage'
import './amazon.css'

type Auth = { me: Me | null; loading: boolean; categories: string[]; refreshMe: () => Promise<Me>; clearAuth: () => void }
export const AuthContext = createContext<Auth>(null!)
export const useAuth = () => useContext(AuthContext)
export function returnPath(me: Me) { const saved = sessionStorage.getItem('remarket-return'); sessionStorage.removeItem('remarket-return'); return saved && saved.startsWith('/') && !saved.startsWith('//') ? saved : `/${me.accountType}` }
function Shell() {
  const [me, setMe] = useState<Me | null>(null)
  const [loading, setLoading] = useState(true)
  const [categories, setCategories] = useState<string[]>([])
  const location = useLocation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [query, setQuery] = useState(params.get('q') ?? '')
  const [category, setCategory] = useState(params.get('category') ?? '')
  async function refreshMe() { try { const user = (await getMe()).data; setMe(user); return user } catch (e) { if (e instanceof ApiRequestError && e.status === 401) { setMe(null); setCategories([]) } throw e } }
  function clearAuth() { setMe(null); setCategories([]) }
  useEffect(() => { refreshMe().catch(() => {}).finally(() => setLoading(false)); const clear = () => clearAuth(); window.addEventListener('remarket:auth-required', clear); return () => window.removeEventListener('remarket:auth-required', clear) }, [])
  useEffect(() => { if (me && !categories.length) getCategories().then(r => setCategories(r.data)).catch(() => {}) }, [me, categories.length])
  useEffect(() => { setQuery(params.get('q') ?? ''); setCategory(params.get('category') ?? '') }, [location.search])
  const publicPage = location.pathname === '/login' || location.pathname === '/auth/callback'
  useEffect(() => { if (!loading && !me && !publicPage) { sessionStorage.setItem('remarket-return', location.pathname + location.search + location.hash); navigate('/login', { replace: true }) } }, [loading, me, publicPage, location.pathname, location.search, location.hash, navigate])
  function search(e: React.FormEvent) { e.preventDefault(); const q = new URLSearchParams(); if (query.trim()) q.set('q', query.trim()); if (category) q.set('category', category); navigate(`/${me?.accountType ?? 'kgpians'}?${q}`) }
  return <AuthContext.Provider value={{ me, loading, categories, refreshMe, clearAuth }}>
    {me && !publicPage && <><header className="topbar"><Link className="brand" to={`/${me.accountType}`}>re<span>market</span><small>campus marketplace</small></Link><Link className="header-location" to="/me"><small>Pickup at</small><strong>⌖ {me.address || 'Set your address'}</strong></Link><form className="header-search" onSubmit={search}><select aria-label="Search category" value={category} onChange={e => setCategory(e.target.value)}><option value="">All</option>{categories.map(c => <option key={c}>{c}</option>)}</select><input aria-label="Search marketplace" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search ReMarket"/><button aria-label="Search" className="search-button">⌕</button></form><Link className="header-account" to="/me"><small>Hello, {me.fullName || 'there'}</small><strong>Account &amp; Profile</strong></Link><Link className="header-stores" to="/me/stores"><small>Your Stores</small><strong>{me.entitlements.storeCount} / {me.entitlements.storeLimit}</strong></Link></header><nav className="subnav"><Link to={`/${me.accountType}`}>☰ &nbsp; All</Link>{categories.map(c => <Link key={c} to={`/${me.accountType}?category=${encodeURIComponent(c)}`}>{c}</Link>)}</nav></>}
    {loading && !publicPage ? <p className="loading">Loading your marketplace…</p> : <Routes><Route path="/login" element={<LoginPage/>}/><Route path="/auth/callback" element={<LoginPage/>}/><Route path="/kgpians" element={me ? <MarketplacePage/> : null}/><Route path="/nonkgpians" element={me ? <MarketplacePage/> : null}/><Route path="/listings/:listingId" element={me ? <ListingDetailPage/> : null}/><Route path="/stores/:handle" element={me ? <StorePage/> : null}/><Route path="/me" element={me ? <ProfilePage/> : null}/><Route path="/me/stores" element={me ? <SellerDashboardPage/> : null}/><Route path="*" element={me ? <Navigate to={`/${me.accountType}`} replace/> : null}/></Routes>}
  </AuthContext.Provider>
}
export default function App() { return <BrowserRouter><Shell/></BrowserRouter> }
