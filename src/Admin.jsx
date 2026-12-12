import { useEffect, useMemo, useState } from 'react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { sb, useTable } from './supabase';
import { criteriaFor, compute, marksOf, ROUND_NAMES } from './scoring';

const TABS = ['Teams', 'Panels', 'Settings', 'Live', 'Results'];
const byName = (a, b) => (a.name || '').localeCompare(b.name || '');

export default function Admin({ onLogout }) {
  const [tab, setTab] = useState('Live');
  const [teams] = useTable('teams');
  const [judges] = useTable('judges');
  const [panels] = useTable('panels');
  const [rounds] = useTable('rounds');
  const [stArr] = useTable('settings');
  const [scores] = useTable('scores', { ord: 'id' });
  const [pens] = useTable('penalties');
  const [aud] = useTable('audience');
  const settings = stArr[0];
  if (!settings) return <p className="load">Loading…</p>;
  const data = {
    teams, judges, panels, scores, aud: settings.audience_vote,
    penalties: Object.fromEntries(pens.map((p) => [p.team_id, p.amount])),
    audience: Object.fromEntries(aud.map((a) => [a.team_id, a.score])),
  };
  const P = { data, rounds: [...rounds].sort((a, b) => a.id - b.id), settings, go: setTab };
  return (
    <>
      <header className="bar"><span className="brand">BizCon 2026 · Admin</span>
        <nav>{TABS.map((t, i) => <button key={t} className={t === tab ? 'tab on' : 'tab'} onClick={() => setTab(t)}>{i + 1}. {t}</button>)}</nav>
        <button className="ghost" onClick={onLogout}>Sign out</button></header>
      <main className="admin">
        <h2>{tab}</h2>
        {tab === 'Teams' && <Teams {...P} />}
        {tab === 'Panels' && <Panels {...P} />}
        {tab === 'Settings' && <Rounds {...P} />}
        {tab === 'Live' && <Live {...P} />}
        {tab === 'Results' && <Results {...P} />}
      </main>
    </>
  );
}

function RoundPicker({ r, setR }) {
  return <div className="seg">{[1, 2, 3].map((n) => <button key={n} className={n === r ? 'on' : ''} onClick={() => setR(n)}>Round {n}: {ROUND_NAMES[n]}</button>)}</div>;
}

const panelOf = (data, r, teamId) => data.panels.find((p) => p.round === r && p.team_ids.includes(teamId));
const judgesOf = (data, r, teamId) => { const p = panelOf(data, r, teamId); return p ? data.judges.filter((j) => j.panel_id === p.id && !j.recused.includes(teamId)) : []; };

/* ---------- Live: show teams to panels ---------- */
function Live({ data, rounds, go }) {
  const [r, setR] = useState(1);
  const open = rounds.find((x) => x.id === r)?.status === 'open';
  const ps = data.panels.filter((p) => p.round === r).sort(byName);
  const toggle = () => {
    if (open && !window.confirm(`Close Round ${r}? Judges will no longer be able to edit scores.`)) return;
    sb.from('rounds').update({ status: open ? 'closed' : 'open' }).eq('id', r);
  };
  return (
    <>
      <RoundPicker r={r} setR={setR} />
      <div className={`notice ${open ? '' : 'warn'}`}>
        <span>Round {r} is <b>{open ? 'open' : 'closed'}</b>. {open ? 'Judges see the team you show on their panel.' : 'Judges see the banner until you open it.'}</span>
        <button className={open ? '' : 'primary'} onClick={toggle}>{open ? 'Close round' : 'Open round'}</button></div>
      {!ps.length && <p>No panels in this round yet. <button onClick={() => go('Panels')}>Set up panels</button></p>}
      <div className="panels">{ps.map((p) => <PanelCard key={p.id} p={p} data={data} />)}</div>
    </>
  );
}

