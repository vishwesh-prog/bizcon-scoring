import { useMemo, useState } from 'react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { sb, useTable } from './supabase';
import { criteriaFor, compute, marksOf, ROUND_NAMES } from './scoring';

const TABS = ['Results', 'Push', 'Judges', 'Teams', 'Rounds'];
const byName = (a, b) => (a.name || '').localeCompare(b.name || '');

export default function Admin({ onLogout }) {
  const [tab, setTab] = useState('Results');
  const [teams] = useTable('teams');
  const [judges] = useTable('judges');
  const [rounds] = useTable('rounds');
  const [stArr] = useTable('settings');
  const [scores] = useTable('scores', { ord: 'id' });
  const [pens] = useTable('penalties');
  const [aud] = useTable('audience');
  const settings = stArr[0];
  if (!settings) return <p className="load">Loading…</p>;
  const data = {
    teams, judges, scores, aud: settings.audience_vote,
    penalties: Object.fromEntries(pens.map((p) => [p.team_id, p.amount])),
    audience: Object.fromEntries(aud.map((a) => [a.team_id, a.score])),
  };
  const P = { data, rounds: rounds.sort((a, b) => a.id - b.id), settings };
  return (
    <>
      <header className="bar"><span className="brand">BizCon 2026 · Admin</span>
        <nav>{TABS.map((t) => <button key={t} className={t === tab ? 'tab on' : 'tab'} onClick={() => setTab(t)}>{t}</button>)}</nav>
        <button className="ghost" onClick={onLogout}>Sign out</button></header>
      <main className="admin">
        <h2>{tab === 'Rounds' ? 'Rounds and settings' : tab}</h2>
        {tab === 'Results' && <Results {...P} />}
        {tab === 'Push' && <Push {...P} />}
        {tab === 'Judges' && <Judges {...P} />}
        {tab === 'Teams' && <Teams {...P} />}
        {tab === 'Rounds' && <Rounds {...P} />}
      </main>
    </>
  );
}

function RoundPicker({ r, setR }) {
  return <div className="seg">{[1, 2, 3].map((n) => <button key={n} className={n === r ? 'on' : ''} onClick={() => setR(n)}>Round {n}: {ROUND_NAMES[n]}</button>)}</div>;
}

/* ---------- Results ---------- */
function Results({ data, rounds }) {
  const [r, setR] = useState(1);
  const [open, setOpen] = useState(null);
  const N = rounds.find((x) => x.id === r)?.shortlist_n ?? 0;
  const res = useMemo(() => compute(r, data, N), [r, N, data.teams, data.judges, data.scores, data.penalties, data.audience, data.aud]); // eslint-disable-line
  const top = res.rows.filter((x) => x.score != null).slice(0, 3);

  async function advance() {
    const ids = res.rows.filter((x) => x.short).map((x) => x.id);
    if (!ids.length) return;
    if (!window.confirm(`Move ${ids.length} shortlisted teams to Round ${r + 1}?`)) return;
    await sb.from('teams').update({ max_round: r + 1 }).in('id', ids);
  }
  function exportXlsx() {
    const wb = XLSX.utils.book_new();
    const detail = [];
    [1, 2, 3].forEach((rd) => {
      const n = rounds.find((x) => x.id === rd)?.shortlist_n ?? 0;
      const { rows, crit } = compute(rd, data, rd === 3 ? 3 : n);
      const sheet = rows.map((x) => ({
        Rank: x.rank ?? '', Team: x.name, Brand: x.brand, Score: x.score == null ? '' : +x.score.toFixed(2),
        Judges: x.judges, ...(rd === 1 ? { Penalty: x.pen, 'Audience vote': x.au } : {}),
        ...Object.fromEntries(crit.map(([k, l, m]) => [`${l} (${m})`, +x.per[k].toFixed(2)])),
        Shortlisted: x.short ? 'Yes' : '', Tie: x.tied ? 'Tied' : '',
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet), `Round ${rd}`);
      data.judges.filter((j) => j.round === rd).forEach((j) => data.scores.filter((s) => s.judge_id === j.id).forEach((s) => {
        const c = crit.find((q) => q[0] === s.criterion); if (!c) return;
        detail.push({ Round: rd, Judge: j.name, Panel: j.panel, Team: data.teams.find((t) => t.id === s.team_id)?.name, Criterion: c[1], Percent: +s.pct, Marks: +s.marks, Submitted: s.updated_at });
      }));
    });
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detail), 'Judge scores');
    XLSX.writeFile(wb, 'bizcon-2026-scores.xlsx');
  }
  return (
    <>
      <div className="toolbar"><RoundPicker r={r} setR={setR} />
        <button onClick={exportXlsx}>Export Excel</button>
        {r < 3 && <button onClick={advance}>Move shortlist to Round {r + 1}</button>}</div>
      <div className="podium">{top.map((x, i) => <div key={x.id} className={`pod p${i + 1}`}><b>{x.rank}</b><span>{x.name}</span><em>{x.score.toFixed(2)}</em></div>)}
        {!top.length && <p className="muted">No scores yet for this round.</p>}</div>
      <table className="rank"><thead><tr><th>Rank</th><th>Team</th><th>Judges</th><th>Score</th><th>{r === 3 ? 'Winners' : 'Shortlist'}</th></tr></thead>
        <tbody>{res.rows.map((x) => (
          <FragmentRow key={x.id} x={x} r={r} open={open === x.id} toggle={() => setOpen(open === x.id ? null : x.id)} data={data} crit={res.crit} />
        ))}</tbody></table>
    </>
  );
}

