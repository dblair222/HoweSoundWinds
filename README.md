# Howe Sound Winds

[View the live site](https://dblair222.github.io/HoweSoundWinds/).

The dashboard is a static site. GitHub Actions fetches Environment and Climate
Change Canada data, generates `data/wind.json`, and publishes the page to
GitHub Pages every 15 minutes. The schedule is best-effort, so updates may be
delayed; the page also reloads the snapshot every 15 minutes while open.

## Official data sources

This is an unofficial, vibe-coded presentation and may contain errors,
misinterpret data, or be out of date. Use the Government of Canada sources
below for authoritative forecasts and observations:

- [Environment and Climate Change Canada marine forecast for Howe Sound](https://weather.gc.ca/marine/forecast_e.html?mapID=02&siteID=06400)
- [Environment and Climate Change Canada past observations for PAM Rocks](https://weather.gc.ca/past_conditions/index_e.html?station=WAS)

## GitHub Pages setup

1. Push this project to GitHub. The **Publish static wind snapshot** workflow's
   push trigger assumes the default branch is `main`; change its branch trigger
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