function PanelCard({ p, data }) {
  const [drag, setDrag] = useState(null);
  const [local, setLocal] = useState(null);          // optimistic queue order until the server confirms
  useEffect(() => setLocal(null), [p.team_ids.join()]);
  const ids = local ?? p.team_ids;
  const judges = data.judges.filter((j) => j.panel_id === p.id).sort(byName);
  const teams = ids.map((id) => data.teams.find((t) => t.id === id)).filter(Boolean);   // the queue, in order
  const need = (tid) => judges.filter((j) => !j.recused.includes(tid));
  const scored = (j, tid) => data.scores.some((s) => s.judge_id === j.id && s.team_id === tid);
  const done = (tid) => need(tid).length > 0 && need(tid).every((j) => scored(j, tid));
  const live = teams.find((t) => t.id === p.current_team);
  const i = live ? teams.indexOf(live) : -1;
  const next = [...teams.slice(i + 1), ...teams.slice(0, i + 1)].find((t) => t.id !== p.current_team && !done(t.id));
  const show = (id) => sb.from('panels').update({ current_team: id }).eq('id', p.id);
  const save = (order) => { setLocal(order); sb.from('panels').update({ team_ids: order }).eq('id', p.id); };
  const move = (id, beforeId) => {
    const rest = ids.filter((x) => x !== id);
    rest.splice(beforeId ? rest.indexOf(beforeId) : rest.length, 0, id);
    save(rest);
  };
  const nudge = (id, d) => {
    const o = [...ids], a = o.indexOf(id), b = a + d;
    if (b < 0 || b >= o.length) return;
    [o[a], o[b]] = [o[b], o[a]];
    save(o);
  };
  const recuse = (j) => {
    if (!live) return;
    const rec = j.recused.includes(live.id) ? j.recused.filter((x) => x !== live.id) : [...j.recused, live.id];
    sb.from('judges').update({ recused: rec }).eq('id', j.id);
  };
  return (
    <section className="panel">
      <header><h3>{p.name}</h3><span className="chip tie">{teams.filter((t) => done(t.id)).length} of {teams.length} teams scored</span></header>
      <div className={`onscreen ${live ? 'live' : ''}`}>
        {live ? <><small>On the judges’ screens</small><b>{live.name}</b><span>{live.brand}</span></> : <b>Nothing on screen</b>}
      </div>
      <div className="toolbar">
        <button className="primary" disabled={!next} onClick={() => show(next.id)}>{next ? `${live ? 'Next team' : 'Show first team'}: ${next.name}` : 'All teams scored'}</button>
        <button className="ghost" disabled={!live} onClick={() => show(null)}>Clear screen</button></div>
      {!judges.length && <p className="err">No judges in this panel yet. Add them in Panels.</p>}
      <div className="chips">{judges.map((j) => {
        const rec = live && j.recused.includes(live.id);
        return (
          <span key={j.id} className="jchip">
            <b>{j.name}</b>
            <em className={live && !rec && scored(j, live.id) ? 'ok' : ''}>{!live ? 'idle' : rec ? 'recused' : scored(j, live.id) ? '✓ scored' : 'scoring…'}</em>
            {live && <button className="ghost" onClick={() => recuse(j)}>{rec ? 'Undo recuse' : 'Recuse'}</button>}
          </span>);
      })}</div>
      <h3>Queue <small>drag rows or use the arrows to reorder</small></h3>
      <table className="rank queue"><thead><tr><th>#</th><th>Team</th><th>Status</th><th></th></tr></thead>
        <tbody>{teams.map((t, n) => (
          <tr key={t.id} draggable className={`${t.id === p.current_team ? 'short' : ''} ${drag === t.id ? 'dragging' : ''}`}
            onDragStart={() => setDrag(t.id)} onDragEnd={() => setDrag(null)}
            onDragOver={(e) => e.preventDefault()} onDrop={() => { if (drag && drag !== t.id) move(drag, t.id); setDrag(null); }}>
            <td className="grip" title="Drag to reorder">⋮⋮ {n + 1}</td>
            <td><b>{t.name}</b> <small>{t.brand}</small></td>
            <td>{t.id === p.current_team ? <span className="chip ok">Live</span> : done(t.id) ? <span className="chip tie">Scored</span> : next?.id === t.id ? <span className="chip nxt">Up next</span> : <span className="muted">Waiting</span>}</td>
            <td className="qa">
              <button className="ghost" aria-label={`Move ${t.name} up`} disabled={n === 0} onClick={() => nudge(t.id, -1)}>↑</button>
              <button className="ghost" aria-label={`Move ${t.name} down`} disabled={n === teams.length - 1} onClick={() => nudge(t.id, 1)}>↓</button>
              <button className="ghost" disabled={t.id === p.current_team} onClick={() => show(t.id)}>Show</button></td></tr>))}
          {drag && <tr className="enddrop" onDragOver={(e) => e.preventDefault()} onDrop={() => { move(drag, null); setDrag(null); }}><td colSpan={4}>Drop here to move to the end</td></tr>}
        </tbody></table>
    </section>
  );
}

