# Manual Namecheap production deployment

The GitHub Actions workflow at `.github/workflows/deploy-namecheap.yml` has no
push or pull-request trigger. It runs only when a person starts it from GitHub
Actions on `main` and chooses `deploy` in the confirmation field.

## One-time GitHub settings

In the repository's **Settings → Environments → FTP_USERNAME**, configure these
environment secrets:

- `FTP_SERVER` — Namecheap FTPS hostname
- `FTP_USERNAME` — FTP account username
- `FTP_PASSWORD` — FTP account password
- `FTP_SERVER_DIR` — absolute FTP path to the existing cPanel Node.js
  application root, ending in `/` (the directory that contains `api/`,
  `dist/`, `package.json`, and `tmp/`).

Enter the password directly in GitHub's secret form; never commit it to this
repository. The deploy uses explicit FTPS on port 21.

## What a run does

1. Builds the admin and storefront via `npm run build --prefix web`.
2. Assembles a clean runtime package with the Express API and production
   dependencies.
3. Uploads the package without deleting remote files.
4. Uploads a unique `tmp/restart.txt` only after the application files, asking
   Passenger to restart the app after every complete upload, including reruns.
5. Compares the public admin HTML, JavaScript bundle and logo with the exact
   release bytes. A successful upload alone does not pass this verification.

The workflow does not run on ordinary Git pushes. A manual run succeeds only
after the four FTP environment secrets above are configured with valid values.
