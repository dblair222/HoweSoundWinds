const fallbackHistory = [
  { time: "10:00", direction: "NNW", speed: 22, gust: 34, latest: true },
  { time: "09:00", direction: "NW", speed: 18, gust: 31 },
  { time: "08:00", direction: "N", speed: 18, gust: 28 },
  { time: "07:00", direction: "NNW", speed: 20 },
  { time: "06:00", direction: "NNW", speed: 21 },
  { time: "05:00", direction: "NNW", speed: 18 },
  { time: "04:00", direction: "W", speed: 10 },
  { time: "03:00", direction: "NW", speed: 15 },
  { time: "02:00", direction: "WNW", speed: 3 },
  { time: "01:00", direction: "WNW", speed: 18 },
  { time: "00:00", direction: "WNW", speed: 16 },
  { time: "23:00", direction: "WNW", speed: 7 },
  { time: "22:00", direction: "WNW", speed: 8 },
  { time: "21:00", direction: "WSW", speed: 8 },
  { time: "20:00", direction: "SE", speed: 15 },
  { time: "19:00", direction: "ESE", speed: 18 },
  { time: "18:00", direction: "SE", speed: 18 },
  { time: "17:00", direction: "S", speed: 13 },
  { time: "16:00", direction: "SSW", speed: 7 },
  { time: "15:00", direction: "SW", speed: 15 },
  { time: "14:00", direction: "S", speed: 30, gust: 45 },
  { time: "13:00", direction: "S", speed: 26, gust: 35 },
  { time: "12:00", direction: "SW", speed: 9 },
  { time: "11:00", direction: "SSW", speed: 19 },
  { time: "10:00", direction: "S", speed: 32, previousDay: true }
];

const fallbackForecast = [
  { hour: 3, label: "Today", shortLabel: "TODAY", direction: "N", low: 10, high: 20 },
  { hour: 8, label: "Early this evening", shortLabel: "EVE", direction: "S", low: 20, high: 30 },
  { hour: 14, label: "Near midnight", shortLabel: "MIDNIGHT", direction: "S", low: 30, high: 35 },
  { hour: 19, label: "Early Thursday morning", shortLabel: "THU Morning", direction: "S", low: 20, high: 30 },
  { hour: 26, label: "Near noon Thursday", shortLabel: "THU NOON", direction: "S", low: 10, high: 20 }
];

const fallbackExtended = [
  { day: "Friday", text: "North outflow 10–15 knots becoming south inflow 10–20 knots in the afternoon.", periods: [
    { direction: "N", low: 10, high: 15 },
    { direction: "S", timeOfDay: "Afternoon", low: 10, high: 20 }
  ] },
  { day: "Saturday", text: "North outflow 10–20 knots becoming south inflow 10–20 knots.", periods: [
    { direction: "N", timeOfDay: "Morning", low: 10, high: 20 },
    { direction: "S", timeOfDay: "Afternoon", low: 10, high: 20 }
  ] },
  { day: "Sunday", text: "North outflow 10–20 knots becoming south inflow 10–20 knots.", periods: [
    { direction: "N", timeOfDay: "Morning", low: 10, high: 20 },
    { direction: "S", timeOfDay: "Afternoon", low: 10, high: 20 }
  ] }
];

let history = fallbackHistory;
let forecast = fallbackForecast;
let extendedForecast = fallbackExtended;
let unit = "knots";
let points = [];
let forecastRanges = [];
let currentData = null;

const canvas = document.querySelector("#wind-chart");
const context = canvas.getContext("2d");
const tooltip = document.querySelector("#chart-tooltip");
const chartWrap = document.querySelector(".chart-wrap");
const rows = document.querySelector("#history-rows");
const desktopViewButton = document.querySelector("#desktop-view-toggle");
const mobileViewButton = document.querySelector("#mobile-view-toggle");
const dataStatus = document.querySelector("#data-status");

function convert(value) {
  return unit === "kmh" ? value : value / 1.852;
}

function convertKnots(value) {
  return unit === "kmh" ? value * 1.852 : value;
}

function getSpeedUnit() {
  return unit === "kmh" ? "km/h" : "knots";
}

