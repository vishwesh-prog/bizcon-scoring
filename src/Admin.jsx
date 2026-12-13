import { useEffect, useMemo, useState } from 'react';
import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import { sb, useTable } from './supabase';
import { criteriaFor, compute, marksOf, ROUND_NAMES } from './scoring';
import Loading from './Loading';

const TABS = ['Teams', 'Panels', 'Judges', 'Settings', 'Live', 'Results'];
const byName = (a, b) => (a.name || '').localeCompare(b.name || '');

export default function Admin({ onLogout, pin, defaultPin, onPin }) {
  const [tab, setTabRaw] = useState(() => { const h = decodeURIComponent(window.location.hash.slice(1)); return TABS.includes(h) ? h : 'Live'; });
  const setTab = (t) => { setTabRaw(t); window.history.replaceState(null, '', '#' + t); };
  const [round, setRoundRaw] = useState(() => +sessionStorage.getItem('bz-round') || 1);
  const setRound = (n) => { setRoundRaw(n); sessionStorage.setItem('bz-round', n); };
  const [teams] = useTable('teams');
  const [judges] = useTable('judges');
  const [panels] = useTable('panels');
  const [rounds] = useTable('rounds');
  const [stArr] = useTable('settings');
  const [scores] = useTable('scores', { ord: 'id' });
  const [pens] = useTable('penalties');
  const [aud] = useTable('audience');
  const settings = stArr[0];
  if (!settings) return <Loading />;
  const data = {
    teams, judges, panels, scores, aud: settings.audience_vote,
    penalties: Object.fromEntries(pens.map((p) => [p.team_id, p.amount])),
    audience: Object.fromEntries(aud.map((a) => [a.team_id, a.score])),
  };
  const P = { data, rounds: [...rounds].sort((a, b) => a.id - b.id), settings, go: setTab, round, setRound, pin, onPin };
  return (
    <>
      <header className="bar"><img className="logo-sm" src="/logo-white.png" alt="" /><span className="brand">BizCon 2026 · Admin</span>
        <nav>{TABS.map((t, i) => <button key={t} className={t === tab ? 'tab on' : 'tab'} onClick={() => setTab(t)}>{i + 1}. {t}</button>)}</nav>
        <button className="ghost" onClick={onLogout}>Sign out</button></header>
      <main className="admin">
        {defaultPin && <div className="notice warn"><span>The admin PIN is still the default <b>0000</b>. Anyone who guesses it can change scores.</span><button className="primary" onClick={() => setTab('Settings')}>Change it now</button></div>}
        <h2>{tab}</h2>
        {tab === 'Teams' && <Teams {...P} />}
        {tab === 'Panels' && <Panels {...P} />}
        {tab === 'Judges' && <Judges {...P} />}
        {tab === 'Settings' && <Rounds {...P} data={data} />}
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
function Live({ data, rounds, go, round: r, setRound: setR }) {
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
  const pending = live ? need(live.id).filter((j) => !scored(j, live.id)) : [];
  const show = (id) => {
    if (live && id !== p.current_team && pending.length &&
      !window.confirm(`${pending.length} judge${pending.length > 1 ? 's have' : ' has'} not saved scores for ${live.name} yet. Move on anyway?`)) return;
    return sb.from('panels').update({ current_team: id }).eq('id', p.id);
  };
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

/* ---------- Panels: panel names and their teams ---------- */
function Panels({ data, go, round: r, setRound: setR }) {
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
      <p className="muted">A panel is a group of judges who score the same teams. A team belongs to one panel per round. Judges are managed in the Judges tab.</p>
      <div className="toolbar"><button className="primary" onClick={add}>Add panel</button>
        <button disabled={!ps.length || !free.length} onClick={split}>Split {free.length} unassigned teams evenly</button>
        <span className={free.length ? 'err' : 'muted'}>{pool.length - free.length} of {pool.length} teams assigned</span></div>
      {!ps.length && <p className="muted">Add a panel, then assign its teams.</p>}
      <div className="panels">{ps.map((p) => <PanelSetup key={p.id} p={p} ps={ps} pool={pool} data={data} go={go} />)}</div>
    </>
  );
}

function PanelSetup({ p, ps, pool, data, go }) {
  const [q, setQ] = useState('');
  const judges = data.judges.filter((j) => j.panel_id === p.id).sort(byName);
  const others = new Set(ps.filter((x) => x.id !== p.id).flatMap((x) => x.team_ids));
  const avail = pool.filter((t) => !others.has(t.id) && t.name.toLowerCase().includes(q.toLowerCase())).sort(byName);
  const setTeams = (ids) => sb.from('panels').update({ team_ids: ids }).eq('id', p.id);
  const toggle = (id) => setTeams(p.team_ids.includes(id) ? p.team_ids.filter((x) => x !== id) : [...p.team_ids, id]);
  return (
    <section className="panel">
      <header><input className="title" defaultValue={p.name} onBlur={(e) => e.target.value.trim() && e.target.value !== p.name && sb.from('panels').update({ name: e.target.value.trim() }).eq('id', p.id)} />
        <button className="ghost" onClick={() => window.confirm(`Delete ${p.name}, its judges and their scores?`) && sb.from('panels').delete().eq('id', p.id)}>Delete panel</button></header>
      <div className="chips">
        {judges.map((j) => <span key={j.id} className="jchip"><b>{j.name}</b><em className="mono">{j.pin}</em></span>)}
        {!judges.length && <span className="err">No judges yet</span>}
        <button className="ghost" onClick={() => go('Judges')}>Edit judges</button></div>
      <h3>Teams ({p.team_ids.length}) <small>queue order is set on the Live tab</small></h3>
      <div className="toolbar"><input placeholder="Search teams" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="ghost" onClick={() => setTeams([...new Set([...p.team_ids, ...avail.map((t) => t.id)])])}>Add all shown</button>
        <button className="ghost" onClick={() => setTeams([])}>Clear</button></div>
      <div className="checks">{avail.map((t) => <label key={t.id}><input type="checkbox" checked={p.team_ids.includes(t.id)} onChange={() => toggle(t.id)} />{t.name}</label>)}
        {!avail.length && <p className="muted">No unassigned teams match.</p>}</div>
    </section>
  );
}

/* ---------- Judges: one table for everyone ---------- */
function Judges({ data, settings }) {
  const [rf, setRf] = useState(0);
  const [nj, setNj] = useState({ name: '', pin: '', panel_id: '' });
  const [bulk, setBulk] = useState('');
  const [bulkPanel, setBulkPanel] = useState('');
  const [msg, setMsg] = useState('');
  const panels = [...data.panels].sort((a, b) => a.round - b.round || byName(a, b));
  const label = (p) => `Round ${p.round} · ${p.name}`;
  const used = () => new Set(['0000', ...data.judges.map((j) => j.pin)]);
  const randomPin = (taken) => { for (let i = 0; i < 1000; i++) { const p = String(Math.floor(Math.random() * 10000)).padStart(4, '0'); if (!taken.has(p)) { taken.add(p); return p; } } return ''; };
  const pinOk = (pin, self) => /^\d{4}$/.test(pin) && !data.judges.some((j) => j.pin === pin && j.id !== self);
  const panelOf2 = (id) => panels.find((p) => p.id === id);

  async function add() {
    const p = panelOf2(nj.panel_id);
    if (!nj.name.trim()) return setMsg('Enter the judge’s name.');
    if (!p) return setMsg('Choose a panel.');
    const pin = nj.pin || randomPin(used());
    if (!pinOk(pin)) return setMsg('The PIN must be 4 digits and not used by anyone else.');
    const { error } = await sb.from('judges').insert({ name: nj.name.trim(), pin, round: p.round, panel_id: p.id });
    if (error) return setMsg(error.message);
    setMsg(`Added ${nj.name.trim()} with PIN ${pin}.`); setNj({ ...nj, name: '', pin: '' });
  }
  async function addBulk() {
    const p = panelOf2(bulkPanel);
    if (!p) return setMsg('Choose a panel for the pasted judges.');
    const taken = used(), rows = [];
    for (const line of bulk.split('\n').map((l) => l.trim()).filter(Boolean)) {
      const [name, pin = ''] = line.split(/[,\t]/).map((x) => x.trim());
      let pn = pin;
      if (!/^\d{4}$/.test(pn) || taken.has(pn)) pn = randomPin(taken); else taken.add(pn);
      rows.push({ name, pin: pn, round: p.round, panel_id: p.id });
    }
    if (!rows.length) return setMsg('Paste one judge per line: Name, PIN (PIN is optional).');
    const { error } = await sb.from('judges').insert(rows);
    if (error) return setMsg(error.message);
    setMsg(`Added ${rows.length} judges to ${label(p)}.`); setBulk('');
  }

  const shown = panels.filter((p) => !rf || p.round === rf);
  const orphans = data.judges.filter((j) => !j.panel_id);
  return (
    <>
      <div className="seg">{[0, 1, 2, 3].map((n) => <button key={n} className={n === rf ? 'on' : ''} onClick={() => setRf(n)}>{n ? `Round ${n}` : 'All rounds'}</button>)}</div>
      <section className="panel addbox">
        <h3>Add a judge</h3>
        <div className="form">
          <label>Name<input value={nj.name} onChange={(e) => setNj({ ...nj, name: e.target.value })} onKeyDown={(e) => e.key === 'Enter' && add()} /></label>
          <label>PIN (blank = random)<input className="mono" value={nj.pin} maxLength={4} inputMode="numeric" onChange={(e) => setNj({ ...nj, pin: e.target.value.replace(/\D/g, '') })} onKeyDown={(e) => e.key === 'Enter' && add()} /></label>
          <label>Panel<select value={nj.panel_id} onChange={(e) => setNj({ ...nj, panel_id: e.target.value })}><option value="">Choose a panel</option>{panels.map((p) => <option key={p.id} value={p.id}>{label(p)}</option>)}</select></label>
          <button className="primary" onClick={add}>Add judge</button>
        </div>
        <details><summary>Add many at once</summary>
          <div className="form"><label>One per line: Name, PIN (PIN optional)<textarea rows={4} value={bulk} onChange={(e) => setBulk(e.target.value)} placeholder={'Asha Rao, 4821\nVikram Shah'} /></label>
            <label>Panel<select value={bulkPanel} onChange={(e) => setBulkPanel(e.target.value)}><option value="">Choose a panel</option>{panels.map((p) => <option key={p.id} value={p.id}>{label(p)}</option>)}</select></label>
            <button onClick={addBulk}>Add all</button></div></details>
        <p className="msg" role="status">{msg}</p>
      </section>
      {!panels.length && <p className="muted">Create a panel first in the Panels tab, then add its judges here.</p>}
      <table className="rank judges"><thead><tr><th>Name</th><th>PIN</th><th>Panel</th><th></th><th></th></tr></thead>
        <tbody>
          {shown.map((p) => {
            const js = data.judges.filter((j) => j.panel_id === p.id).sort(byName);
            return [
              <tr key={p.id} className="grp"><td colSpan={5}>{label(p)} <small>{js.length} judge{js.length === 1 ? '' : 's'}</small></td></tr>,
              ...js.map((j) => <JudgeRow key={j.id} j={j} panels={panels} label={label} pinOk={pinOk} />),
            ];
          })}
          {!rf && orphans.length > 0 && [<tr key="o" className="grp"><td colSpan={5}>No panel</td></tr>, ...orphans.map((j) => <JudgeRow key={j.id} j={j} panels={panels} label={label} pinOk={pinOk} />)]}
        </tbody></table>
    </>
  );
}

function JudgeRow({ j, panels, label, pinOk }) {
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState(false);
  async function upd(patch) {
    const { error } = await sb.from('judges').update(patch).eq('id', j.id);
    if (error) return setErr(error.message);
    setErr(''); setSaved(true); setTimeout(() => setSaved(false), 1500);
  }
  const enter = (e) => e.key === 'Enter' && e.target.blur();
  return (
    <tr>
      <td><input className="cell" defaultValue={j.name} onKeyDown={enter} onBlur={(e) => e.target.value.trim() && e.target.value !== j.name && upd({ name: e.target.value.trim() })} /></td>
      <td><input className="cell mono" defaultValue={j.pin} maxLength={4} inputMode="numeric" onKeyDown={enter}
        onBlur={(e) => { const v = e.target.value; if (v === j.pin) return; if (!pinOk(v, j.id)) { setErr('PIN must be 4 digits and unused.'); e.target.value = j.pin; } else upd({ pin: v }); }} /></td>
      <td><select value={j.panel_id || ''} onChange={(e) => { const p = panels.find((x) => x.id === e.target.value); if (p) upd({ panel_id: p.id, round: p.round, recused: [] }); }}>
        {!j.panel_id && <option value="">No panel</option>}{panels.map((p) => <option key={p.id} value={p.id}>{label(p)}</option>)}</select></td>
      <td className="stat">{err ? <span className="err">{err}</span> : saved ? <span className="saved">Saved ✓</span> : ''}</td>
      <td><button className="ghost" onClick={() => window.confirm(`Delete ${j.name} and their scores?`) && sb.from('judges').delete().eq('id', j.id)}>Delete</button></td>
    </tr>
  );
}

/* ---------- Results ---------- */
function Results({ data, rounds, round: r, setRound: setR }) {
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
      const seen = new Set(data.teams.map((t) => t.name.trim().toLowerCase()));
      const fresh = out.filter((x) => { const k = x.name.toLowerCase(); if (seen.has(k)) return false; seen.add(k); return true; });
      if (!fresh.length) return setMsg(`All ${out.length} teams are already added.`);
      const { error } = await sb.from('teams').insert(fresh);
      setMsg(error ? error.message : `Added ${fresh.length} teams${out.length > fresh.length ? `, skipped ${out.length - fresh.length} duplicates` : ''}.`);
    } });
    e.target.value = '';
  }
  const upd = (id, k, v) => sb.from('teams').update({ [k]: v }).eq('id', id);
  async function removeTeam(t) {
    if (!window.confirm(`Delete ${t.name} and all its scores?`)) return;
    await Promise.all(data.panels.filter((p) => p.team_ids.includes(t.id) || p.current_team === t.id)
      .map((p) => sb.from('panels').update({ team_ids: p.team_ids.filter((x) => x !== t.id), current_team: p.current_team === t.id ? null : p.current_team }).eq('id', p.id)));
    await sb.from('teams').delete().eq('id', t.id);
  }
  return (
    <>
      <div className="toolbar"><label className="file">Upload CSV<input type="file" accept=".csv" onChange={upload} /></label><span className="muted">Columns: team name, brand name, one-line pitch. Other columns are kept.</span><span>{msg}</span></div>
      <div className="form">
        {['name', 'brand', 'pitch'].map((k) => <label key={k}>{k === 'name' ? 'Team name' : k === 'brand' ? 'Brand name' : 'One-line pitch'}<input value={n[k]} onChange={(e) => setN({ ...n, [k]: e.target.value })} /></label>)}
        <button className="primary" disabled={!n.name.trim()} onClick={async () => { if (data.teams.some((t) => t.name.trim().toLowerCase() === n.name.trim().toLowerCase())) return setMsg(`${n.name.trim()} is already added.`); await sb.from('teams').insert({ ...n, name: n.name.trim() }); setMsg(''); setN({ name: '', brand: '', pitch: '' }); }}>Add team</button>
      </div>
      <table className="rank"><thead><tr><th>Team</th><th>Brand</th><th>Pitch</th><th>Round</th><th></th></tr></thead>
        <tbody>{[...data.teams].sort(byName).map((t) => (
          <tr key={t.id}>{['name', 'brand', 'pitch'].map((k) => <td key={k}><input className="cell" defaultValue={t[k] ?? ''} onBlur={(e) => e.target.value !== (t[k] ?? '') && upd(t.id, k, e.target.value)} /></td>)}
            <td>{t.max_round}</td><td><button className="ghost" onClick={() => removeTeam(t)}>Delete</button></td></tr>))}</tbody></table>
    </>
  );
}

