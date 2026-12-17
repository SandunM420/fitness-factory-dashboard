# Manual Namecheap production deployment

The GitHub Actions workflow at `.github/workflows/deploy-namecheap.yml` has no
push or pull-request trigger. It runs only when a person starts it from GitHub
Actions on `main` and chooses `deploy` in the confirmation field.

## One-time GitHub settings

In the repository's **Settings → Secrets and variables → Actions**, add:

Repository secrets:

- `NAMECHEAP_FTP_HOST` — Namecheap FTPS hostname
- `NAMECHEAP_FTP_USERNAME` — FTP account username
- `NAMECHEAP_FTP_PASSWORD` — FTP account password

Repository variable:

- `NAMECHEAP_FTP_REMOTE_DIR` — absolute FTP path to the existing cPanel Node.js
  application root, ending in `/` (the directory that contains `api/`, `dist/`,
  `package.json`, and `tmp/`).

Enter the password directly in GitHub's secret form; never commit it to this
repository. The deploy uses explicit FTPS on port 21.

## What a run does

1. Builds the Vite storefront from `storefront/`.
2. Assembles a clean runtime package with the Express API and production
   dependencies.
3. Uploads the package without deleting remote files.
4. Uploads `tmp/restart.txt` only after the application files, asking Passenger
   to restart the app after a complete upload.

The workflow does not run on ordinary Git pushes. A manual run succeeds only
after the FTP secrets and application-root variable above are configured.
