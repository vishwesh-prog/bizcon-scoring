import { useState } from 'react';
import { sb, configured } from './supabase';
import Judge from './Judge';
import Admin from './Admin';

export default function App() {
  const [sess, setSess] = useState(() => JSON.parse(sessionStorage.getItem('bz') || 'null'));
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const save = (s) => { sessionStorage.setItem('bz', JSON.stringify(s)); setSess(s); };
  const out = () => { sessionStorage.removeItem('bz'); setSess(null); };

  async function go(p) {
    setBusy(true); setErr('');
    const { data, error } = await sb.rpc('login', { p_pin: p });
    if (error) setErr('Could not reach the server. Check your connection and try again.');
    else if (data?.role === 'admin') save({ role: 'admin', pin: p, defaultPin: !!data.default_pin });
    else if (data?.role === 'judge') save({ role: 'judge', id: data.id });
    else setErr('That PIN is not recognised. Check the 4 digits and try again.');
    setBusy(false); setPin('');
  }

  if (!configured) return <main className="closed"><h1>Not configured</h1><p>Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY, then redeploy.</p></main>;
  if (sess?.role === 'admin') return <Admin onLogout={out} pin={sess.pin} defaultPin={sess.defaultPin} onPin={(p) => save({ ...sess, pin: p, defaultPin: p === '0000' })} />;
  if (sess?.role === 'judge') return <Judge id={sess.id} onLogout={out} />;
  return (
    <main className="login">
      <img className="logo" src="/logo-maroon.png" alt="BizCon 2026" />
      <h1>Enter your PIN</h1>
      <input className="pin" type="password" inputMode="numeric" maxLength={4} autoFocus value={pin} disabled={busy}
        onChange={(e) => { const v = e.target.value.replace(/\D/g, ''); setPin(v); if (v.length === 4) go(v); }} aria-label="4-digit PIN" />
      <p className="err" role="alert">{err}</p>
    </main>
  );
}