/* ---------- Rounds and settings ---------- */
function Rounds({ rounds, settings, data, pin, onPin }) {
  const setS = (patch) => sb.from('settings').update(patch).eq('id', 1);
  const [np, setNp] = useState('');
  const [pm, setPm] = useState('');
  async function toggleAudience(on) {
    const r1 = new Set(data.judges.filter((j) => j.round === 1).map((j) => j.id));
    if (data.scores.some((x) => r1.has(x.judge_id)) &&
      !window.confirm('Round 1 already has scores. Switching the audience vote changes the judges’ criteria list, so existing marks for merged criteria will not add up. Switch only before judging starts. Continue?')) return;
    setS({ audience_vote: on });
  }
  async function changePin() {
    if (!/^\d{4}$/.test(np)) return setPm('The new PIN must be exactly 4 digits.');
    const { data: res, error } = await sb.rpc('change_admin_pin', { p_old: pin, p_new: np });
    const text = { ok: 'Admin PIN changed. Use it next time you sign in.', pin_in_use: 'A judge already uses that PIN.', invalid_pin: 'The new PIN must be exactly 4 digits.', wrong_current_pin: 'Your session PIN is out of date. Sign out and sign in again.' };
    if (error) return setPm('Could not reach the server. Try again.');
    if (res === 'ok') { onPin(np); setNp(''); }
    setPm(text[res] || 'Could not change the PIN.');
  }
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
        <label className="switch"><input type="checkbox" checked={settings.audience_vote} onChange={(e) => toggleAudience(e.target.checked)} />Round 1 audience vote on (judge criteria change to the 90-mark list)</label>
        <label>Event banner (closed-round screen)<input defaultValue={settings.banner} onBlur={(e) => setS({ banner: e.target.value })} /></label>
        <label>One-line instruction for judges<input defaultValue={settings.instruction} onBlur={(e) => setS({ instruction: e.target.value })} /></label>
        <label>New admin PIN<div className="toolbar"><input className="mono" value={np} maxLength={4} inputMode="numeric" onChange={(e) => setNp(e.target.value.replace(/\D/g, ''))} onKeyDown={(e) => e.key === 'Enter' && changePin()} /><button onClick={changePin}>Change admin PIN</button></div></label>
        <p className="msg" role="status">{pm}</p>
      </div>
    </>
  );
}
