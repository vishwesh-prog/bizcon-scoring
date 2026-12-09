import { useState } from 'react';
import { sb } from './supabase';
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
    const { data: s } = await sb.from('settings').select('admin_pin').eq('id', 1).single();
    if (s && s.admin_pin === p) save({ role: 'admin' });
    else {
      const { data: j } = await sb.from('judges').select('id').eq('pin', p).maybeSingle();
      if (j) save({ role: 'judge', id: j.id });
      else setErr('That PIN is not recognised. Check the 4 digits and try again.');
    }
    setBusy(false); setPin('');
  }

  if (sess?.role === 'admin') return <Admin onLogout={out} />;
  if (sess?.role === 'judge') return <Judge id={sess.id} onLogout={out} />;
  return (
    <main className="login">
      <div className="crest"><span>BizCon</span><b>2026</b></div>
      <h1>Enter your PIN</h1>
      <input className="pin" type="password" inputMode="numeric" maxLength={4} autoFocus value={pin} disabled={busy}
        onChange={(e) => { const v = e.target.value.replace(/\D/g, ''); setPin(v); if (v.length === 4) go(v); }} aria-label="4-digit PIN" />
      <p className="err" role="alert">{err}</p>
    </main>
  );
}
