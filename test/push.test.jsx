import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import React from 'react';

const calls = [];
const T = [{ id: 't1', name: 'Team Alpha', brand: 'B', pitch: 'p', max_round: 3 }, { id: 't2', name: 'Team Bravo', brand: 'B', pitch: 'p', max_round: 1 }];
const J = [{ id: 'j1', name: 'Demo Judge 1', pin: '1111', round: 1, panel: 'A', team_ids: ['t1', 't2'], current_team: null },
           { id: 'j2', name: 'Demo Judge 2', pin: '1112', round: 1, panel: 'A', team_ids: ['t1'], current_team: null }];
const DB = { teams: T, judges: J, rounds: [{ id: 1, name: 'x', status: 'open', shortlist_n: 3 }, { id: 2, name: 'y', status: 'closed', shortlist_n: 3 }, { id: 3, name: 'z', status: 'closed', shortlist_n: 3 }],
  settings: [{ id: 1, admin_pin: '0000', audience_vote: false, banner: 'b', instruction: 'i' }], scores: [], penalties: [], audience: [] };
vi.mock('../src/supabase', () => ({
  useTable: (t) => [DB[t] || [], () => {}, true],
  sb: { from: (t) => ({ update: (p) => ({ in: (c, v) => { calls.push({ t, p, c, v }); return Promise.resolve({}); }, eq: () => Promise.resolve({}) }) }) },
}));
import Admin from '../src/Admin';

describe('push', () => {
  it('sends team to judges', async () => {
    render(<Admin onLogout={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Push' }));
    const sel = screen.getAllByRole('combobox')[0];
    fireEvent.change(sel, { target: { value: 't1' } });
    const btn = await screen.findByRole('button', { name: /Push to/ });
    console.log('BTN:', btn.textContent, 'disabled=', btn.disabled);
    fireEvent.click(btn);
    console.log('CALLS', JSON.stringify(calls));
    expect(calls.filter(c=>c.t==='judges').length).toBe(1);
  });
});