/* ---------- Panels: set up panels, judges and teams ---------- */
function Panels({ data, rounds, settings }) {
  const [r, setR] = useState(1);
  const ps = data.panels.filter((p) => p.round === r).sort(byName);
  const pool = data.teams.filter((t) => t.max_round >= r);
  const taken = new Set(ps.flatMap((p) => p.team_ids));
  const free = pool.filter((t) => !taken.has(t.id)).sort(byName);
  const add = () => sb.from('panels').insert({ round: r, name: `Panel ${ps.length + 1}` });
  async function split() {
    const buckets = ps.map((p) => [...p.team_ids]);
    free.forEach((t, i) => buckets[i % ps.length].push(t.id));
    await Promise.all(ps.map((p, i) => sb.from('panels').update({ team_ids: buckets[i] }).eq('id', p.id)));
  }
  return (
    <>
      <RoundPicker r={r} setR={setR} />
      <p className="muted">One panel is judged together. A team belongs to one panel per round. You push teams to the panel, not to individual judges.</p>
      <div className="toolbar"><button className="primary" onClick={add}>Add panel</button>
        <button disabled={!ps.length || !free.length} onClick={split}>Split {free.length} unassigned teams evenly</button>
        <span className={free.length ? 'err' : 'muted'}>{pool.length - free.length} of {pool.length} teams assigned</span></div>
      {!ps.length && <p className="muted">Add a panel, then add its judges and teams.</p>}
      <div className="panels">{ps.map((p) => <PanelSetup key={p.id} p={p} ps={ps} pool={pool} data={data} settings={settings} />)}</div>
    </>
  );
}

