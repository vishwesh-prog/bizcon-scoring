import { createClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'react';

export const configured = Boolean(import.meta.env.VITE_SUPABASE_URL && import.meta.env.VITE_SUPABASE_ANON_KEY);
export const sb = createClient(import.meta.env.VITE_SUPABASE_URL || 'http://localhost', import.meta.env.VITE_SUPABASE_ANON_KEY || 'missing');

// supabase-js only sends a request when its result is awaited. Button handlers often fire a write and move on,
// which silently did nothing. Make every write (insert/update/upsert/delete) send itself once the call chain
// is built, and share that single request with anyone who also awaits it.
function eager(builder) {
  const realThen = builder.then.bind(builder);
  let sent;
  builder.then = (ok, fail) => { sent ??= new Promise((res, rej) => realThen(res, rej)); return sent.then(ok, fail); };
  queueMicrotask(() => builder.then(() => {}, () => {}));
  return builder;
}
const baseFrom = sb.from.bind(sb);
sb.from = (table) => {
  const q = baseFrom(table);
  for (const m of ['insert', 'update', 'upsert', 'delete']) {
    const f = q[m].bind(q);
    q[m] = (...args) => eager(f(...args));
  }
  return q;
};

// Loads a table and keeps it fresh: realtime changes, optional polling (ms), and a refresh when the tab wakes up.
// opts: {col,val} filter, ord, live=false to skip realtime, poll=ms. Returns [rows, reload, ready, status].
export function useTable(table, { col, val, ord, live = true, poll = 0 } = {}) {
  const [rows, setRows] = useState([]);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState('connecting');
  const load = useCallback(async () => {
    let all = [], from = 0;
    for (;;) {
      let q = sb.from(table).select('*').range(from, from + 999);
      if (col) q = q.eq(col, val);
      if (ord) q = q.order(ord);
      const { data, error } = await q;
      if (error || !data) return;            // keep the last good rows on a failed refresh
      all = all.concat(data);
      if (data.length < 1000) break;
      from += 1000;
    }
    setRows((prev) => (JSON.stringify(prev) === JSON.stringify(all) ? prev : all));
    setReady(true);
  }, [table, col, val, ord]);
  useEffect(() => {
    load();
    if (!live) return;
    let t;
    const ch = sb.channel(`rt-${table}-${Math.random()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table }, () => { clearTimeout(t); t = setTimeout(load, 150); })
      .subscribe((s) => setStatus(s === 'SUBSCRIBED' ? 'live' : ['CLOSED', 'CHANNEL_ERROR', 'TIMED_OUT'].includes(s) ? 'offline' : 'connecting'));
    const iv = poll ? setInterval(load, poll) : null;
    const wake = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', wake);
    window.addEventListener('online', load);
    window.addEventListener('focus', load);
    return () => {
      clearTimeout(t); if (iv) clearInterval(iv);
      document.removeEventListener('visibilitychange', wake);
      window.removeEventListener('online', load);
      window.removeEventListener('focus', load);
      sb.removeChannel(ch);
    };
  }, [load, table, live, poll]);
  return [rows, load, ready, status];
}