function formatObservedSpeed(value) {
  return `${Math.round(convert(value))} ${getSpeedUnit()}`;
}

function formatExtendedSummary(day) {
  const speedUnit = getSpeedUnit();
  return String(day.text ?? "")
    .replace(/^wind\s+/i, "")
    .replace(/(\d+)\s*(to|[-–—])\s*(\d+)(?:\s*(?:knots?|km\/h))?/gi, (_, low, separator, high) =>
      `${Math.round(convertKnots(Number(low)))} ${separator.trim()} ${Math.round(convertKnots(Number(high)))} ${speedUnit}`);
}

function getGraphHorizon() {
  const extendedStart = getExtendedStartHour();
  if (!extendedForecast.length) return extendedStart;
  let lastHour = extendedStart;
  let lastFullDayBarEnd = -Infinity;
  extendedForecast.forEach((day, dayIndex) => {
    const periods = day.periods || [];
    if (!periods.length) {
      lastHour = Math.max(lastHour, extendedStart + dayIndex * 13);
      return;
    }
    if (periods.length === 1) {
      const dayCenter = getExtendedDayCenterHour(dayIndex);
      lastHour = Math.max(lastHour, dayCenter);
      lastFullDayBarEnd = Math.max(lastFullDayBarEnd, dayCenter + 6.5);
      return;
    }
    periods.forEach((period, periodIndex) => {
      lastHour = Math.max(lastHour, getExtendedHour(dayIndex, periodIndex, period));
    });
  });
  return Math.max(lastHour + 4, lastFullDayBarEnd + 4);
}

function getNearTermHour(hour) {
  return hour > 0 ? hour * 0.65 : hour;
}

function getExtendedStartHour() {
  const forecastEnd = forecast.reduce((end, period) => Math.max(end, period.hour), 26);
  return getNearTermHour(forecastEnd) + 6;
}

function getExtendedDayCenterHour(dayIndex) {
  return getExtendedStartHour() + dayIndex * 13 + 3.5;
}

function getExtendedHour(dayIndex, periodIndex, period) {
  const phase = getExtendedTimeOfDay(period, periodIndex);
  if (phase === "forecast period") return getExtendedStartHour() + dayIndex * 13 + 3.5;
  const phaseOffset = phase === "evening" ? 10 : phase === "afternoon" ? 7 : phase === "morning" ? 0 : periodIndex * 7;
  return getExtendedStartHour() + dayIndex * 13 + phaseOffset;
}

function getExtendedTimeOfDay(period, periodIndex) {
  return (period.timeOfDay || (periodIndex === 0 ? "morning" : periodIndex === 1 ? "afternoon" : ""))
    .toLowerCase();
}

function directionArrow(direction) {
  const arrows = {
    N: "↑", NNE: "↗", NE: "↗", ENE: "↗",
    E: "→", ESE: "↘", SE: "↘", SSE: "↘",
    S: "↓", SSW: "↙", SW: "↙", WSW: "↙",
    W: "←", WNW: "↖", NW: "↖", NNW: "↖"
  };
  return arrows[direction] || "•";
}

function directionColor(direction) {
  if (direction?.startsWith("N")) return "#0065a8";
  if (direction?.startsWith("S")) return "#bd4d00";
  return "#555555";
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, character => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[character]);
}

function formatLocalClock(value, includeMinutes = true) {
  const match = String(value ?? "").match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
  if (!match) return String(value ?? "");
  const sourceHour = Number(match[1]);
  const hour = sourceHour % 12 || 12;
  const suffix = match[3]?.toUpperCase() || (sourceHour >= 12 ? "PM" : "AM");
  return `${hour}${includeMinutes ? `:${match[2]}` : ""} ${suffix}`;
}

function getPreviousDayLabel() {
  const referenceDate = currentData?.checkedAt ? new Date(currentData.checkedAt) : new Date();
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Vancouver",
    year: "numeric",
    month: "numeric",
    day: "numeric"
  }).formatToParts(referenceDate);
  const dateParts = Object.fromEntries(parts.map(part => [part.type, Number(part.value)]));
  const previousDate = new Date(Date.UTC(dateParts.year, dateParts.month - 1, dateParts.day - 1, 12));
  return new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(previousDate);
}