function PanelSetup({ p, ps, pool, data, settings }) {
  const [q, setQ] = useState('');
  const [nj, setNj] = useState({ name: '', pin: '' });
  const [err, setErr] = useState('');
  const judges = data.judges.filter((j) => j.panel_id === p.id).sort(byName);
  const others = new Set(ps.filter((x) => x.id !== p.id).flatMap((x) => x.team_ids));
  const avail = pool.filter((t) => !others.has(t.id) && t.name.toLowerCase().includes(q.toLowerCase())).sort(byName);
  const setTeams = (ids) => sb.from('panels').update({ team_ids: ids }).eq('id', p.id);
  const toggle = (id) => setTeams(p.team_ids.includes(id) ? p.team_ids.filter((x) => x !== id) : [...p.team_ids, id]);
  const pinOk = (pin, self) => /^\d{4}$/.test(pin) && pin !== settings.admin_pin && !data.judges.some((j) => j.pin === pin && j.id !== self);
  async function addJudge() {
    if (!nj.name.trim()) return setErr('Enter the judge’s name.');
    if (!pinOk(nj.pin)) return setErr('The PIN must be 4 digits and not used by anyone else.');
    const { error } = await sb.from('judges').insert({ name: nj.name.trim(), pin: nj.pin, round: p.round, panel_id: p.id });
    if (error) return setErr(error.message);
    setErr(''); setNj({ name: '', pin: '' });
  }
  async function editPin(j, e) {
    if (e.target.value === j.pin) return;
    if (!pinOk(e.target.value, j.id)) { setErr('That PIN is invalid or already used.'); e.target.value = j.pin; return; }
    setErr(''); await sb.from('judges').update({ pin: e.target.value }).eq('id', j.id);
  }
  return (
    <section className="panel">
      <header><input className="title" defaultValue={p.name} onBlur={(e) => e.target.value.trim() && e.target.value !== p.name && sb.from('panels').update({ name: e.target.value.trim() }).eq('id', p.id)} />
        <button className="ghost" onClick={() => window.confirm(`Delete ${p.name}, its judges and their scores?`) && sb.from('panels').delete().eq('id', p.id)}>Delete panel</button></header>
      <h3>Judges ({judges.length})</h3>
      <table><thead><tr><th>Name</th><th>PIN</th><th></th></tr></thead>
        <tbody>{judges.map((j) => (
          <tr key={j.id + j.pin}><td><input className="cell" defaultValue={j.name} onBlur={(e) => e.target.value.trim() && e.target.value !== j.name && sb.from('judges').update({ name: e.target.value.trim() }).eq('id', j.id)} /></td>
            <td><input className="cell mono" defaultValue={j.pin} maxLength={4} inputMode="numeric" onBlur={(e) => editPin(j, e)} /></td>
            <td><button className="ghost" onClick={() => window.confirm(`Delete ${j.name} and their scores?`) && sb.from('judges').delete().eq('id', j.id)}>Delete</button></td></tr>))}
          <tr><td><input placeholder="Judge name" value={nj.name} onChange={(e) => setNj({ ...nj, name: e.target.value })} /></td>
            <td><input placeholder="PIN" className="mono" value={nj.pin} maxLength={4} inputMode="numeric" onChange={(e) => setNj({ ...nj, pin: e.target.value.replace(/\D/g, '') })} /></td>
            <td><button className="primary" onClick={addJudge}>Add judge</button></td></tr></tbody></table>
      <p className="err">{err}</p>
      <h3>Teams ({p.team_ids.length}) <small>queue order is set on the Live tab</small></h3>
      <div className="toolbar"><input placeholder="Search teams" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="ghost" onClick={() => setTeams([...new Set([...p.team_ids, ...avail.map((t) => t.id)])])}>Add all shown</button>
        <button className="ghost" onClick={() => setTeams([])}>Clear</button></div>
      <div className="checks">{avail.map((t) => <label key={t.id}><input type="checkbox" checked={p.team_ids.includes(t.id)} onChange={() => toggle(t.id)} />{t.name}</label>)}
        {!avail.length && <p className="muted">No unassigned teams match.</p>}</div>
    </section>
  );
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
        Rank: x.rank ?? '', Team: x.name, Panel: panelOf(data, rd, x.id)?.name ?? '', Brand: x.brand, Score: x.score == null ? '' : +x.score.toFixed(2),
        Judges: x.judges, ...(rd === 1 ? { Penalty: x.pen, 'Audience vote': x.au } : {}),
        ...Object.fromEntries(crit.map(([k, l, m]) => [`${l} (${m})`, +x.per[k].toFixed(2)])),
        Shortlisted: x.short ? 'Yes' : '', Tie: x.tied ? 'Tied' : '',
      }));
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sheet), `Round ${rd}`);
      data.judges.filter((j) => j.round === rd).forEach((j) => data.scores.filter((s) => s.judge_id === j.id).forEach((s) => {
        const c = crit.find((q) => q[0] === s.criterion); if (!c) return;
        detail.push({ Round: rd, Judge: j.name, Panel: data.panels.find((p) => p.id === j.panel_id)?.name, Team: data.teams.find((t) => t.id === s.team_id)?.name, Criterion: c[1], Percent: +s.pct, Marks: +s.marks, Submitted: s.updated_at });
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
      <table className="rank"><thead><tr><th>Rank</th><th>Team</th><th>Panel</th><th>Judges</th><th>Score</th><th>{r === 3 ? 'Winners' : 'Shortlist'}</th></tr></thead>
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
        <td>{panelOf(data, r, x.id)?.name ?? '–'}</td>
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
      {open && <tr className="detailrow"><td colSpan={6}><Detail row={x} r={r} data={data} crit={crit} /></td></tr>}
    </>
  );
}

function Detail({ row, r, data, crit }) {
  const js = judgesOf(data, r, row.id);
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
