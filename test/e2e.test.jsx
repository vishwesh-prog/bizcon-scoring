import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, fireEvent, cleanup, within, act } from '@testing-library/react';
import React from 'react';

// ---- tiny in-memory "Supabase" shared by every rendered screen (acts like realtime) ----
const subs = new Set();
const db = {};   // what the server holds
const view = {}; // what screens have received so far (can be stale until a change is broadcast)
const reset = () => {
  Object.assign(db, {
    teams: ['Alpha', 'Bravo', 'Charlie', 'Echo'].map((n, i) => ({ id: 't' + i, name: 'Team ' + n, brand: n + ' Co', pitch: 'pitch ' + n, max_round: 2 })),
    panels: [
      { id: 'p1', round: 1, name: 'Panel 1', team_ids: ['t0', 't1', 't2'], current_team: null },
      { id: 'p2', round: 2, name: 'Panel 2', team_ids: ['t3', 't2'], current_team: null },
    ],
    judges: [
      { id: 'j1', name: 'Judge One', pin: '1111', round: 1, panel_id: 'p1', recused: [] },
      { id: 'j2', name: 'Judge Two', pin: '1112', round: 1, panel_id: 'p1', recused: [] },
      { id: 'j3', name: 'Judge Three', pin: '2221', round: 2, panel_id: 'p2', recused: [] },
      { id: 'j4', name: 'Judge Four', pin: '2222', round: 2, panel_id: 'p2', recused: [] },
    ],
    rounds: [{ id: 1, name: 'a', status: 'open', shortlist_n: 3 }, { id: 2, name: 'b', status: 'open', shortlist_n: 3 }, { id: 3, name: 'c', status: 'closed', shortlist_n: 3 }],
    settings: [{ id: 1, audience_vote: false, banner: 'BizCon', instruction: 'Wait please' }],
    scores: [], penalties: [], audience: [],
  });
  Object.assign(view, db);
};
const notify = () => { Object.assign(view, db); act(() => subs.forEach((f) => f())); };
vi.mock('../src/supabase', async () => {
  const React = await import('react');
  const match = (c, v) => (r) => r[c] === v;
  const sb = { from: (t) => ({
    select: () => ({ eq: (c, v) => ({ maybeSingle: () => Promise.resolve({ data: db[t].find((r) => r[c] === v) ?? null }) }) }),
    update: (patch) => ({
      eq: (c, v) => { db[t] = db[t].map((r) => (r[c] === v ? { ...r, ...patch } : r)); notify(); return Promise.resolve({}); },
      in: (c, vs) => { db[t] = db[t].map((r) => (vs.includes(r[c]) ? { ...r, ...patch } : r)); notify(); return Promise.resolve({}); },
    }),
    upsert: (rows) => {
      [].concat(rows).forEach((row) => {
        const i = db[t].findIndex((r) => r.judge_id === row.judge_id && r.team_id === row.team_id && r.criterion === row.criterion);
        db[t] = i >= 0 ? db[t].map((r, k) => (k === i ? { ...r, ...row } : r)) : [...db[t], row];
      });
      notify(); return Promise.resolve({});
    },
  }) };
  const useTable = (t, { col, val } = {}) => {
    const [, force] = React.useReducer((x) => x + 1, 0);
    React.useEffect(() => { subs.add(force); return () => subs.delete(force); }, []);
    return [view[t].filter((r) => !col || r[col] === val), () => force(), true, 'live'];
  };
  return { sb, useTable };
});
import Admin from '../src/Admin';
import Judge from '../src/Judge';

beforeEach(() => { window.confirm = () => true; reset(); window.location.hash = ''; sessionStorage.clear(); window.scrollTo = () => {}; });
afterEach(cleanup);

