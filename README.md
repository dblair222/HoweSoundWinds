# Howe Sound Winds

[View the live site](https://dblair222.github.io/HoweSoundWinds/).

The dashboard is a static site. GitHub Actions fetches Environment and Climate
Change Canada data, commits the generated `data/wind.json` to the branch, and
publishes the page to GitHub Pages every 15 minutes. Fetch and deployment steps
each get up to three attempts. If the branch advances during a snapshot push,
the workflow refreshes from the latest branch and retries up to three times.
GitHub's schedule is best-effort, however, so a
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
updates with each change. Drag a plotted range horizontally to move it to a
different time slot, or focus it and use the left and right arrow keys. The
corresponding source outline is highlighted and moved placements are bold.
The plot shows one forecast per time slot, preferring explicit time wording and
then the earlier phrase. Moving a forecast into an occupied slot replaces it.
Untimed "diminishing to" and "increasing to" transitions are estimated in the
next available slot on the preceding forecast's day; explicit timing takes
precedence. If no later slot exists that day, the transition is left unplotted.
An explicitly timed transition continues through the remaining same-day slots
unless another forecast change follows.
Drag either edge of a dashed source outline to change its paired wording, or
focus an edge and use the left and right arrow keys. An incomplete pairing is
not plotted until it includes a time, wind direction, and speed.
Moving a range does not change its wind speeds. Draft changes stay in the
current browser. The page is static and public: it has no login, does not write
to a server, and does not automatically train or change the parser.

## Local preview

From the project directory, optionally fetch a fresh data snapshot:

```sh
python3 scripts/update_snapshot.py
```

Then start the local web server:

```sh
python3 -m http.server 8000
```

The snapshot command contacts the forecast source. If it fails, you can still
preview using the checked-in snapshot. The web server only serves the site; it
does not fetch data.

On your computer, open the dashboard at <http://localhost:8000/> or the admin
page at <http://localhost:8000/admin.html>.

In Codespaces, open the **Ports** tab in VS Code, find port **8000**, and click
**Open in Browser**. Use that forwarded URL for the dashboard; append
`/admin.html` to open the admin page. If port 8000 is not listed, forward port
8000 from the Ports tab first.
