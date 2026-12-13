import { useEffect, useState } from 'react';
import { sb, useTable } from './supabase';
import { criteriaFor, marksOf, ROUND_NAMES } from './scoring';
import Loading from './Loading';

function Slider({ value, best, onChange, disabled, label, text }) {
  // Right = +5% steps (snaps to multiples of 5), left = -1% steps.
  const set = (v) => {
    if (v > value) { const n = Math.min(100, Math.floor(v / 5) * 5); if (n > value) onChange(n); }
    else onChange(Math.max(0, v));
  };
  const key = (e) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') { e.preventDefault(); onChange(Math.min(100, (Math.floor(value / 5) + 1) * 5)); }
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') { e.preventDefault(); onChange(Math.max(0, value - 1)); }
  };
  return (
    <div className="sl">
      <div className="track"><i className="best" style={{ width: best + '%' }} /><i className="cur" style={{ width: value + '%' }} /></div>
      <input type="range" min="0" max="100" step="1" value={value} disabled={disabled} aria-label={label} aria-valuetext={text}
        onChange={(e) => set(+e.target.value)} onKeyDown={key} />
    </div>
  );
}

export default function Judge({ id, onLogout }) {
  const [js, , jready] = useTable('judges', { col: 'id', val: id, poll: 3000 });
  const [rounds] = useTable('rounds', { poll: 3000 });
  const [st] = useTable('settings', { poll: 3000 });
  const [teams] = useTable('teams', { poll: 3000 });
  const [panels, , , pstat] = useTable('panels', { poll: 3000 });
  const [mine, reload, ready] = useTable('scores', { col: 'judge_id', val: id, live: false, ord: 'id' });
  const me = js[0], settings = st[0];
  const round = rounds.find((r) => r.id === me?.round);
  const panel = panels.find((p) => p.id === me?.panel_id);
  const team = teams.find((t) => t.id === panel?.current_team);
  const [pcts, setPcts] = useState({});
  const [msg, setMsg] = useState('');
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!team || !ready) return;
    window.scrollTo(0, 0);
    const p = {};
    mine.filter((s) => s.team_id === team.id).forEach((s) => { p[s.criterion] = +s.pct; });
    setPcts(p); setMsg(''); setDirty(false);
  }, [team?.id, ready]); // eslint-disable-line

  useEffect(() => { if (jready && !me) onLogout(); }, [jready, me]); // eslint-disable-line
  useEffect(() => {
    if (!dirty) return;
    const warn = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  if (!me || !round || !settings) return <Loading />;

  const head = (
    <header className="bar"><img className="logo-sm" src="/logo-white.png" alt="" /><span className="brand">BizCon 2026</span><span className="who">{me.name} · {ROUND_NAMES[me.round]} · {panel?.name ?? 'No panel'}</span><span className={`link ${pstat}`} title="Screen updates automatically">{pstat === 'live' ? 'Live' : 'Syncing'}</span><button className="ghost" onClick={onLogout}>Sign out</button></header>
  );
  if (round.status !== 'open') {
    return <>{head}<main className="closed"><img className="logo" src="/logo-maroon.png" alt="" /><h1>{settings.banner}</h1><p>{settings.instruction}</p></main></>;
  }
  if (team && me.recused.includes(team.id)) return <>{head}<main className="closed"><h1>You are not scoring this team</h1><p>The organisers have recused you for {team.name}. Please wait for the next team.</p></main></>;
  if (!team) return <>{head}<main className="closed"><h1>Waiting for the next team</h1><p>The next team will appear here when the organisers send it.</p></main></>;

  const crit = criteriaFor(me.round, settings.audience_vote);
  const bestOf = (k) => Math.max(0, ...mine.filter((s) => s.criterion === k && s.team_id !== team.id).map((s) => +s.pct));
  async function submit() {
    setMsg('Saving…');
    // Check against the server first: the round may have closed or the panel moved on.
    const [{ data: pn }, { data: rd }] = await Promise.all([
      sb.from('panels').select('current_team').eq('id', panel.id).maybeSingle(),
      sb.from('rounds').select('status').eq('id', me.round).maybeSingle(),
    ]);
    if (rd?.status !== 'open') return setMsg('This round has closed, so these scores were not saved.');
    if (pn?.current_team !== team.id) return setMsg('The organisers have moved to another team, so these scores were not saved.');
    const rows = crit.map(([k, , max]) => ({ judge_id: id, team_id: team.id, criterion: k, pct: pcts[k] ?? 0, marks: marksOf(pcts[k] ?? 0, max), updated_at: new Date().toISOString() }));
    const { error } = await sb.from('scores').upsert(rows, { onConflict: 'judge_id,team_id,criterion' });
    if (error) setMsg('Could not save. Check your connection and press Save scores again.');
    else { setMsg('Scores saved. You can edit them until the round closes.'); setDirty(false); reload(); }
  }
  const submitted = mine.some((s) => s.team_id === team.id);
  return (
    <>{head}
      <main className="judge">
        <section className="team">
          <h1>{team.name}</h1>
          <p className="brandname">{team.brand}</p>
          <p className="pitch">{team.pitch}</p>
        </section>
        <section className="crit">
          {crit.map(([k, label, max]) => {
            const v = pcts[k] ?? 0;
            return (
              <div className="row" key={k}>
                <div className="lab"><span>{label}</span><b>{marksOf(v, max)} / {max} <small>({v}%)</small></b></div>
                <Slider value={v} best={bestOf(k)} label={label} text={`${v} percent, ${marksOf(v, max)} of ${max} marks`} onChange={(n) => { setPcts((p) => ({ ...p, [k]: n })); setDirty(true); setMsg(''); }} />
              </div>
            );
          })}
        </section>
        <footer className="actions">
          <button className="primary" onClick={submit}>{submitted ? 'Update scores' : 'Save scores'}</button>
          <span className={`msg ${dirty ? 'warnmsg' : ''}`} role="status">{dirty ? 'You have unsaved changes. Press Save scores.' : msg}</span>
        </footer>
      </main>
    </>
  );
}
