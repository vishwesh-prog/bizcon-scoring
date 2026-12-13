import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import React from 'react';

const calls = [];
const DB = {
  teams: [{ id: 't1', name: 'Team Alpha', brand: 'B', pitch: 'p', max_round: 3 }, { id: 't2', name: 'Team Bravo', brand: 'B', pitch: 'p', max_round: 3 }],
  panels: [{ id: 'p1', round: 1, name: 'Panel 1', team_ids: ['t1', 't2'], current_team: null }],
  judges: [{ id: 'j1', name: 'J1', pin: '1111', round: 1, panel_id: 'p1', recused: [] }, { id: 'j2', name: 'J2', pin: '1112', round: 1, panel_id: 'p1', recused: [] }],
  rounds: [{ id: 1, name: 'x', status: 'open', shortlist_n: 3 }, { id: 2, name: 'y', status: 'closed', shortlist_n: 3 }, { id: 3, name: 'z', status: 'closed', shortlist_n: 3 }],
  settings: [{ id: 1, audience_vote: false, banner: 'b', instruction: 'i' }], scores: [], penalties: [], audience: [],
};
vi.mock('../src/supabase', () => ({
  useTable: (t) => [DB[t] || [], () => {}, true],
  sb: { from: (t) => ({ update: (p) => ({ eq: (c, v) => { calls.push({ t, p, c, v }); return Promise.resolve({}); } }) }) },
}));
import Admin from '../src/Admin';
import { beforeEach } from 'vitest';
beforeEach(() => { window.location.hash = ''; calls.length = 0; window.confirm = () => true; });

afterEach(cleanup);
describe('panel push', () => {
  it('shows the next team to the whole panel', () => {
    render(<Admin onLogout={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: /Show first team: Team Alpha/ }));
    expect(calls).toEqual([{ t: 'panels', p: { current_team: 't1' }, c: 'id', v: 'p1' }]);
  });
  it('reorders the queue by drag and drop', () => {
    calls.length = 0;
    render(<Admin onLogout={() => {}} />);
    const rows = screen.getAllByRole('row').filter((r) => r.getAttribute('draggable') === 'true');
    fireEvent.dragStart(rows[1]);
    fireEvent.drop(rows[0]);
    expect(calls[0]).toEqual({ t: 'panels', p: { team_ids: ['t2', 't1'] }, c: 'id', v: 'p1' });
  });
  it('moves a team down with the arrow', () => {
    calls.length = 0;
    render(<Admin onLogout={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Move Team Alpha down' }));
    expect(calls[0].p.team_ids).toEqual(['t2', 't1']);
  });
  it('shows a specific team with the row button', () => {
    calls.length = 0;
    render(<Admin onLogout={() => {}} />);
    fireEvent.click(screen.getAllByRole('button', { name: 'Show' })[1]);
    expect(calls[0].p.current_team).toBe('t2');
  });
});

describe('judges tab', () => {
  it('moves a judge to another panel and keeps the tab after re-render', () => {
    DB.panels.push({ id: 'p2', round: 1, name: 'Panel 2', team_ids: [], current_team: null });
    window.location.hash = '#Judges';
    const { rerender } = render(<Admin onLogout={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Judges' })).toBeTruthy();
    const selects = screen.getAllByRole('combobox').filter((s) => s.value === 'p1');
    fireEvent.change(selects[0], { target: { value: 'p2' } });
    expect(calls[0]).toEqual({ t: 'judges', p: { panel_id: 'p2', round: 1, recused: [] }, c: 'id', v: 'j1' });
    rerender(<Admin onLogout={() => {}} />);
    expect(screen.getByRole('heading', { name: 'Judges' })).toBeTruthy();
  });
});