function stripPCT(value) {
  return String(value ?? "").replace(/\s+PCT\b/gi, "").replace(/\s{2,}/g, " ").trim();
}

function formatForecastIssuedAt(value) {
  const months = [
    "january", "february", "march", "april", "may", "june",
    "july", "august", "september", "october", "november", "december"
  ];
  return stripPCT(value).replace(/\b(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\b/, (dateText, day, month, year) => {
    const monthIndex = months.indexOf(month.toLowerCase());
    if (monthIndex < 0) return dateText;
    const date = new Date(Date.UTC(Number(year), monthIndex, Number(day)));
    if (date.getUTCDate() !== Number(day)) return dateText;
    return new Intl.DateTimeFormat("en-US", {
      month: "short", day: "numeric", year: "numeric", timeZone: "UTC"
    }).format(date);
  });
}

function renderTable() {
  rows.innerHTML = history.map((entry, index) => {
    const timeLabel = `${formatLocalClock(entry.time, false)}${index === 0 ? " - Latest" : entry.previousDay ? ` · ${getPreviousDayLabel()}` : ""}`;
    const speed = entry.speed === null ? escapeHtml(entry.windText || "—") : formatObservedSpeed(entry.speed);
    const gust = entry.gust === null || entry.gust === undefined ? "—" : formatObservedSpeed(entry.gust);
    return `<tr class="${index === 0 ? "latest" : ""}">
      <td>${escapeHtml(timeLabel)}</td><td>${escapeHtml(entry.direction)}</td>
      <td>${speed}</td><td>${gust}</td>
    </tr>`;
  }).join("");
}

function renderForecast() {
  const upcoming = forecast.map(period => {
    const direction = period.direction === "N" ? "NORTH · OUTFLOW" : "SOUTH · INFLOW";
    const type = period.direction === "N" ? "north" : "south";
    const speedRange = `${Math.round(convertKnots(period.low))}–${Math.round(convertKnots(period.high))} ${getSpeedUnit()}`;
    const label = /^today$/i.test(period.label)
      ? `Today (${new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "America/Vancouver" }).format(currentData ? new Date(currentData.checkedAt) : new Date())})`
      : period.label;
    return `<article class="forecast-item">
      <div class="forecast-time"><strong>${escapeHtml(label)}</strong></div>
      <div class="forecast-wind ${type}">
        <span class="direction-arrow" aria-hidden="true">${period.direction === "N" ? "↑" : "↓"}</span>
        <div><strong>${direction}</strong>        <span>${speedRange}</span></div>
      </div>
    </article>`;
  }).join("");
  const extended = extendedForecast.map((day, index) => {
    const periods = day.periods || [];
    const rawSummary = formatExtendedSummary(day);
    const summary = rawSummary ? rawSummary[0].toUpperCase() + rawSummary.slice(1) : rawSummary;
    const morning = periods.find((period, index) => getExtendedTimeOfDay(period, index) === "morning") || periods[0];
    const afternoon = periods.find((period, index) => getExtendedTimeOfDay(period, index) === "afternoon") || periods[1];
    const isSwitch = morning && afternoon && morning.direction !== afternoon.direction;
    let directionIcon = '<span class="direction-arrow" aria-hidden="true">↕</span>';

    if (periods.length === 1 && periods[0].point) {
      const direction = periods[0].direction;
      const flow = direction === "N" ? "Northerly outflow" : "Southerly inflow";
      directionIcon = `<span class="direction-arrow variable-point ${direction === "N" ? "north" : "south"}" role="img" aria-label="${flow}"></span>`;
    } else if (isSwitch) {
      const morningFlow = morning.direction === "N" ? "outflow" : "inflow";
      const afternoonFlow = afternoon.direction === "N" ? "outflow" : "inflow";
      directionIcon = `<span class="direction-arrow variable-switch" role="img" aria-label="Morning ${morningFlow}, afternoon ${afternoonFlow}">
        <span class="switch-arrow ${morning.direction === "N" ? "north" : "south"}" aria-hidden="true">${directionArrow(morning.direction)}</span>
        <span class="switch-arrow ${afternoon.direction === "N" ? "north" : "south"}" aria-hidden="true">${directionArrow(afternoon.direction)}</span>
      </span>`;
    } else if (morning) {
      directionIcon = `<span class="direction-arrow variable-single ${morning.direction === "N" ? "north" : "south"}" aria-hidden="true">${directionArrow(morning.direction)}</span>`;
    }

    return `<article class="forecast-item extended">
      <div class="forecast-time"><span>${index === 0 ? "EXTENDED" : ""}</span><strong>${escapeHtml(day.day)}</strong></div>
      <div class="forecast-wind variable">
        ${directionIcon}
        <div><span>${escapeHtml(summary)}</span></div>
      </div>
    </article>`;
  }).join("");
  document.querySelector("#forecast-list").innerHTML = upcoming + extended;
}

function updateWarning() {
  const warning = document.querySelector(".warning");
  warning.hidden = !currentData.forecast.galeWarning;
  document.querySelector("#warning-title").textContent = currentData.forecast.galeWarning
    ? "GALE WARNING IN EFFECT"
    : "MARINE WIND UPDATE";
  const peak = forecast.reduce((best, period) => period.high > best.high ? period : best, forecast[0]);
  if (currentData.forecast.galeWarning) {
    const galeDetails = [];
    const issuedAt = currentData.forecast.galeWarningIssuedAt || currentData.forecast.issuedAt;
    if (issuedAt && !/unavailable/i.test(issuedAt)) {
      const issuedTime = formatForecastIssuedAt(issuedAt).replace(/^Issued\s*/i, "");
      galeDetails.push(`Warning issued ${issuedTime}.`);
    }
    const windRange = currentData.forecast.galeWarningWindRange;
    if (windRange) {
      const low = Math.round(convertKnots(windRange.low));
      const high = Math.round(convertKnots(windRange.high));
      galeDetails.push(`Winds ${low}–${high} ${getSpeedUnit()}.`);
    }
    const peakLow = Math.round(convertKnots(peak.low));
    const peakHigh = Math.round(convertKnots(peak.high));
    galeDetails.push(`Peak: ${peakLow}–${peakHigh} ${getSpeedUnit()} ${peak.direction === "S" ? "from the south" : "from the north"} ${peak.label.toLowerCase()}.`);
    document.querySelector("#warning-message").textContent = galeDetails.join(" ");
  } else {
    document.querySelector("#warning-message").textContent = currentData.forecast.windsText;
  }
}

function drawChart() {
  const rect = chartWrap.getBoundingClientRect();
  const width = Math.max(300, rect.width);
  const height = Math.max(210, rect.height);
  const dpr = window.devicePixelRatio || 1;
  canvas.width = width * dpr;
  canvas.height = height * dpr;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, width, height);

  const pad = { top: 37, right: 24, bottom: 42, left: 45 };
  const plotWidth = width - pad.left - pad.right;
  const plotHeight = height - pad.top - pad.bottom;
  const max = unit === "kmh" ? 70 : 40;
  const y = value => pad.top + plotHeight - (value / max) * plotHeight;
  const horizon = getGraphHorizon();
  const x = hoursFromNow => pad.left + ((hoursFromNow + 24) / (horizon + 24)) * plotWidth;
  forecastRanges = [];
  const labelColor = "#555555";
  const axisY = height - pad.bottom + 12;

  context.font = "11px Arial, sans-serif";
  context.textBaseline = "middle";
  for (let value = 0; value <= max; value += unit === "kmh" ? 20 : 10) {
    const py = y(value);
    context.strokeStyle = "#dddddd";
    context.lineWidth = 1;
    context.beginPath();
    context.moveTo(pad.left, py);
    context.lineTo(width - pad.right, py);
    context.stroke();
    context.fillStyle = labelColor;
    context.textAlign = "right";
    context.fillText(`${value}`, pad.left - 8, py);
  }

  context.fillStyle = labelColor;
  context.textAlign = "center";
  context.textBaseline = "bottom";
  context.font = "9px Arial, sans-serif";
  context.fillText("PAST 24H", x(-12), pad.top - 8);
  context.fillText("NEAR-TERM", x(getNearTermHour(13)), pad.top - 8);
  if (extendedForecast.length) {
    const extendedCenter = getExtendedStartHour() + (extendedForecast.length - 1) * 6.5 + 3.5;
    context.fillText("EXTENDED", x(extendedCenter), pad.top - 8);
  }

  const historyTicks = [
    { hour: -24, label: "24h ago" },
    { hour: -18, label: "18h" },
    { hour: -12, label: "12h" },
    { hour: -6, label: "6h" },
    { hour: 0, label: "NOW" }
  ];
  const peakIndex = forecast.reduce((best, period, index) =>
    period.high > forecast[best].high ? index : best, 0);
  const selectedForecastIndexes = [...new Set([
    0,
    peakIndex,
    forecast.length - 1,
    ...forecast.flatMap((period, index) =>
      /\b(morning|afternoon)\b/i.test(period.label) ? [index] : []
    )
  ])].sort((left, right) => left - right);
  const forecastTicks = selectedForecastIndexes.map(index => {
    const period = forecast[index];
    const timeLabel = period.label.match(/\b(morning|afternoon|evening|midnight|noon)\b/i)?.[1];
    const weekday = period.label.match(/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i)?.[1];
    const dayLabel = weekday
      ? `${weekday[0].toUpperCase()}${weekday.slice(1).toLowerCase()}`
      : (/\btomorrow\b/i.test(period.label) ? "Tomorrow" : "");
    return {
      hour: getNearTermHour(period.hour),
      label: period.shortLabel,
      dayLabel,
      timeLabel: timeLabel?.toUpperCase() || ""
    };
  });
  const extendedTicks = extendedForecast.flatMap((day, dayIndex) => {
    const periods = day.periods || [];
    if (!periods.length) return [{
      hour: getExtendedStartHour() + dayIndex * 13,
      dayLabel: day.day,
      timeLabel: ""
    }];
    if (periods.length === 1) return [{
      hour: getExtendedDayCenterHour(dayIndex),
      dayLabel: day.day,
      timeLabel: ""
    }];
    return periods.map((period, periodIndex) => {
      const time = getExtendedTimeOfDay(period, periodIndex);
      const timeLabel = time === "morning" ? "MORNING"
        : time === "afternoon" ? "AFTERNOON"
          : time === "evening" ? "EVENING" : "";
      return {
        hour: getExtendedHour(dayIndex, periodIndex, period),
        dayLabel: day.day,
        timeLabel
      };
    });
  });
  context.textAlign = "center";
  context.textBaseline = "top";
  context.font = "9px Arial, sans-serif";
  const axisTicks = [...historyTicks, ...forecastTicks, ...extendedTicks];
  const dayLabels = new Map();
  axisTicks.forEach(tick => {
    context.fillStyle = tick.hour === 0 ? "#0065a8" : labelColor;
    if (tick.dayLabel) {
      if (tick.timeLabel) context.fillText(tick.timeLabel, x(tick.hour), axisY - 9);
      else if (tick.label) context.fillText(tick.label, x(tick.hour), axisY);
      const positions = dayLabels.get(tick.dayLabel) || [];
      positions.push(x(tick.hour));
      dayLabels.set(tick.dayLabel, positions);
    } else {
      context.fillText(tick.label, x(tick.hour), axisY);
    }
  });
  dayLabels.forEach((positions, dayLabel) => {
    const center = positions.reduce((sum, position) => sum + position, 0) / positions.length;
    context.fillStyle = labelColor;
    context.fillText(dayLabel, center, axisY + 9);
  });

  const dayCenters = [...dayLabels.values()]
    .map(positions => positions.reduce((sum, position) => sum + position, 0) / positions.length)
    .sort((left, right) => left - right);

  const nowX = x(0);
  context.setLineDash([3, 4]);
  context.strokeStyle = "rgba(0,101,168,.65)";
  context.beginPath();
  context.moveTo(nowX, pad.top);
  context.lineTo(nowX, pad.top + plotHeight);
  context.stroke();
  context.setLineDash([]);

  const drawRange = (period, center, bandWidth, label, title) => {
    const top = y(convertKnots(period.high));
    const bottom = y(convertKnots(period.low));
    const color = period.direction === "N" ? "0,101,168" : "189,77,0";
    forecastRanges.push({
      center,
      top,
      bottom,
      hitRadius: Math.max(14, bandWidth + 8) / 2,
      title,
      low: period.low,
      high: period.high
    });
    context.fillStyle = `rgba(${color},.23)`;
    context.strokeStyle = `rgba(${color},.85)`;
    context.lineWidth = 1;
    context.beginPath();
    context.roundRect(center - bandWidth / 2, top, bandWidth, bottom - top, 4);
    context.fill();
    context.stroke();
    context.beginPath();
    context.moveTo(center - 4, top);
    context.lineTo(center + 4, top);
    context.moveTo(center - 4, bottom);
    context.lineTo(center + 4, bottom);
    context.stroke();
    context.fillStyle = directionColor(period.direction);
    context.font = "9px Arial, sans-serif";
    context.textAlign = "center";
    context.textBaseline = "bottom";
    context.fillText(label, center, top - 3);
  };

  forecast.forEach(period => {
    drawRange(period, x(getNearTermHour(period.hour)), 13, period.direction, period.label);
  });

  extendedForecast.forEach((day, dayIndex) => {
    const periods = day.periods || [];
    const singlePeriodDay = periods.length === 1;
    const dayCenterHour = getExtendedDayCenterHour(dayIndex);
    const dayWidth = x(dayCenterHour + 6.5) - x(dayCenterHour - 6.5);
    periods.forEach((period, periodIndex) => {
      const timeOfDay = getExtendedTimeOfDay(period, periodIndex);
      const title = `${day.day}${timeOfDay ? ` · ${timeOfDay}` : ""}`;
      const center = x(singlePeriodDay
        ? dayCenterHour
        : getExtendedHour(dayIndex, periodIndex, period));
      if (period.point) {
        const pointY = y(convertKnots(period.low));
        const color = directionColor(period.direction);
        const radius = 10;
        forecastRanges.push({
          center,
          top: pointY - radius,
          bottom: pointY + radius,
          hitRadius: singlePeriodDay ? dayWidth / 2 : radius + 5,
          title,
          low: period.low,
          high: period.low,
          point: true
        });
        if (singlePeriodDay) {
          context.beginPath();
          context.moveTo(center - dayWidth / 2, pointY);
          context.lineTo(center + dayWidth / 2, pointY);
          context.strokeStyle = color;
          context.lineWidth = 3;
          context.lineCap = "round";
          context.stroke();
        }
        context.beginPath();
        context.arc(center, pointY, radius, 0, Math.PI * 2);
        context.fillStyle = color;
        context.fill();
        context.strokeStyle = "#ffffff";
        context.lineWidth = 2.5;
        context.stroke();
        return;
      }
      drawRange(period, center, singlePeriodDay ? dayWidth : 11, period.direction, title);
    });
  });

  const chronological = [...history].reverse();
  const historyPoints = chronological
    .map((entry, index) => ({
      x: x(index - (chronological.length - 1)),
      y: entry.speed === null ? null : y(convert(entry.speed)),
      gustY: entry.gust ? y(convert(entry.gust)) : null,
      entry
    }))
    .filter(point => point.y !== null);
  points = historyPoints;

  context.strokeStyle = "rgba(90,90,90,.65)";
  context.lineWidth = 2;
  context.setLineDash([3, 3]);
  historyPoints.forEach(point => {
    if (point.gustY === null) return;
    context.beginPath();
    context.moveTo(point.x, point.y);
    context.lineTo(point.x, point.gustY);
    context.stroke();
  });
  context.setLineDash([]);

  if (historyPoints.length) {
    context.lineWidth = 3;
    context.lineJoin = "round";
    context.lineCap = "round";
    historyPoints.slice(1).forEach((point, index) => {
      const previous = historyPoints[index];
      context.strokeStyle = directionColor(point.entry.direction);
      context.beginPath();
      context.moveTo(previous.x, previous.y);
      context.lineTo(point.x, point.y);
      context.stroke();
    });

    historyPoints.forEach((point, index) => {
      if (index % 4 !== 0 && !point.entry.latest) return;
      context.beginPath();
      context.arc(point.x, point.y, point.entry.latest ? 3.5 : 2, 0, Math.PI * 2);
      context.fillStyle = directionColor(point.entry.direction);
      context.strokeStyle = "#ffffff";
      context.lineWidth = 1;
      context.fill();
      context.stroke();
    });

  }

  context.setLineDash([5, 4]);
  context.strokeStyle = "#b8b8b8";
  context.lineWidth = 1.5;
  for (let index = 1; index < dayCenters.length; index += 1) {
    const boundary = (dayCenters[index - 1] + dayCenters[index]) / 2;
    context.beginPath();
    context.moveTo(boundary, pad.top);
    context.lineTo(boundary, pad.top + plotHeight);
    context.stroke();
  }
  context.setLineDash([]);

  context.fillStyle = labelColor;
  context.textAlign = "left";
  context.textBaseline = "bottom";
  context.font = "10px Arial, sans-serif";
  context.fillText(unit === "kmh" ? "km/h" : "kn", 5, pad.top + 3);
}

