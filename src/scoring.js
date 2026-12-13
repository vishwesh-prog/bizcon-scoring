// Criteria: [key, label, max marks]
const R1_OFF = [
  ['brand', 'Brand identity and message clarity', 25],
  ['creativity', 'Creativity and originality', 25],
  ['audience_fit', 'Target audience fit', 15],
  ['production', 'Production quality', 15],
  ['cta', 'Call to action and recall', 10],
  ['format', 'Time and format compliance', 10],
];
const R1_ON = [
  ['brand', 'Brand identity and message clarity', 25],
  ['creativity', 'Creativity and originality', 25],
  ['audience_fit', 'Target audience fit', 15],
  ['production', 'Production quality and time compliance', 15],
  ['cta', 'Call to action and recall', 10],
];
const R2 = [
  ['problem', 'Problem understanding', 15],
  ['solution', 'Solution quality and feasibility', 25],
  ['innovation', 'Innovation and originality', 15],
  ['spontaneity', 'Spontaneity and thinking under pressure', 15],
  ['data', 'Data, logic and business impact', 15],
  ['slides', 'Slide structure and visual clarity', 10],
  ['qa', 'Q&A handling', 5],
];
const R3 = [
  ['model', 'Business model and revenue', 20],
  ['market', 'Market opportunity and traction', 15],
  ['delivery', 'Pitch delivery and storytelling', 15],
  ['innovation', 'Innovation and differentiation', 15],
  ['team', 'Team and execution capability', 10],
  ['qa', 'Q&A and investor readiness', 15],
  ['ask', 'The ask and use of funds', 10],
];
export const ROUND_NAMES = { 1: 'Brand video', 2: 'Problem-solving pitch', 3: 'Shark Tank pitch' };
export const criteriaFor = (round, audienceOn) => (round === 1 ? (audienceOn ? R1_ON : R1_OFF) : round === 2 ? R2 : R3);
export const marksOf = (pct, max) => Math.round(pct * max) / 100;

// Round 2 z-score: scaled = 50 + 15z (clamped 0-100). Judges with fewer than 3 teams or no spread use raw totals.
const Z_MEAN = 50, Z_SD = 15, MIN_TEAMS = 3;
const r4 = (x) => Math.round(x * 1e4) / 1e4;

export function compute(round, { teams, judges, scores, penalties, audience, aud }, N = 0) {
  const crit = criteriaFor(round, aud);
  const keys = crit.map((c) => c[0]);
  const js = judges.filter((j) => j.round === round);
  const ids = new Set(js.map((j) => j.id));
  const jt = {}; // judge -> team -> criterion -> marks
  scores.forEach((s) => {
    if (!ids.has(s.judge_id) || !keys.includes(s.criterion)) return;
    ((jt[s.judge_id] ??= {})[s.team_id] ??= {})[s.criterion] = +s.marks;
  });
  const scaled = {};
  for (const j in jt) {
    const tot = {};
    for (const t in jt[j]) tot[t] = Object.values(jt[j][t]).reduce((a, b) => a + b, 0);
    const v = Object.values(tot);
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / v.length);
    const useZ = round === 2 && v.length >= MIN_TEAMS && sd > 1e-6;
    scaled[j] = {};
    for (const t in tot) scaled[j][t] = useZ ? Math.min(100, Math.max(0, Z_MEAN + (Z_SD * (tot[t] - m)) / sd)) : tot[t];
  }
  const order = [...crit].sort((a, b) => b[2] - a[2]); // tie-break: heaviest criteria first, stable
  const rows = teams.filter((t) => t.max_round >= round).map((t) => {
    const jids = Object.keys(scaled).filter((j) => scaled[j][t.id] != null);
    const avg = jids.length ? jids.reduce((a, j) => a + scaled[j][t.id], 0) / jids.length : null;
    const per = {};
    keys.forEach((k) => {
      const v = jids.map((j) => jt[j][t.id][k]).filter((x) => x != null);
      per[k] = v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0;
    });
    const pen = round === 1 ? +(penalties[t.id] ?? 0) : 0;
    const au = round === 1 && aud ? +(audience[t.id] ?? 0) : 0;
    return { ...t, judges: jids.length, avg, pen, au, per, pri: t.tie_pri, score: avg == null ? null : Math.max(0, Math.min(100, avg + au - pen)) };
  });
  const cmp = (a, b) => {
    if (a.score == null || b.score == null) return (a.score == null) - (b.score == null);
    let d = r4(b.score) - r4(a.score);
    if (d) return d;
    for (const [k] of order) { d = r4(b.per[k]) - r4(a.per[k]); if (d) return d; }
    return (a.pri ?? 1e9) - (b.pri ?? 1e9);
  };
  rows.sort(cmp);
  rows.forEach((r, i) => { r.rank = r.score == null ? null : i > 0 && cmp(rows[i - 1], r) === 0 ? rows[i - 1].rank : i + 1; });
  rows.forEach((r) => {
    const grp = r.rank == null ? 0 : rows.filter((o) => o.rank === r.rank).length;
    r.tied = grp > 1;
    r.cutTie = r.tied && N > 0 && r.rank <= N && r.rank + grp - 1 > N;
    r.short = r.rank != null && N > 0 && r.rank <= N && !r.cutTie;
  });
  return { rows, crit };
}
