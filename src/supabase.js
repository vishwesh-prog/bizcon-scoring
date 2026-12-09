import { createClient } from '@supabase/supabase-js';
import { useCallback, useEffect, useState } from 'react';

export const sb = createClient(import.meta.env.VITE_SUPABASE_URL, import.meta.env.VITE_SUPABASE_ANON_KEY);

// Loads a table and refetches when it changes (live). opts: {col,val} filter, ord, live=false to skip realtime.
export function useTable(table, { col, val, ord, live = true } = {}) {
  const [rows, setRows] = useState([]);
  const [ready, setReady] = useState(false);
  const load = useCallback(async () => {
    let all = [], from = 0;
    for (;;) {
      let q = sb.from(table).select('*').range(from, from + 999);
      if (col) q = q.eq(col, val);
      if (ord) q = q.order(ord);
      const { data, error } = await q;
      if (error || !data) break;
      all = all.concat(data);
      if (data.length < 1000) break;
      from += 1000;
    }
    setRows(all);
    setReady(true);
  }, [table, col, val, ord]);
  useEffect(() => {
    load();
    if (!live) return;
    let t;
    const ch = sb.channel(`rt-${table}-${Math.random()}`)
      .on('postgres_changes', { event: '*', schema: 'public', table }, () => { clearTimeout(t); t = setTimeout(load, 250); })
      .subscribe();
    return () => { clearTimeout(t); sb.removeChannel(ch); };
  }, [load, table, live]);
  return [rows, load, ready];
}