function renderData(data) {
  currentData = data;
  history = data.observations.map((entry, index) => ({ ...entry, latest: index === 0 }));
  forecast = data.forecast.periods;
  extendedForecast = data.forecast.extended;

  renderTable();
  renderForecast();
  updateWarning();
  drawChart();

  const issuedAt = formatForecastIssuedAt(data.forecast.issuedAt);
  document.querySelector("#forecast-issued").textContent = `FORECAST: ${issuedAt}`;
  const checkedAt = new Date(data.checkedAt).toLocaleString("en-US", {
    dateStyle: "medium", timeStyle: "short"
  });
  const latestTime = history[0]?.time || "unknown";
  dataStatus.innerHTML = `Updated at ${escapeHtml(checkedAt)}. <a href="https://weather.gc.ca/marine/forecast_e.html?mapID=02&amp;siteID=06400">Forecast</a> ${escapeHtml(issuedAt)}, <a href="https://weather.gc.ca/past_conditions/index_e.html?station=WAS">Observations</a> through ${escapeHtml(formatLocalClock(latestTime))}.`;
  dataStatus.className = "refresh-status success";
}

function validateWindData(data) {
  const forecastData = data?.forecast;
  const validRange = range =>
    range && Number.isFinite(range.low) && Number.isFinite(range.high) && range.low <= range.high;
  if (!Number.isFinite(Date.parse(data?.checkedAt)) ||
      !Array.isArray(data.observations) || !data.observations.length ||
      !Array.isArray(forecastData?.periods) || !forecastData.periods.length ||
      !Array.isArray(forecastData.extended) || typeof forecastData.galeWarning !== "boolean") {
    throw new Error("Wind snapshot is incomplete.");
  }
  if (!data.observations.every(entry =>
    entry && typeof entry.time === "string" && typeof entry.direction === "string" &&
    (entry.speed === null || Number.isFinite(entry.speed)) &&
    (entry.gust == null || Number.isFinite(entry.gust))
  )) {
    throw new Error("Wind snapshot contains invalid observations.");
  }
  if (!forecastData.periods.every(period =>
    validRange(period) && Number.isFinite(period.hour) &&
    typeof period.label === "string" && ["N", "S"].includes(period.direction)
  ) || !forecastData.extended.every(day =>
    day && typeof day.day === "string" && typeof day.text === "string" &&
    Array.isArray(day.periods) && day.periods.every(period =>
      validRange(period) && ["N", "S"].includes(period.direction) &&
      (period.point === undefined || typeof period.point === "boolean")
    )
  )) {
    throw new Error("Wind snapshot contains invalid forecast data.");
  }
}

