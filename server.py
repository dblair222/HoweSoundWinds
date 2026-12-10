#!/usr/bin/env python3
"""Serve the wind dashboard and refresh its Environment Canada source data."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import http.client
import html
import json
from pathlib import Path
import re
import urllib.error
import urllib.request


FORECAST_URL = "https://weather.gc.ca/marine/forecast_e.html?mapID=02&siteID=06400"
OBSERVATIONS_URL = "https://weather.gc.ca/past_conditions/index_e.html?station=was"
BASE_DIR = Path(__file__).resolve().parent
WIND_RANGE_PATTERN = re.compile(
    r"\b(?P<direction>northerly outflow|southerly inflow)\s+"
    r"(?P<low>\d+)\s+to\s+(?P<high>\d+)(?:\s+knots)?\b",
    re.I,
)


def fetch_page(url):
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": "HoweSoundWindBrief/1.0",
            "Cache-Control": "no-cache",
            "Pragma": "no-cache",
        },
    )
    with urllib.request.urlopen(request, timeout=20) as response:
        body = response.read().decode(response.headers.get_content_charset() or "utf-8")
        return body, response.headers.get("Date")


def clean_text(value):
    return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]*>", " ", value))).strip()


def class_contents(fragment, class_name):
    pattern = rf'<[^>]*class=["\'][^"\']*\b{re.escape(class_name)}\b[^"\']*["\'][^>]*>(.*?)</[^>]+>'
    return [clean_text(item) for item in re.findall(pattern, fragment, re.I | re.S)]


def parse_extended_ranges(wind_text):
    extended_wind_pattern = re.compile(
        r"\b(?P<direction>northerly outflow|southerly inflow)\s+"
        r"(?P<low>\d+)(?:\s+to\s+(?P<high>\d+))?(?:\s+knots)?\b",
        re.I,
    )
    matches = list(extended_wind_pattern.finditer(wind_text))
    periods = []
    for index, match in enumerate(matches):
        direction_text = match.group("direction").lower()
        is_north = direction_text.startswith("northerly")
        next_start = matches[index + 1].start() if index + 1 < len(matches) else len(wind_text)
        following_text = wind_text[match.end():next_start]
        preceding_text = wind_text[matches[index - 1].end():match.start()] if index else ""
        light_wind = re.search(
            r"\b(?:diminishing|easing|dropping|falling|becoming)\s+to\s+light\b",
            following_text,
            re.I,
        )
        late_in_day = re.search(r"\blate in the day\b", following_text, re.I)
        explicit_time = re.search(
            r"\b(midnight|morning|noon|afternoon|evening|tonight|night)\b",
            following_text,
            re.I,
        )
        if explicit_time:
            time_of_day = explicit_time.group(1).capitalize()
            if time_of_day in {"Night", "Tonight"}:
                time_of_day = "Evening"
        elif late_in_day and not light_wind:
            time_of_day = "Evening"
        elif light_wind and late_in_day:
            time_of_day = "Morning"
        elif len(matches) == 1:
            time_of_day = "Forecast period"
        elif index == 0:
            time_of_day = "Morning"
        elif re.search(r"\bbecoming\b", preceding_text, re.I):
            time_of_day = "Afternoon"
        else:
            time_of_day = "Forecast period"
        periods.append({
            "direction": "N" if is_north else "S",
            "timeOfDay": time_of_day,
            "low": int(match.group("low")),
            "high": int(match.group("high") or match.group("low")),
            "point": match.group("high") is None,
        })
        if light_wind:
            light_time = "Evening" if late_in_day else "Forecast period"
            periods.append({
                "direction": "N" if is_north else "S",
                "timeOfDay": light_time,
                "low": 0,
                "high": 2,
                "point": False,
            })
    return periods


def parse_wind_periods(wind_text):
    matches = list(WIND_RANGE_PATTERN.finditer(wind_text))
    periods = []
    for index, match in enumerate(matches):
        direction_text = match.group("direction").lower()
        following_text = wind_text[match.end():matches[index + 1].start()] if index + 1 < len(matches) else wind_text[match.end():]
        phrase_match = None if index == 0 else re.search(
            r"\b(early\s+(?:this\s+)?(?:evening|morning)|near\s+(?:midnight|noon)(?:\s+[a-z]+)?|"
            r"(?:this\s+)?evening|(?:early\s+)?[a-z]+\s+morning)\b",
            following_text,
            re.I,
        )
        label = phrase_match.group(1).strip() if phrase_match else ("Today" if index == 0 else "Forecast period")
        label = label[0].upper() + label[1:]
        weekday = re.search(r"\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b", label, re.I)
        if weekday:
            label = re.sub(
                rf"\b{weekday.group(1)}\b",
                weekday.group(1).capitalize(),
                label,
                count=1,
                flags=re.I,
            )
        phrase = label.lower()
        if "evening" in phrase:
            hour = 8
            short_label = "EVE"
        elif "midnight" in phrase:
            hour = 14
            short_label = "MIDNIGHT"
        elif "noon" in phrase:
            hour = 26
            short_label = f"{weekday.group(1)[:3].upper()} NOON" if weekday else "NOON"
        elif "morning" in phrase:
            hour = 19
            short_label = f"{weekday.group(1)[:3].upper()} Morning" if weekday else "Morning"
        else:
            hour = 3 + index * 4
            short_label = "TODAY"
        periods.append({
            "hour": hour,
            "label": label,
            "shortLabel": short_label,
            "direction": "N" if direction_text.startswith("northerly") else "S",
            "low": int(match.group("low")),
            "high": int(match.group("high")),
        })
    if not periods:
        raise ValueError("The marine forecast did not contain recognizable wind ranges.")
    return periods


def parse_gale_warning(page):
    warnings_section = re.search(
        r'<details\b[^>]*\bid=["\']warnings["\'][^>]*>(.*?)</details>',
        page,
        re.I | re.S,
    )
    if not warnings_section:
        return {}

    section = warnings_section.group(1)
    gale_heading = next(
        (
            heading
            for heading in re.finditer(r"<h3\b[^>]*>(.*?)</h3>", section, re.I | re.S)
            if re.search(r"gale warning in effect", clean_text(heading.group(1)), re.I)
        ),
        None,
    )
    if not gale_heading:
        return {}

    details = section[gale_heading.end():]
    next_heading = re.search(r"<h3\b", details, re.I)
    if next_heading:
        details = details[:next_heading.start()]

    issued = class_contents(details, "issuedTime")
    warning_text = clean_text(details)
    wind_range = re.search(r"\bforce winds of\s+(\d+)\s+to\s+(\d+)\s+knots\b", warning_text, re.I)
    return {
        "issuedAt": issued[0] if issued else None,
        "windRange": {
            "low": int(wind_range.group(1)),
            "high": int(wind_range.group(2)),
        } if wind_range else None,
    }


def parse_forecast(page):
    wind_heading = re.search(r"<h2\b[^>]*>\s*Winds\s*</h2>", page, re.I)
    if not wind_heading:
        raise ValueError("Could not find the Winds section in the marine forecast.")
    next_heading = re.search(r"<h2\b", page[wind_heading.end():], re.I)
    wind_section_end = wind_heading.end() + next_heading.start() if next_heading else len(page)
    wind_section = page[wind_heading.end():wind_section_end]
    wind_summaries = class_contents(wind_section, "textSummary")
    if not wind_summaries:
        raise ValueError("Could not read the Winds summary from the marine forecast.")

    extended_heading = re.search(r"<h2\b[^>]*>\s*Extended Forecast\s*</h2>", page, re.I)
    extended_section = ""
    if extended_heading:
        extended_end = re.search(r"<h2\b", page[extended_heading.end():], re.I)
        end = extended_heading.end() + extended_end.start() if extended_end else len(page)
        extended_section = page[extended_heading.end():end]
    day_pattern = re.compile(
        r'<span[^>]*class=["\'][^"\']*\bef-date\b[^"\']*["\'][^>]*>(.*?)</span>\s*'
        r'<span[^>]*class=["\'][^"\']*\btextSummary\b[^"\']*["\'][^>]*>(.*?)</span>',
        re.I | re.S,
    )
    extended = []
    for day, raw_summary in day_pattern.findall(extended_section):
        summary = clean_text(raw_summary)
        extended.append({
            "day": clean_text(day),
            "text": summary,
            "periods": parse_extended_ranges(summary),
        })
    issued = class_contents(wind_section, "text-info")
    wind_text = wind_summaries[0]
    gale_warning = parse_gale_warning(page)
    return {
        "windsText": wind_text,
        "issuedAt": issued[0] if issued else "Issue time unavailable",
        "galeWarning": bool(re.search(r"gale warning in effect", wind_section, re.I) or gale_warning),
        "galeWarningIssuedAt": gale_warning.get("issuedAt"),
        "galeWarningWindRange": gale_warning.get("windRange"),
        "periods": parse_wind_periods(wind_text),
        "extended": extended,
    }


class ObservationTableParser(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.in_table = False
        self.row = None
        self.cell_header = None
        self.cell_parts = []
        self.rows = []

    def handle_starttag(self, tag, attrs):
        attributes = dict(attrs)
        if tag == "table" and attributes.get("id") == "past24Table":
            self.in_table = True
        elif self.in_table and tag == "tr":
            self.row = {}
        elif self.in_table and self.row is not None and tag == "td":
            header = attributes.get("headers", "")
            if header in {"header1", "header4m"}:
                self.cell_header = header
                self.cell_parts = []

    def handle_data(self, data):
        if self.cell_header:
            self.cell_parts.append(data)

    def handle_endtag(self, tag):
        if self.in_table and tag == "td" and self.cell_header:
            self.row[self.cell_header] = " ".join(self.cell_parts)
            self.cell_header = None
            self.cell_parts = []
        elif self.in_table and tag == "tr" and self.row is not None:
            if "header1" in self.row and "header4m" in self.row:
                self.rows.append(self.row)
            self.row = None
        elif tag == "table" and self.in_table:
            self.in_table = False


def parse_observations(page):
    parser = ObservationTableParser()
    parser.feed(page)
    observations = []
    previous_hour = None
    for row in parser.rows:
        time = clean_text(row["header1"])
        wind_text = clean_text(row["header4m"])
        time_match = re.match(r"(\d{1,2}):(\d{2})", time)
        if not time_match:
            continue
        hour = int(time_match.group(1))
        if previous_hour is not None and hour > previous_hour:
            previous_day = True
        else:
            previous_day = False
        previous_hour = hour
        wind_match = re.match(r"([A-Z]{1,3})\s+(\d+)(?:\s+gusts\s+(\d+))?", wind_text)
        observations.append({
            "time": time,
            "direction": wind_match.group(1) if wind_match else "—",
            "speed": int(wind_match.group(2)) if wind_match else None,
            "gust": int(wind_match.group(3)) if wind_match and wind_match.group(3) else None,
            "windText": wind_text,
            "previousDay": previous_day,
        })
    if not observations:
        raise ValueError("Could not read wind observations from the Past 24 Hour Conditions table.")
    return observations


def load_wind_data():
    with ThreadPoolExecutor(max_workers=2) as executor:
        forecast_future = executor.submit(fetch_page, FORECAST_URL)
        observations_future = executor.submit(fetch_page, OBSERVATIONS_URL)
        forecast_page, forecast_http_date = forecast_future.result()
        observations_page, observations_http_date = observations_future.result()
    return {
        "checkedAt": datetime.now(timezone.utc).isoformat(),
        "forecastHttpDate": forecast_http_date,
        "observationsHttpDate": observations_http_date,
        "forecast": parse_forecast(forecast_page),
        "observations": parse_observations(observations_page),
    }


class WindBriefHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(BASE_DIR), **kwargs)

    def do_GET(self):
        if self.path.split("?", 1)[0] != "/api/wind":
            return super().do_GET()
        try:
            payload = json.dumps(load_wind_data()).encode("utf-8")
        except (
            urllib.error.URLError,
            http.client.HTTPException,
            OSError,
            TimeoutError,
            ValueError,
            UnicodeDecodeError,
        ) as error:
            payload = json.dumps({"error": str(error)}).encode("utf-8")
            self.send_response(502)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)


if __name__ == "__main__":
    from os import environ

    port = int(environ.get("PORT", "8000"))
    server = ThreadingHTTPServer(("127.0.0.1", port), WindBriefHandler)
    print(f"Howe Sound Wind Brief available at http://127.0.0.1:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopping wind brief server.")
        server.server_close()