function FragmentRow({ x, r, open, toggle, data, crit }) {
  const setPri = (v) => sb.from('teams').update({ tie_pri: v === '' ? null : +v }).eq('id', x.id);
  return (
    <>
      <tr className={`${x.short ? 'short' : ''} ${open ? 'open' : ''}`} onClick={toggle}>
        <td>{x.rank ?? '–'}</td>
        <td><b>{x.name}</b> <small>{x.brand}</small></td>
        <td>{x.judges}</td>
        <td>{x.score == null ? '–' : x.score.toFixed(2)}</td>
        <td>
          {x.short && <span className="chip ok">{r === 3 && x.rank <= 3 ? 'Winner' : 'In'}</span>}
          {x.tied && <span className="chip tie">{x.cutTie ? 'Tie at the cut' : 'Tied'}</span>}
          {(x.tied || x.pri != null) && (
            <input className="pri" type="number" placeholder="order" defaultValue={x.pri ?? ''} title="Tie decision: lower number ranks first"
              onClick={(e) => e.stopPropagation()} onBlur={(e) => setPri(e.target.value)} />)}
        </td>
      </tr>
      {open && <tr className="detailrow"><td colSpan={5}><Detail row={x} r={r} data={data} crit={crit} /></td></tr>}
    </>
  );
}

function Detail({ row, r, data, crit }) {
  const js = data.judges.filter((j) => j.round === r && j.team_ids.includes(row.id));
  const sc = (j, k) => data.scores.find((s) => s.judge_id === j.id && s.team_id === row.id && s.criterion === k);
  const save = (j, k, max, v) => {
    const pct = Math.min(100, Math.max(0, +v || 0));
    return sb.from('scores').upsert({ judge_id: j.id, team_id: row.id, criterion: k, pct, marks: marksOf(pct, max), updated_at: new Date().toISOString() }, { onConflict: 'judge_id,team_id,criterion' });
  };
  return (
    <div className="detail">
      <table><thead><tr><th>Parameter</th><th>Average marks</th>{js.map((j) => <th key={j.id}>{j.name} (%)</th>)}</tr></thead>
        <tbody>{crit.map(([k, l, max]) => (
          <tr key={k}><td>{l}</td><td>{row.per[k].toFixed(2)} / {max}</td>
            {js.map((j) => { const s = sc(j, k); return <td key={j.id + (s?.pct ?? '')}><input type="number" min="0" max="100" defaultValue={s?.pct ?? ''} onBlur={(e) => e.target.value !== '' && save(j, k, max, e.target.value)} /></td>; })}
          </tr>))}</tbody></table>
      {r === 1 && (
        <div className="extras">
          <label>Penalty (marks)<input type="number" min="0" step="0.5" defaultValue={data.penalties[row.id] ?? 0}
            onBlur={(e) => sb.from('penalties').upsert({ team_id: row.id, amount: +e.target.value || 0 })} /></label>
          <button className="ghost" onClick={() => sb.from('penalties').upsert({ team_id: row.id, amount: 5 })}>Apply 5</button>
          {data.aud && <label>Audience vote (out of 10)<input type="number" min="0" max="10" step="0.1" defaultValue={data.audience[row.id] ?? ''}
            onBlur={(e) => e.target.value !== '' && sb.from('audience').upsert({ team_id: row.id, score: Math.min(10, +e.target.value) })} /></label>}
        </div>)}
      <p className="muted">Edits overwrite the score immediately. No edit history is kept.</p>
    </div>
  );
}

