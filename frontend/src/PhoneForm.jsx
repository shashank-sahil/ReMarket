import React, { useEffect, useState } from 'react';
import { api } from './api';

export function PhoneForm({ path, onVerified, label }) {
  const [phone, setPhone] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState(null);
  const [now, setNow] = useState(Date.now);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [retryAt, setRetryAt] = useState(0);
  const nextSend = Math.max(retryAt, challenge ? Date.parse(challenge.resendAvailableAt) : 0);
  const wait = Math.max(0, Math.ceil((nextSend - now) / 1000));

  useEffect(() => {
    if (!nextSend) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [nextSend]);

  async function run(action) {
    setBusy(true);
    setError('');
    try {
      await action();
    } catch (failure) {
      if (failure.retryAfter) {
        setNow(Date.now());
        setRetryAt(Date.now() + failure.retryAfter * 1000);
      }
      setError(failure.message);
    } finally {
      setBusy(false);
    }
  }

  function send() {
    return run(async () => {
      setChallenge(await api(path, 'POST', { phone }));
      setNow(Date.now());
      setCode('');
    });
  }

  return <form onSubmit={(event) => {
    event.preventDefault();
    if (challenge) {
      run(async () => onVerified(await api(path + '/' + challenge.id + '/verify', 'POST', { code })));
    } else {
      send();
    }
  }}>
    <label>{label}
      <input type="tel" autoComplete="tel" placeholder="+919876543210" value={phone}
        onChange={(event) => {
          setPhone(event.target.value);
          setChallenge(null);
          setCode('');
        }} disabled={busy} required />
    </label>
    {challenge && <label>Verification code
      <input inputMode="numeric" autoComplete="one-time-code" value={code}
        onChange={(event) => setCode(event.target.value)} maxLength={6} required />
    </label>}
    <button disabled={busy || (!challenge && wait > 0)}>
      {challenge ? 'Verify code' : wait ? 'Send in ' + wait + 's' : 'Send code'}
    </button>
    {challenge && <button type="button" disabled={busy || wait > 0} onClick={send}>
      {wait ? 'Resend in ' + wait + 's' : 'Resend code'}
    </button>}
    {error && <p role="alert">{error}</p>}
  </form>;
}