describe('judge safety', () => {
  it('refuses to save scores for a team that is no longer live, or after the round closes', async () => {
    const j1 = render(<Judge id="j1" onLogout={() => {}} />);
    db.panels = db.panels.map((p) => (p.id === 'p1' ? { ...p, current_team: 't0' } : p)); notify();
    expect(within(j1.container).getByRole('heading', { name: 'Team Alpha' })).toBeTruthy();
    // admin moves on while the judge's screen is stale
    db.panels = db.panels.map((p) => (p.id === 'p1' ? { ...p, current_team: 't1' } : p));
    await act(async () => { fireEvent.click(within(j1.container).getByRole('button', { name: 'Save scores' })); });
    expect(db.scores.length).toBe(0);
    expect(within(j1.container).getByText(/moved to another team/)).toBeTruthy();
    // round closed mid-edit
    db.panels = db.panels.map((p) => (p.id === 'p1' ? { ...p, current_team: 't0' } : p));
    db.rounds = db.rounds.map((r) => (r.id === 1 ? { ...r, status: 'closed' } : r));
    await act(async () => { fireEvent.click(within(j1.container).getByRole('button', { name: 'Save scores' })); });
    expect(db.scores.length).toBe(0);
  });
});

describe('admin pushes to panels, judges see it', () => {
  it('works end to end across two panels', async () => {
    const admin = render(<Admin onLogout={() => {}} />);
    const j1 = render(<Judge id="j1" onLogout={() => {}} />);
    const j2 = render(<Judge id="j2" onLogout={() => {}} />);
    const j3 = render(<Judge id="j3" onLogout={() => {}} />);
    const j4 = render(<Judge id="j4" onLogout={() => {}} />);
    const A = within(admin.container);
    const sees = (r) => within(r.container);

    // nothing pushed yet
    expect(sees(j1).getByText('Waiting for the next team')).toBeTruthy();
    expect(sees(j3).getByText('Waiting for the next team')).toBeTruthy();

    // Panel 1 (round 1): push first team
    fireEvent.click(A.getByRole('button', { name: /Show first team: Team Alpha/ }));
    expect(sees(j1).getByRole('heading', { name: 'Team Alpha' })).toBeTruthy();
    expect(sees(j2).getByRole('heading', { name: 'Team Alpha' })).toBeTruthy();   // whole panel
    expect(sees(j3).getByText('Waiting for the next team')).toBeTruthy();         // other panel untouched

    // Judge 1 scores and saves; admin sees the status
    await act(async () => { fireEvent.click(sees(j1).getByRole('button', { name: 'Save scores' })); });
    expect(db.scores.filter((s) => s.judge_id === 'j1' && s.team_id === 't0').length).toBe(6);
    expect(A.getByText('✓ scored')).toBeTruthy();

    // Judge 2 has not saved: admin is asked before moving on (confirm mocked to Yes)
    let asked = 0; window.confirm = () => { asked += 1; return true; };

    // Admin: next team moves BOTH panel-1 judges, sliders reset
    fireEvent.click(A.getByRole('button', { name: /Next team: Team Bravo/ }));
    expect(sees(j1).getByRole('heading', { name: 'Team Bravo' })).toBeTruthy();
    expect(sees(j2).getByRole('heading', { name: 'Team Bravo' })).toBeTruthy();
    expect(asked).toBe(1);

    // Panel 2 (round 2): switch round, push, only its judges change
    fireEvent.click(A.getByRole('button', { name: /Round 2/ }));
    fireEvent.click(A.getByRole('button', { name: /Show first team: Team Echo/ }));
    expect(sees(j3).getByRole('heading', { name: 'Team Echo' })).toBeTruthy();
    expect(sees(j4).getByRole('heading', { name: 'Team Echo' })).toBeTruthy();
    expect(sees(j1).getByRole('heading', { name: 'Team Bravo' })).toBeTruthy();   // panel 1 unchanged

    // Recuse judge four for the live team
    // judge chips are sorted by name, so "Judge Four" (j4) is the first Recuse button
    fireEvent.click(A.getAllByRole('button', { name: 'Recuse' })[0]);
    expect(sees(j4).getByText('You are not scoring this team')).toBeTruthy();
    expect(sees(j3).getByRole('heading', { name: 'Team Echo' })).toBeTruthy();

    // Closing round 2 shows the banner to its judges only
    window.confirm = () => true;
    fireEvent.click(A.getByRole('button', { name: 'Close round' }));
    expect(sees(j3).getByText('Wait please')).toBeTruthy();
    expect(sees(j1).getByRole('heading', { name: 'Team Bravo' })).toBeTruthy();
  });
});
