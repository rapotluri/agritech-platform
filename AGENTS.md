# agritech-platform

## Project layout

- `frontend/`: Next.js 14 (App Router), TypeScript, Tailwind, shadcn/ui, Supabase auth. Reuse existing components in `frontend/components/ui`.
- `backend/`: FastAPI with Celery and Redis. Run backend commands from inside `backend/`, because data and credential paths are relative to the working directory.
- Weather downloads, premium calculations, InsureSmart optimization, and claims evaluation run as Celery tasks in `backend/celery_worker.py`.
- Restart the Celery worker after changing backend code. It does not auto-reload.
- Use exact file name casing in paths and imports. Linux is case-sensitive.
- Keep the frontend on port 3000. The backend CORS settings in `backend/utils/settings.py` only allow `http://localhost:3000` for local use.

## Cursor Cloud specific instructions

### Running the app

- `.cursor/cloud/start.sh` starts Redis and writes the Earth Engine credentials. The Backend, Celery, and Frontend services run in tmux terminals.
- Use `.venv/bin/python` for Python.
- If dependencies changed, rerun `bash .cursor/cloud/install.sh` from the repo root. To upgrade a pinned Python package, update `.cursor/cloud/constraints.txt` too.
- Open the app at `http://localhost:3000` (not `127.0.0.1`). Sign in at `/sign-in` with the values of `$TEST_USER_EMAIL` and `$TEST_USER_PASSWORD`.
- `backend/utils/gee_utils_local.py` hides initialization errors. If Earth Engine calls fail, check that `backend/api/g_credentials.json` exists and that `ENV=LOCAL`.

### Verification

- For frontend changes, run `npm run lint` and `npx tsc --noEmit` in `frontend/`.
- For any UI change, test the flow in the browser and attach screenshots and a short video.
- Keep Earth Engine tests small: one location and a short date range.

### Data and safety

- The Supabase database is shared with the deployed app. Only create, edit, or delete records in the test user's organization.
- Do not change the database schema, policies, or auth settings. Put the proposed SQL in the PR description instead.
- This repository is public. Keep credentials and real customer data out of commits, PRs, and screenshots.

### Git

- Commit to your working branch, push it, and open a PR against `main`.
- Never push to `main` and never merge a PR.
