# Howe Sound Winds

[View the live site](https://dblair222.github.io/HoweSoundWinds/).

The dashboard is a static site. GitHub Actions fetches Environment and Climate
Change Canada data, commits the generated `data/wind.json` to the branch, and
publishes the page to GitHub Pages every 15 minutes. Fetch and deployment steps
each get up to three attempts. GitHub's schedule is best-effort, however, so a
scheduled run may be delayed or skipped. The page also reloads the snapshot
every 15 minutes while open.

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

The workflow needs `contents: write` permission to commit snapshots. The site's
last successful source check is shown on the page.

## Refreshing the data

### On GitHub Pages

To publish a fresh snapshot immediately, open the repository's **Actions** tab,
select **Publish static wind snapshot**, choose **Run workflow**, and confirm
the default branch. The workflow fetches current source data, commits
`data/wind.json` to that branch, and deploys the updated page.

### In the code or local copy

From the project directory, run:

```sh
python3 scripts/update_snapshot.py
```

This fetches the latest source data and writes it to `data/wind.json` in your
working copy. Commit and push that file if you want to save a locally generated
snapshot in the repository. To view it locally, start the static server as
described below.

## Forecast labeling workbench

Open [the workbench](https://dblair222.github.io/HoweSoundWinds/admin.html) to
edit forecast mappings and choose the day and time slots they describe; the plot
updates with each change. To link a range to exact source wording, choose
**Choose wording** on its phrase card and select the matching words in the
displayed source forecast. Then label the actual forecast by day, time slot, and
wind-speed category. Draft phrase mappings and labels stay in the current
browser; use **Export training JSON** to save examples, and **Import JSON** to
continue a previous set. The page is static and public: it has no login, does
not write to a server, and does not automatically train or change the parser.
Commit exported JSON to the repository if you want to keep the labeled examples
with the project.

## Local preview

From the project directory, run:

```sh
python3 scripts/update_snapshot.py
python3 -m http.server 8000
```

Then open `http://localhost:8000`. The first command fetches a fresh snapshot;
the local static file server only serves the site and does not fetch data.
