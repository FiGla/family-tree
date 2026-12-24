# Family Photo Book (V1 starter)
`/api` Supabase SQL, `/web` React app, `/phone` Capacitor wrapper.

## Setup
1. New Supabase project: run `api/migrations` in order.
2. `bash scripts/create-repo.sh`
3. Repo Settings > Secrets and variables > Actions > Variables: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (the anon key only, never the service key).
4. Settings > Pages > Source: GitHub Actions. Re-run the workflow.
5. Supabase Auth > URL configuration: set the Pages address as the site URL.

Pages from a private repo needs GitHub Pro, Team or Enterprise, and the site itself is public (data stays behind sign-in).

## Not built yet
Face detection and cropping, photo book page browsing, invitations, deletion, R2 storage (images use Supabase Storage for now), automated tests, backups.