/* ---------- Push teams to judges ---------- */
function Push({ data, rounds }) {
  const [r, setR] = useState(1);
  const [teamId, setTeamId] = useState('');
  const [sel, setSel] = useState({});
  const [msg, setMsg] = useState('');
  const js = data.judges.filter((j) => j.round === r).sort(byName);
  const isOpen = rounds.find((x) => x.id === r)?.status === 'open';
  const ok = (j) => !!teamId && j.team_ids.includes(teamId);
  const picked = js.filter((j) => ok(j) && (sel[j.id] ?? true)).map((j) => j.id);
  const tn = (id) => data.teams.find((t) => t.id === id)?.name;
  async function push(ids, t, done) {
    const { error } = await sb.from('judges').update({ current_team: t }).in('id', ids);
    setMsg(error ? `Could not push: ${error.message}` : done);
  }
  return (
    <>
      <RoundPicker r={r} setR={(n) => { setR(n); setTeamId(''); setMsg(''); }} />
      {!isOpen && (
        <div className="notice warn">Round {r} is closed, so judges only see the banner. Open it for pushed teams to appear.
          <button className="primary" onClick={() => sb.from('rounds').update({ status: 'open' }).eq('id', r)}>Open round {r} now</button></div>)}
      <label className="fld">Team<select value={teamId} onChange={(e) => { setTeamId(e.target.value); setSel({}); setMsg(''); }}>
        <option value="">Choose a team</option>{data.teams.filter((t) => t.max_round >= r).sort(byName).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      {teamId && <>
        <p>Untick a judge to skip them. Judges without this team assigned are greyed out.</p>
        <div className="checks">{js.map((j) => (
          <label key={j.id} className={ok(j) ? '' : 'dim'}>
            <input type="checkbox" disabled={!ok(j)} checked={ok(j) && (sel[j.id] ?? true)} onChange={(e) => setSel({ ...sel, [j.id]: e.target.checked })} />
            {j.name} <small>Panel {j.panel}{ok(j) ? '' : ' · not assigned'}</small></label>))}
          {!js.length && <p className="muted">No judges in this round yet. Add them in the Judges tab.</p>}</div>
        <button className="primary" disabled={!picked.length} onClick={() => push(picked, teamId, `Pushed ${tn(teamId)} to ${picked.length} judge${picked.length === 1 ? '' : 's'}.`)}>Push to {picked.length} judge{picked.length === 1 ? '' : 's'}</button></>}
      <p className="msg" role="status">{msg}</p>
      <table className="rank"><thead><tr><th>Judge</th><th>Panel</th><th>On screen now</th><th>Saved</th><th></th></tr></thead>
        <tbody>{js.map((j) => (
          <tr key={j.id}><td>{j.name}</td><td>{j.panel}</td><td>{tn(j.current_team) ?? '–'}</td>
            <td>{j.current_team && data.scores.some((s) => s.judge_id === j.id && s.team_id === j.current_team) ? '✓' : ''}</td>
            <td>{j.current_team && <button className="ghost" onClick={() => push([j.id], null, `Cleared ${j.name}.`)}>Clear</button>}</td></tr>))}</tbody></table>
      {js.length > 0 && <button className="ghost" onClick={() => push(js.map((j) => j.id), null, 'Cleared all judges in this round.')}>Clear all judges in this round</button>}
    </>
  );
}

/* ---------- Judges ---------- */
const blankJ = { name: '', pin: '', round: 1, panel: 'A', team_ids: [] };
function Judges({ data, settings }) {
  const [f, setF] = useState(blankJ);
  const [err, setErr] = useState('');
  const [q, setQ] = useState('');
  const avail = data.teams.filter((t) => t.max_round >= f.round && t.name.toLowerCase().includes(q.toLowerCase())).sort(byName);
  const toggle = (id) => setF({ ...f, team_ids: f.team_ids.includes(id) ? f.team_ids.filter((x) => x !== id) : [...f.team_ids, id] });
  async function save() {
    if (!f.name.trim()) return setErr('Enter the judge’s name.');
    if (!/^\d{4}$/.test(f.pin)) return setErr('The PIN must be exactly 4 digits.');
    if (f.pin === settings.admin_pin || data.judges.some((j) => j.pin === f.pin && j.id !== f.id)) return setErr('That PIN is already in use. Choose another.');
    const row = { name: f.name.trim(), pin: f.pin, round: +f.round, panel: f.panel.trim() || 'A', team_ids: f.team_ids };
    const { error } = f.id ? await sb.from('judges').update(row).eq('id', f.id) : await sb.from('judges').insert(row);
    if (error) return setErr(error.message);
    setErr(''); setF(blankJ);
  }
  return (
    <>
      <div className="form">
        <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label>PIN<input value={f.pin} maxLength={4} inputMode="numeric" onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} /></label>
        <label>Round<select value={f.round} onChange={(e) => setF({ ...f, round: +e.target.value, team_ids: [] })}>{[1, 2, 3].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        <label>Panel<input value={f.panel} onChange={(e) => setF({ ...f, panel: e.target.value })} /></label>
      </div>
      <div className="assign">
        <div className="toolbar"><input placeholder="Search teams" value={q} onChange={(e) => setQ(e.target.value)} />
          <button className="ghost" onClick={() => setF({ ...f, team_ids: [...new Set([...f.team_ids, ...avail.map((t) => t.id)])] })}>Select shown</button>
          <button className="ghost" onClick={() => setF({ ...f, team_ids: [] })}>Clear</button><span>{f.team_ids.length} assigned</span></div>
        <div className="checks">{avail.map((t) => <label key={t.id}><input type="checkbox" checked={f.team_ids.includes(t.id)} onChange={() => toggle(t.id)} />{t.name}</label>)}</div>
      </div>
      <div className="toolbar"><button className="primary" onClick={save}>{f.id ? 'Save changes' : 'Add judge'}</button>
        {f.id && <button className="ghost" onClick={() => setF(blankJ)}>Cancel edit</button>}<span className="err">{err}</span></div>
      <table className="rank"><thead><tr><th>Name</th><th>PIN</th><th>Round</th><th>Panel</th><th>Teams</th><th></th></tr></thead>
        <tbody>{[...data.judges].sort((a, b) => a.round - b.round || a.panel.localeCompare(b.panel) || byName(a, b)).map((j) => (
          <tr key={j.id}><td>{j.name}</td><td className="mono">{j.pin}</td><td>{j.round}</td><td>{j.panel}</td><td>{j.team_ids.length}</td>
            <td><button className="ghost" onClick={() => setF({ ...j })}>Edit</button>
              <button className="ghost" onClick={() => window.confirm(`Delete ${j.name} and their scores?`) && sb.from('judges').delete().eq('id', j.id)}>Delete</button></td></tr>))}</tbody></table>
    </>
  );
}

/* ---------- Teams ---------- */
const pick = (o, re) => { const k = Object.keys(o).find((x) => re.test(x.trim())); return k ? String(o[k] ?? '').trim() : ''; };
function Teams({ data }) {
  const [n, setN] = useState({ name: '', brand: '', pitch: '' });
  const [msg, setMsg] = useState('');
  function upload(e) {
    const file = e.target.files[0]; if (!file) return;
    Papa.parse(file, { header: true, skipEmptyLines: true, complete: async ({ data: rows }) => {
      const out = rows.map((o) => ({ name: pick(o, /team/i) || pick(o, /^name$/i), brand: pick(o, /brand/i), pitch: pick(o, /pitch/i), extra: o })).filter((x) => x.name);
      if (!out.length) return setMsg('No teams found. The file needs a header row with a team name column.');
      const { error } = await sb.from('teams').insert(out);
      setMsg(error ? error.message : `Added ${out.length} teams.`);
    } });
    e.target.value = '';
  }
  const upd = (id, k, v) => sb.from('teams').update({ [k]: v }).eq('id', id);
  return (
    <>
      <div className="toolbar"><label className="file">Upload CSV<input type="file" accept=".csv" onChange={upload} /></label><span className="muted">Columns: team name, brand name, one-line pitch. Other columns are kept.</span><span>{msg}</span></div>
      <div className="form">
        {['name', 'brand', 'pitch'].map((k) => <label key={k}>{k === 'name' ? 'Team name' : k === 'brand' ? 'Brand name' : 'One-line pitch'}<input value={n[k]} onChange={(e) => setN({ ...n, [k]: e.target.value })} /></label>)}
        <button className="primary" disabled={!n.name.trim()} onClick={async () => { await sb.from('teams').insert({ ...n, name: n.name.trim() }); setN({ name: '', brand: '', pitch: '' }); }}>Add team</button>
      </div>
      <table className="rank"><thead><tr><th>Team</th><th>Brand</th><th>Pitch</th><th>Round</th><th></th></tr></thead>
        <tbody>{[...data.teams].sort(byName).map((t) => (
          <tr key={t.id}>{['name', 'brand', 'pitch'].map((k) => <td key={k}><input className="cell" defaultValue={t[k] ?? ''} onBlur={(e) => e.target.value !== (t[k] ?? '') && upd(t.id, k, e.target.value)} /></td>)}
            <td>{t.max_round}</td><td><button className="ghost" onClick={() => window.confirm(`Delete ${t.name}?`) && sb.from('teams').delete().eq('id', t.id)}>Delete</button></td></tr>))}</tbody></table>
    </>
  );
}

/* ---------- Rounds and settings ---------- */
function Rounds({ rounds, settings }) {
  const setS = (patch) => sb.from('settings').update(patch).eq('id', 1);
  return (
    <>
      <div className="cards">{rounds.map((r) => (
        <div key={r.id} className={`card ${r.status}`}>
          <h3>Round {r.id}: {r.name}</h3>
          <p className="state">{r.status === 'open' ? 'Open: judges can score and edit' : 'Closed: judges see the banner'}</p>
          <button className="primary" onClick={() => sb.from('rounds').update({ status: r.status === 'open' ? 'closed' : 'open' }).eq('id', r.id)}>{r.status === 'open' ? 'Close round' : 'Open round'}</button>
          <label>{r.id === 3 ? 'Winners' : 'Shortlist size N'}<input type="number" min="1" defaultValue={r.shortlist_n} onBlur={(e) => sb.from('rounds').update({ shortlist_n: Math.max(1, +e.target.value || 1) }).eq('id', r.id)} /></label>
        </div>))}</div>
      <div className="form col">
        <label className="switch"><input type="checkbox" checked={settings.audience_vote} onChange={(e) => setS({ audience_vote: e.target.checked })} />Round 1 audience vote on (judge criteria change to the 90-mark list)</label>
        <label>Event banner (closed-round screen)<input defaultValue={settings.banner} onBlur={(e) => setS({ banner: e.target.value })} /></label>
        <label>One-line instruction for judges<input defaultValue={settings.instruction} onBlur={(e) => setS({ instruction: e.target.value })} /></label>
        <label>Admin PIN<input className="mono" defaultValue={settings.admin_pin} maxLength={4} inputMode="numeric" onBlur={(e) => /^\d{4}$/.test(e.target.value) ? setS({ admin_pin: e.target.value }) : (e.target.value = settings.admin_pin)} /></label>
      </div>
    </>
  );
}
