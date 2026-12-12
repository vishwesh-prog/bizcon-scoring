# BizCon 2026 Scoring System

React + Vite UI on Vercel, Supabase for data, PINs and live updates.

## Setup
1. Supabase: project `bizcon-scoring` is already created and migrated (`supabase/schema.sql` is the same schema).
2. Copy `.env.example` to `.env` (it already holds the project URL and publishable key).
3. `npm install && npm run dev` to test locally.
4. Vercel: import the project, add the same two env vars, deploy.
5. First login: admin PIN is `0000`. Change it in Admin > Rounds.

## Decisions built in
- Round 2: per-judge z-score, scaled 50 + 15z (0-100), averaged across the panel's judges. A judge with fewer than 3 teams or identical totals uses raw totals. Tune `Z_MEAN`, `Z_SD`, `MIN_TEAMS` in `src/scoring.js`.
- Tie-break: heaviest criteria first, listed order for equal weights. Still tied: row shows "Tied"; type an order number to decide.
- Carry-over: admin presses "Move shortlist to Round N" in Results.
- Penalty: typed by admin (button applies 5). Audience vote: typed by admin per team until the reel platform exists.
- PINs are stored readable. RLS is off (PIN-only access), so treat the anon key as semi-private.

## Workflow
See `docs/WORKFLOW.md`. Teams are pushed to **panels**, not individual judges. Fresh installs: run `supabase/schema.sql`.
