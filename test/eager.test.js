import { describe, it, expect, vi, beforeEach } from 'vitest';

let calls;
beforeEach(() => {
  calls = [];
  vi.resetModules();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://example.supabase.co');
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'key');
  vi.stubGlobal('fetch', vi.fn(async (url, init) => { calls.push({ url: String(url), method: init?.method || 'GET' }); return new Response('[]', { status: 200, headers: { 'content-type': 'application/json' } }); }));
});
const flush = () => new Promise((r) => setTimeout(r, 20));

describe('writes are sent even when nobody awaits them (button handlers)', () => {
  it('update().eq() fires once, with the filter', async () => {
    const { sb } = await import('../src/supabase');
    sb.from('panels').update({ current_team: 't1' }).eq('id', 'p1');   // like onClick={() => show(id)}
    await flush();
    expect(calls.filter((c) => c.method === 'PATCH').length).toBe(1);
    expect(calls[0].url).toContain('id=eq.p1');
  });
  it('awaiting still sends only one request', async () => {
    const { sb } = await import('../src/supabase');
    await sb.from('panels').update({ current_team: 't1' }).eq('id', 'p1');
    await flush();
    expect(calls.filter((c) => c.method === 'PATCH').length).toBe(1);
  });
  it('insert, upsert and delete also fire', async () => {
    const { sb } = await import('../src/supabase');
    sb.from('teams').insert({ name: 'x' });
    sb.from('penalties').upsert({ team_id: 't', amount: 1 });
    sb.from('teams').delete().eq('id', 't');
    await flush();
    expect(calls.map((c) => c.method).sort()).toEqual(['DELETE', 'POST', 'POST']);
  });
});