async function refreshData() {
  dataStatus.textContent = "Loading latest wind snapshot…";
  dataStatus.className = "refresh-status";
  try {
    const response = await fetch(`data/wind.json?updated=${Date.now()}`, { cache: "no-store" });
    const responseText = await response.text();
    let data;
    try {
      if (!responseText.trim()) throw new SyntaxError("empty response");
      data = JSON.parse(responseText);
    } catch {
      const detail = responseText.replace(/\s+/g, " ").trim().slice(0, 160);
      const responseInfo = `${response.status}${response.statusText ? ` ${response.statusText}` : ""}`;
      throw new Error(`Wind snapshot returned ${detail ? `invalid JSON (${responseInfo}): ${detail}` : `an empty response (${responseInfo})`}.`);
    }
    if (!response.ok) throw new Error(data.error || `Snapshot request failed (${response.status}).`);
    validateWindData(data);
    renderData(data);
  } catch (error) {
    dataStatus.textContent = `Snapshot update failed: ${error.message}`;
    dataStatus.className = "refresh-status error";
  }
}

function setUnit(nextUnit) {
  unit = nextUnit;
  tooltip.hidden = true;
  document.querySelectorAll(".unit-button").forEach(button => {
    const active = button.dataset.unit === unit;
    button.classList.toggle("active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  renderTable();
  renderForecast();
  if (currentData) updateWarning();
  drawChart();
}

function setLayout(mobile) {
  document.body.classList.toggle("mobile-view", mobile);
  desktopViewButton.setAttribute("aria-pressed", String(!mobile));
  mobileViewButton.setAttribute("aria-pressed", String(mobile));
  drawChart();
}

function scheduleAutoRefresh() {
  const now = new Date();
  const next = new Date(now);
  const nextMinute = [5, 20, 35, 50].find(minute => minute > now.getMinutes());
  if (nextMinute === undefined) {
    next.setHours(next.getHours() + 1, 5, 0, 0);
  } else {
    next.setMinutes(nextMinute, 0, 0);
  }
  window.setTimeout(() => {
    refreshData();
    scheduleAutoRefresh();
  }, Math.max(0, next.getTime() - now.getTime()));
}

document.querySelectorAll(".unit-button").forEach(button => {
  button.addEventListener("click", () => setUnit(button.dataset.unit));
});
desktopViewButton.addEventListener("click", () => setLayout(false));
mobileViewButton.addEventListener("click", () => setLayout(true));
canvas.addEventListener("mousemove", event => {
  const bounds = canvas.getBoundingClientRect();
  const pointerX = event.clientX - bounds.left;
  const pointerY = event.clientY - bounds.top;
  const forecastRange = forecastRanges.find(range =>
    Math.abs(range.center - pointerX) <= range.hitRadius &&
    pointerY >= range.top - 6 && pointerY <= range.bottom + 6
  );
  if (forecastRange) {
    const low = Math.round(convertKnots(forecastRange.low));
    const speedUnit = unit === "kmh" ? "km/h" : "knots";
    const speedLabel = forecastRange.point
      ? `${low} ${speedUnit}`
      : `${low}–${Math.round(convertKnots(forecastRange.high))} ${speedUnit}`;
    tooltip.innerHTML = `<strong>${escapeHtml(forecastRange.title)}</strong><br>${speedLabel}`;
    tooltip.hidden = false;
    tooltip.style.left = `${Math.min(Math.max(8, pointerX + 12), chartWrap.clientWidth - 150)}px`;
    tooltip.style.top = `${Math.max(4, pointerY - 20)}px`;
    return;
  }
  const closest = points.reduce((best, point) =>
    Math.abs(point.x - pointerX) < Math.abs(best.x - pointerX) ? point : best, points[0]);
  if (!closest || Math.abs(closest.x - pointerX) > 18) {
    tooltip.hidden = true;
    return;
  }
  const entry = closest.entry;
  const speedUnit = getSpeedUnit();
  const speed = Math.round(convert(entry.speed));
  const gust = entry.gust === null || entry.gust === undefined ? null : Math.round(convert(entry.gust));
  const time = formatLocalClock(entry.time, false);
  tooltip.innerHTML = `<strong>${escapeHtml(time)}${entry.previousDay ? " · previous day" : ""}</strong><br>${escapeHtml(entry.direction)} · ${speed} ${speedUnit}${gust === null ? "" : `<br>Gust ${gust} ${speedUnit}`}`;
  tooltip.hidden = false;
  tooltip.style.left = `${Math.min(Math.max(8, closest.x + 12), chartWrap.clientWidth - 150)}px`;
  tooltip.style.top = `${Math.max(4, closest.y - 20)}px`;
});
canvas.addEventListener("mouseleave", () => { tooltip.hidden = true; });

renderTable();
renderForecast();
drawChart();
refreshData();
scheduleAutoRefresh();
