import { useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getListing, getStore } from '../api/marketplace'
import type { Listing, Store } from '../types/api'
import { formatPaiseToInr } from '../utils/currency'
export default function ListingDetailPage() {
  const { listingId = '' } = useParams(); const [listing, setListing] = useState<Listing | null>(null); const [store, setStore] = useState<Store | null>(null); const [error, setError] = useState('')
  useEffect(() => { let active = true; setListing(null); setStore(null); setError(''); getListing(listingId).then(async r => { const s = await getStore(r.data.storeId); if (active) { setListing(r.data); setStore(s.data) } }).catch(e => { if (active) setError(e instanceof Error ? e.message : 'Unable to load listing.') }); return () => { active = false } }, [listingId])
  if (error) return <main className="content"><p className="error">{error}</p></main>; if (!listing || !store) return <p className="loading">Loading listing…</p>
  return <main className="content"><div className="breadcrumb"><Link to="/">Marketplace</Link> / {listing.store.category} / {listing.name}</div><div className="detail-grid"><div className="detail-image">{listing.imageUrl ? <img src={listing.imageUrl} alt={listing.name}/> : <span>◈</span>}</div><section className="detail-copy"><span className="eyebrow">{listing.store.category}</span><h1>{listing.name}</h1><Link to={`/stores/${encodeURIComponent(store.handle)}`}>Visit the {store.name} Store</Link><hr/><p className="detail-price">{formatPaiseToInr(listing.pricePaise)}</p><span className="badge">{listing.condition}</span><h3>About this item</h3><p>{listing.description || 'No description provided.'}</p></section><aside className="panel pickup"><h2>Campus Pickup Details</h2><p className="detail-price">{formatPaiseToInr(listing.pricePaise)}</p><p className="stock">In Stock</p><p><strong>Pickup at</strong><br/>{store.hall}</p><p>{store.pickupNote || 'Pickup details available from the seller.'}</p><Link className="button button-yellow wide" to={`/stores/${encodeURIComponent(store.handle)}`}>View seller’s store</Link></aside></div></main>
}
