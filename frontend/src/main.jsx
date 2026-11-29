import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { api, apiBase } from './api';
import { PhoneForm } from './PhoneForm';
import './style.css';

function Dashboard({ user, onAccountChange, onLogout }) {
  const [address, setAddress] = useState(user.address);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  async function run(action) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await action();
    } catch (failure) {
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <h1>{user.accountType === 'kgpians' ? 'KGPian dashboard' : 'Marketplace dashboard'}</h1>
    <h2>Personal info</h2>
    <dl>
      <dt>Name</dt><dd>{user.fullName || '—'}</dd>
      <dt>Email</dt><dd>{user.email ?? '—'}</dd>
      <dt>Verified phone</dt><dd>{user.phone ?? '—'}</dd>
      <dt>Stores</dt><dd>{user.entitlements.storeCount} / {user.entitlements.storeLimit}</dd>
    </dl>
    {!user.email && <p><a href={apiBase + '/me/google/start'}>Link Google account</a></p>}
    <PhoneForm path="/me/phone/challenges" label={user.phone ? 'Change phone' : 'Add phone'}
      key={user.phone ?? 'new-phone'} onVerified={onAccountChange} />
    <form onSubmit={(event) => {
      event.preventDefault();
      run(async () => {
        onAccountChange(await api('/me/profile', 'PATCH', { address }));
        setNotice('Address saved.');
      });
    }}>
      <label>Address<textarea maxLength={300} value={address} onChange={(event) => setAddress(event.target.value)} /></label>
      <button disabled={busy}>Save address</button>
    </form>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
    <button disabled={busy} onClick={() => run(async () => {
      await api('/auth/logout', 'POST');
      onLogout();
    })}>Sign out</button>
  </>;
}

function App() {
  const [user, setUser] = useState(undefined);
  const [error, setError] = useState(() => {
    if (location.pathname !== '/auth/callback') return '';
    const code = new URLSearchParams(location.search).get('error');
    if (code === 'IDENTITY_IN_USE') return 'That Google account is already linked or cannot be linked.';
    return code ? 'Google sign-in did not complete. Try again.' : '';
  });

  function updateAccount(account) {
    setUser(account);
    const path = account ? '/' + account.accountType : '/';
    if (location.pathname !== path || location.search) history.replaceState(null, '', path);
  }

  useEffect(() => {
    let current = true;
    api('/me').then((account) => {
      if (current) updateAccount(account);
    }).catch((failure) => {
      if (!current) return;
      if (failure.code !== 'AUTH_REQUIRED') setError('The API is unavailable. Check the local setup and reload.');
      updateAccount(null);
    });
    return () => { current = false; };
  }, []);

  return <main>
    <header>ReMarket</header>
    {error && <p role="alert">{error}</p>}
    {user === undefined ? <p role="status">Loading account…</p> : user ? (
      <Dashboard user={user} onAccountChange={updateAccount} onLogout={() => updateAccount(null)} />
    ) : <>
      <h1>Sign in to ReMarket</h1>
      <p><a href={apiBase + '/auth/google/start'}>Continue with Google</a></p>
      <PhoneForm path="/auth/phone/challenges" label="Phone number" onVerified={updateAccount} />
    </>}
  </main>;
}

createRoot(document.getElementById('root')).render(<App />);
