# Howe Sound Wind Brief

The dashboard is a static site. GitHub Actions fetches Environment and Climate
Change Canada data, generates `data/wind.json`, and publishes the page to
GitHub Pages every 15 minutes. The schedule is best-effort, so updates may be
delayed; the page also reloads the snapshot every 15 minutes while open.

## GitHub Pages setup

1. Push this project to GitHub. The workflow's push trigger assumes the default
   branch is `main`; change the branch in `.github/workflows/publish-static.yml`
   if yours is named differently.
2. In the repository, open **Settings → Pages** and set the build and
   deployment source to **GitHub Actions**.
3. Run **Publish static wind snapshot** once from the Actions tab, or push a
   commit to the default branch. Scheduled deployments then continue
   automatically.

The scheduled workflow builds the snapshot during its run; it does not commit
the generated data back to the repository. The site's last successful source
check is shown on the page.

## Local preview

From the project directory, run:

```sh
python3 scripts/update_snapshot.py
python3 -m http.server 8000
```

Then open `http://localhost:8000`. The first command fetches a fresh snapshot;
the local static file server only serves the site and does not fetch data.
