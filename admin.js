"use strict";

const TIME_SLOTS = [
  { id: "midnight", label: "Midnight", shortLabel: "Midnight" },
  { id: "morning", label: "Morning", shortLabel: "Morning" },
  { id: "noon", label: "Noon", shortLabel: "Noon" },
  { id: "afternoon", label: "Afternoon", shortLabel: "Afternoon" },
  { id: "evening", label: "Evening", shortLabel: "Evening" }
];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december"
];
const STORAGE_PREFIX = "howesound-wind-label-draft:";
const SVG_NS = "http://www.w3.org/2000/svg";
const TIME_PHRASE_PATTERN = /\b(?:early\s+(?:this\s+)?(?:morning|afternoon|evening)|late\s+(?:(?:this\s+)?(?:morning|afternoon|evening)|overnight)|(?:this\s+)?(?:morning|afternoon|evening)|(?:near|around)\s+(?:midnight|noon)|overnight|tonight|midnight|noon|today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/gi;

const issueTime = document.querySelector("#issue-time");
const sourceText = document.querySelector("#source-text");
const sourceSelectionStatus = document.querySelector("#source-selection-status");
const modelPlot = document.querySelector("#model-plot");
const phraseMappings = document.querySelector("#phrase-mappings");
const labelGrids = document.querySelector("#label-grids");
const trainingStatus = document.querySelector("#training-status");
const exportButton = document.querySelector("#export-training");
const importInput = document.querySelector("#import-training");

let sourceData = null;
let issueDate = null;
let sampleId = "";
let phraseAnnotations = [];
let predictions = [];
let days = [];
let categories = [];
let actualLabels = {};
let importedSamples = [];
let selectingAnnotationId = null;

function setStatus(message, kind = "") {
  trainingStatus.textContent = message;
  trainingStatus.className = `refresh-status${kind ? ` ${kind}` : ""}`;
}

function createSvgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
  return element;
}

function issueDateFrom(data) {
  const text = String(data.forecast?.issuedAt ?? "");
  const match = text.match(/\b(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})\b/);
  if (match) {
    const monthIndex = MONTHS.indexOf(match[2].toLowerCase());
    if (monthIndex >= 0) {
      const parsed = new Date(Date.UTC(Number(match[3]), monthIndex, Number(match[1]), 12));
      if (parsed.getUTCDate() === Number(match[1])) return parsed;
    }
  }

  const checkedAt = new Date(data.checkedAt);
  if (!Number.isFinite(checkedAt.getTime())) throw new Error("The snapshot has no valid forecast issue date.");
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/Vancouver",
    year: "numeric",
    month: "numeric",
    day: "numeric"
  }).formatToParts(checkedAt);
  const values = Object.fromEntries(parts.map(part => [part.type, Number(part.value)]));
  return new Date(Date.UTC(values.year, values.month - 1, values.day, 12));
}

function dayOffsetFor(text) {
  const weekday = String(text).match(/\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i)?.[1];
  if (weekday) {
    const currentDay = issueDate.getUTCDay();
    const targetDay = WEEKDAYS.findIndex(day => day.toLowerCase() === weekday.toLowerCase());
    return (targetDay - currentDay + 7) % 7;
  }
  if (/\btomorrow\b/i.test(text)) return 1;
  return 0;
}

function issueTimeSlot(issuedAt) {
  const match = String(issuedAt ?? "").match(/\b(\d{1,2}):\d{2}\s*(AM|PM)\b/i);
  if (!match) return "morning";
  const sourceHour = Number(match[1]) % 12;
  const hour = match[2].toUpperCase() === "PM" ? sourceHour + 12 : sourceHour;
  if (hour < 5) return "midnight";
  if (hour < 12) return "morning";
  if (hour === 12) return "noon";
  if (hour < 17) return "afternoon";
  return "evening";
}

function placementsFor(text, defaultSlot) {
  const phrase = String(text);
  const baseDay = dayOffsetFor(phrase);
  const placements = [];
  const add = (dayOffset, slotId) => placements.push({ dayOffset, slotId });
  const hasWeekday = /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.test(phrase);
  const hasToday = /\btoday\b/i.test(phrase);

  if (/\btonight\b/i.test(phrase)) {
    add(baseDay, "evening");
    add(baseDay + 1, "midnight");
  }
  if (/\b(?:overnight|near midnight|midnight)\b/i.test(phrase)) {
    add(baseDay + 1, "midnight");
  }
  if (/\bmorning\b/i.test(phrase)) add(baseDay, "morning");
  if (/\bnoon\b/i.test(phrase)) add(baseDay, "noon");
  if (/\bafternoon\b/i.test(phrase)) add(baseDay, "afternoon");
  if (/\bevening\b/i.test(phrase)) add(baseDay, "evening");

  if (hasToday && /\bevening\b/i.test(phrase) &&
      !/\b(?:morning|noon|afternoon)\b/i.test(phrase)) {
    add(baseDay, "noon");
    add(baseDay, "afternoon");
  }
  if (!placements.length) {
    const daySlots = hasWeekday
      ? TIME_SLOTS
      : hasToday
        ? TIME_SLOTS.filter(slot => slot.id === defaultSlot)
        : TIME_SLOTS;
    daySlots.forEach(slot => add(baseDay, slot.id));
  }

  return [...new Map(placements.map(placement => [
    `${placement.dayOffset}:${placement.slotId}`,
    placement
  ])).values()].sort((left, right) =>
    left.dayOffset - right.dayOffset ||
    TIME_SLOTS.findIndex(slot => slot.id === left.slotId) -
      TIME_SLOTS.findIndex(slot => slot.id === right.slotId)
  );
}

function extractTimePhrase(text, fallback) {
  const pattern = new RegExp(TIME_PHRASE_PATTERN.source, TIME_PHRASE_PATTERN.flags);
  const phrases = [...String(text).matchAll(pattern)].map(match => match[0]);
  const unique = [...new Map(phrases.map(phrase => [phrase.toLowerCase(), phrase])).values()];
  return unique.join(" + ") || String(fallback || "Forecast period");
}

function groupPlacements(placements) {
  const targets = new Map();
  placements.forEach(({ dayOffset, slotId }) => {
    if (!targets.has(dayOffset)) targets.set(dayOffset, []);
    const slots = targets.get(dayOffset);
    if (!slots.includes(slotId)) slots.push(slotId);
  });
  return [...targets.entries()]
    .sort(([left], [right]) => left - right)
    .map(([dayOffset, slots]) => ({
      dayOffset,
      slots: slots.sort((left, right) =>
        TIME_SLOTS.findIndex(slot => slot.id === left) -
        TIME_SLOTS.findIndex(slot => slot.id === right)
      )
    }));
}

function makePhraseAnnotation(id, range, text, fallback, defaultSlot) {
  const phrase = extractTimePhrase(text, fallback);
  return {
    id,
    phrase,
    sourceText: String(text).trim(),
    low: range.low,
    high: range.high,
    direction: range.direction,
    targets: groupPlacements(placementsFor(`${text} ${fallback ?? ""}`, defaultSlot))
  };
}

function buildPhraseAnnotations(forecast) {
  const annotations = [];
  const source = String(forecast.windsText ?? "");
  const defaultSlot = issueTimeSlot(forecast.issuedAt);
  const rangePattern = /\b(northerly outflow|southerly inflow)\s+(\d+)\s+to\s+(\d+)(?:\s+knots)?\b/gi;
  const matches = [...source.matchAll(rangePattern)];

  forecast.periods.forEach((period, index) => {
    const match = matches[index];
    const segment = match
      ? source.slice(match.index, matches[index + 1]?.index ?? source.length).split(/[.!?]/, 1)[0]
      : String(period.label ?? "");
    const phraseSource = `${segment} ${period.label ?? ""}`.trim();
    annotations.push(makePhraseAnnotation(
      `near-term-${index}`,
      period,
      phraseSource,
      period.label,
      defaultSlot
    ));
  });

  (forecast.extended ?? []).forEach((day, dayIndex) => {
    (day.periods ?? []).forEach(period => {
      const phraseSource = `${day.day} ${period.timeOfDay ?? ""}`.trim();
      annotations.push(makePhraseAnnotation(
        `extended-${dayIndex}-${annotations.length}`,
        period,
        phraseSource,
        day.day,
        defaultSlot
      ));
    });
  });

  return annotations;
}

function buildPredictions(annotations) {
  const predictionsForDays = annotations.flatMap(annotation =>
    annotation.targets.flatMap(target => target.slots.map(slotId => ({
      dayOffset: target.dayOffset,
      slotId,
      low: annotation.low,
      high: annotation.high,
      direction: annotation.direction,
      phrase: annotation.phrase
    })))
  );
  return [...new Map(predictionsForDays.map(prediction => [
    `${prediction.dayOffset}:${prediction.slotId}:${prediction.low}:${prediction.high}:${prediction.direction}`,
    prediction
  ])).values()];
}

function buildDays() {
  const lastOffset = Math.max(
    0,
    ...predictions.map(prediction => prediction.dayOffset),
    ...phraseAnnotations.flatMap(annotation => annotation.targets.map(target => target.dayOffset))
  );
  return Array.from({ length: lastOffset + 1 }, (_, dayOffset) => {
    const date = new Date(issueDate.getTime() + dayOffset * 86400000);
    const weekday = WEEKDAYS[date.getUTCDay()];
    const dateLabel = new Intl.DateTimeFormat("en-US", {
      month: "short",
      day: "numeric",
      timeZone: "UTC"
    }).format(date);
    return {
      dayOffset,
      date: date.toISOString().slice(0, 10),
      label: dayOffset === 0 ? `Today · ${weekday}` : weekday,
      dateLabel
    };
  });
}

function buildCategories(maxWind) {
  const ceiling = Math.max(50, Math.ceil(maxWind / 5) * 5 + 10);
  const rows = [
    { id: "zero", label: "0 knots", low: 0, high: 0 },
    { id: "0-2", label: "0–2 knots", low: 0, high: 2 },
    { id: "0-5", label: "0–5 knots", low: 0, high: 5 }
  ];
  for (let low = 5; low < ceiling; low += 5) {
    rows.push({ id: `${low}-${low + 5}`, label: `${low}–${low + 5} knots`, low, high: low + 5 });
  }
  return rows;
}

function renderModelPlot() {
  const plotStyle = getComputedStyle(document.documentElement);
  const plotText = plotStyle.getPropertyValue("--admin-plot-text").trim();
  const plotMuted = plotStyle.getPropertyValue("--admin-plot-muted").trim();
  const gridColor = plotStyle.getPropertyValue("--admin-grid").trim();
  const strongGridColor = plotStyle.getPropertyValue("--admin-grid-strong").trim();
  const slotLineColor = plotStyle.getPropertyValue("--admin-slot-line").trim();
  const northColor = plotStyle.getPropertyValue("--blue").trim();
  const southColor = plotStyle.getPropertyValue("--amber").trim();
  const maxWind = Math.max(50, ...predictions.map(prediction => prediction.high));
  const yMax = Math.ceil(maxWind / 5) * 5 + 10;
  categories = buildCategories(maxWind);

  const left = 48;
  const top = 40;
  const bottom = 54;
  const slotWidth = 72;
  const dayWidth = slotWidth * TIME_SLOTS.length;
  const width = left + dayWidth * days.length + 12;
  const height = 340;
  const plotHeight = height - top - bottom;
  const plotBottom = top + plotHeight;
  const y = value => plotBottom - (value / yMax) * plotHeight;
  const svg = createSvgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    role: "img",
    "aria-label": `Current parser interpretation across ${days.length} forecast days`
  });

  for (let value = 0; value <= yMax; value += 5) {
    const lineY = y(value);
    svg.append(createSvgElement("line", {
      x1: left,
      x2: width - 8,
      y1: lineY,
      y2: lineY,
      stroke: value === 0 ? strongGridColor : gridColor,
      "stroke-width": value === 0 ? 1.5 : 1
    }));
    const tick = createSvgElement("text", {
      x: left - 8,
      y: lineY + 3,
      "text-anchor": "end",
      fill: plotMuted,
      "font-size": 10
    });
    tick.textContent = String(value);
    svg.append(tick);
  }

  days.forEach((day, dayIndex) => {
    const dayLeft = left + dayIndex * dayWidth;
    const dayTitle = createSvgElement("text", {
      x: dayLeft + dayWidth / 2,
      y: 16,
      "text-anchor": "middle",
      fill: plotText,
      "font-size": 12,
      "font-weight": 700
    });
    dayTitle.textContent = `${day.label} · ${day.dateLabel}`;
    svg.append(dayTitle);

    if (dayIndex > 0) {
      svg.append(createSvgElement("line", {
        x1: dayLeft,
        x2: dayLeft,
        y1: top - 4,
        y2: plotBottom,
        stroke: strongGridColor,
        "stroke-dasharray": "4 3"
      }));
    }

    TIME_SLOTS.forEach((slot, slotIndex) => {
      const center = dayLeft + slotWidth * slotIndex + slotWidth / 2;
      const slotLabel = createSvgElement("text", {
        x: center,
        y: plotBottom + 18,
        "text-anchor": "middle",
        fill: plotMuted,
        "font-size": 9
      });
      slotLabel.textContent = slot.shortLabel;
      svg.append(slotLabel);
      svg.append(createSvgElement("line", {
        x1: dayLeft + slotWidth * slotIndex,
        x2: dayLeft + slotWidth * slotIndex,
        y1: top,
        y2: plotBottom,
        stroke: slotLineColor
      }));

      const slotPredictions = predictions.filter(prediction =>
        prediction.dayOffset === day.dayOffset && prediction.slotId === slot.id
      );
      slotPredictions.forEach((prediction, predictionIndex) => {
        const offset = (predictionIndex - (slotPredictions.length - 1) / 2) * 24;
        const barX = center + offset - 9;
        const yHigh = y(prediction.high);
        const yLow = y(prediction.low);
        const color = prediction.direction === "N" ? northColor : southColor;
        const title = createSvgElement("title");
        title.textContent = `${day.label} ${slot.label}: ${prediction.direction === "N" ? "North outflow" : "South inflow"} ${prediction.low}–${prediction.high} knots (${prediction.phrase})`;

        if (prediction.low === prediction.high) {
          const point = createSvgElement("circle", {
            cx: barX + 9,
            cy: yHigh,
            r: 5,
            fill: color,
            stroke: "#ffffff",
            "stroke-width": 1.5
          });
          point.append(title);
          svg.append(point);
          return;
        }

        const bar = createSvgElement("rect", {
          x: barX,
          y: yHigh,
          width: 18,
          height: Math.max(3, yLow - yHigh),
          rx: 3,
          fill: color,
          "fill-opacity": .7,
          stroke: color
        });
        bar.append(title);
        svg.append(bar);
      });
    });
  });

  const axisTitle = createSvgElement("text", {
    x: 8,
    y: top - 12,
    fill: plotMuted,
    "font-size": 10
  });
  axisTitle.textContent = "knots";
  svg.append(axisTitle);
  modelPlot.replaceChildren(svg);
}

function refreshPhrasePlot() {
  predictions = buildPredictions(phraseAnnotations);
  days = buildDays();
  renderModelPlot();
  renderPhraseMappings();
  renderLabelGrids();
}

function renderPhraseMappings() {
  phraseMappings.replaceChildren();
  if (!phraseAnnotations.length) {
    const emptyState = document.createElement("p");
    emptyState.className = "admin-help";
    emptyState.textContent = "No wind ranges were found in this forecast.";
    phraseMappings.append(emptyState);
    return;
  }

  phraseAnnotations.forEach((annotation, annotationIndex) => {
    const card = document.createElement("article");
    card.className = "phrase-card";

    const heading = document.createElement("div");
    heading.className = "phrase-card-heading";
    const phraseLabel = document.createElement("label");
    phraseLabel.className = "phrase-label";
    phraseLabel.textContent = "Forecast phrase";
    const phraseInput = document.createElement("input");
    phraseInput.type = "text";
    phraseInput.value = annotation.phrase;
    phraseInput.setAttribute("aria-label", `Forecast phrase for wind range ${annotation.low} to ${annotation.high} knots`);
    phraseInput.addEventListener("input", () => {
      annotation.phrase = phraseInput.value;
      predictions = buildPredictions(phraseAnnotations);
      renderModelPlot();
      if (saveDraft()) setStatus("Phrase saved; the plot has been updated.", "success");
    });
    phraseLabel.append(phraseInput);
    heading.append(phraseLabel);

    const range = document.createElement("strong");
    range.className = "phrase-range";
    range.textContent = `${annotation.direction === "N" ? "N" : "S"} ${annotation.low}–${annotation.high} knots`;
    heading.append(range);

    const selectWording = document.createElement("button");
    selectWording.type = "button";
    selectWording.className = "admin-button secondary";
    selectWording.textContent = selectingAnnotationId === annotation.id
      ? "Cancel selection"
      : "Choose wording";
    selectWording.setAttribute("aria-pressed", String(selectingAnnotationId === annotation.id));
    selectWording.setAttribute("aria-label", `Choose source wording for ${annotation.low} to ${annotation.high} knots`);
    selectWording.addEventListener("click", () => {
      selectingAnnotationId = selectingAnnotationId === annotation.id ? null : annotation.id;
      sourceText.classList.toggle("selecting-wording", selectingAnnotationId !== null);
      sourceSelectionStatus.textContent = selectingAnnotationId
        ? `Select the matching forecast words above for the ${annotation.low}–${annotation.high} knot range.`
        : "Choose wording on a phrase below, then select the matching words in the source forecast.";
      renderPhraseMappings();
      if (selectingAnnotationId) sourceText.focus();
    });
    heading.append(selectWording);

    const removePhrase = document.createElement("button");
    removePhrase.type = "button";
    removePhrase.className = "admin-button secondary";
    removePhrase.textContent = "Remove phrase";
    removePhrase.setAttribute("aria-label", `Remove phrase ${annotation.phrase || annotationIndex + 1}`);
    removePhrase.addEventListener("click", () => {
      if (selectingAnnotationId === annotation.id) {
        selectingAnnotationId = null;
        sourceText.classList.remove("selecting-wording");
        sourceSelectionStatus.textContent = "Choose wording on a phrase below, then select the matching words in the source forecast.";
      }
      phraseAnnotations.splice(annotationIndex, 1);
      refreshPhrasePlot();
      if (saveDraft()) setStatus("Phrase removed; the plot has been updated.", "success");
    });
    heading.append(removePhrase);
    card.append(heading);

    if (annotation.sourceText) {
      const context = document.createElement("p");
      context.className = "phrase-source";
      context.textContent = `Source wording: ${annotation.sourceText}`;
      card.append(context);
    }

    const targets = document.createElement("div");
    targets.className = "phrase-targets";
    annotation.targets.forEach((target, targetIndex) => {
      const row = document.createElement("div");
      row.className = "phrase-target";

      const daySelect = document.createElement("select");
      daySelect.className = "phrase-day-select";
      daySelect.setAttribute("aria-label", `Day for ${annotation.phrase || "forecast phrase"}`);
      days.forEach(day => {
        const option = document.createElement("option");
        option.value = String(day.dayOffset);
        option.textContent = `${day.label} · ${day.dateLabel}`;
        daySelect.append(option);
      });
      daySelect.value = String(target.dayOffset);
      daySelect.addEventListener("change", () => {
        target.dayOffset = Number(daySelect.value);
        refreshPhrasePlot();
        if (saveDraft()) setStatus("Target day saved; the plot has been updated.", "success");
      });
      row.append(daySelect);

      const slotOptions = document.createElement("div");
      slotOptions.className = "phrase-slot-options";
      TIME_SLOTS.forEach(slot => {
        const label = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = target.slots.includes(slot.id);
        checkbox.setAttribute("aria-label", `${annotation.phrase || "Forecast phrase"}: ${slot.label}`);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked && !target.slots.includes(slot.id)) target.slots.push(slot.id);
          if (!checkbox.checked) target.slots = target.slots.filter(id => id !== slot.id);
          target.slots.sort((left, right) =>
            TIME_SLOTS.findIndex(item => item.id === left) -
            TIME_SLOTS.findIndex(item => item.id === right)
          );
          predictions = buildPredictions(phraseAnnotations);
          renderModelPlot();
          if (saveDraft()) setStatus("Time slots saved; the plot has been updated.", "success");
        });
        label.append(checkbox, document.createTextNode(slot.label));
        slotOptions.append(label);
      });
      row.append(slotOptions);

      const targetActions = document.createElement("div");
      targetActions.className = "phrase-target-actions";
      const removeTarget = document.createElement("button");
      removeTarget.type = "button";
      removeTarget.className = "admin-button secondary";
      removeTarget.textContent = "Remove day";
      removeTarget.setAttribute("aria-label", `Remove target day for ${annotation.phrase || "forecast phrase"}`);
      removeTarget.addEventListener("click", () => {
        annotation.targets.splice(targetIndex, 1);
        refreshPhrasePlot();
        if (saveDraft()) setStatus("Target day removed; the plot has been updated.", "success");
      });
      targetActions.append(removeTarget);
      row.append(targetActions);
      targets.append(row);
    });

    const addTarget = document.createElement("button");
    addTarget.type = "button";
    addTarget.className = "admin-button secondary phrase-add-target";
    addTarget.textContent = "Add target day";
    addTarget.disabled = days.length >= 15;
    addTarget.addEventListener("click", () => {
      const nextDay = days.length;
      if (nextDay > 14) return;
      annotation.targets.push({ dayOffset: nextDay, slots: [] });
      refreshPhrasePlot();
      if (saveDraft()) setStatus("Target day added; choose its time slots.", "success");
    });
    targets.append(addTarget);
    card.append(targets);
    phraseMappings.append(card);
  });
}

function applySourceSelection() {
  if (!selectingAnnotationId) return;
  const selection = window.getSelection();
  const range = selection?.rangeCount ? selection.getRangeAt(0) : null;
  const selectedText = selection?.toString().trim();
  if (!range || !selectedText || !sourceText.contains(range.commonAncestorContainer)) return;

  const annotation = phraseAnnotations.find(item => item.id === selectingAnnotationId);
  if (!annotation) return;
  annotation.sourceText = selectedText;
  selectingAnnotationId = null;
  sourceText.classList.remove("selecting-wording");
  sourceSelectionStatus.textContent = `Source wording linked to the ${annotation.low}–${annotation.high} knot range.`;
  renderPhraseMappings();
  if (saveDraft()) setStatus("Source wording saved with its wind range.", "success");
  selection.removeAllRanges();
}

function hasSelection(day, slot, categoryId) {
  return actualLabels[day]?.[slot]?.includes(categoryId) ?? false;
}

function validLabels(labels) {
  return labels && typeof labels === "object" && !Array.isArray(labels) &&
    Object.entries(labels).every(([day, slots]) =>
      /^\d{4}-\d{2}-\d{2}$/.test(day) &&
      slots && typeof slots === "object" && !Array.isArray(slots) &&
      Object.entries(slots).every(([slot, selected]) =>
        TIME_SLOTS.some(timeSlot => timeSlot.id === slot) &&
        Array.isArray(selected) && selected.every(category => typeof category === "string")
      )
    );
}

function validPhraseAnnotations(annotations) {
  return Array.isArray(annotations) && annotations.every(annotation =>
    annotation && typeof annotation.id === "string" &&
    typeof annotation.phrase === "string" &&
    typeof annotation.sourceText === "string" &&
    Number.isFinite(annotation.low) && Number.isFinite(annotation.high) &&
    annotation.low <= annotation.high && ["N", "S"].includes(annotation.direction) &&
    Array.isArray(annotation.targets) && annotation.targets.every(target =>
      Number.isInteger(target.dayOffset) && target.dayOffset >= 0 && target.dayOffset <= 14 &&
      Array.isArray(target.slots) && target.slots.every(slot =>
        TIME_SLOTS.some(timeSlot => timeSlot.id === slot)
      )
    )
  );
}

function updateSelection(day, slot, categoryId, selected) {
  actualLabels[day] ??= {};
  const selectedCategories = new Set(actualLabels[day][slot] ?? []);
  if (selected) selectedCategories.add(categoryId);
  else selectedCategories.delete(categoryId);

  if (selectedCategories.size) actualLabels[day][slot] = [...selectedCategories];
  else delete actualLabels[day][slot];
  if (!Object.keys(actualLabels[day]).length) delete actualLabels[day];
  if (saveDraft()) setStatus("Draft labels saved in this browser.", "success");
}

function renderLabelGrids() {
  labelGrids.replaceChildren();
  days.forEach(day => {
    const daySection = document.createElement("section");
    daySection.className = "label-day";
    const heading = document.createElement("h3");
    heading.textContent = day.label;
    const date = document.createElement("span");
    date.textContent = ` · ${day.dateLabel}`;
    heading.append(date);
    daySection.append(heading);

    const table = document.createElement("table");
    table.className = "label-table";
    const thead = document.createElement("thead");
    const headerRow = document.createElement("tr");
    const windHeader = document.createElement("th");
    windHeader.scope = "col";
    windHeader.textContent = "Wind category";
    headerRow.append(windHeader);
    TIME_SLOTS.forEach(slot => {
      const header = document.createElement("th");
      header.scope = "col";
      header.textContent = slot.label;
      headerRow.append(header);
    });
    thead.append(headerRow);
    table.append(thead);

    const tbody = document.createElement("tbody");
    categories.forEach(category => {
      const row = document.createElement("tr");
      const categoryHeader = document.createElement("th");
      categoryHeader.scope = "row";
      categoryHeader.textContent = category.label;
      row.append(categoryHeader);
      TIME_SLOTS.forEach(slot => {
        const cell = document.createElement("td");
        const label = document.createElement("label");
        label.className = "label-checkbox";
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = hasSelection(day.date, slot.id, category.id);
        checkbox.setAttribute("aria-label", `${day.label}, ${slot.label}, ${category.label}`);
        checkbox.addEventListener("change", () =>
          updateSelection(day.date, slot.id, category.id, checkbox.checked)
        );
        label.append(checkbox);
        cell.append(label);
        row.append(cell);
      });
      tbody.append(row);
    });
    table.append(tbody);
    daySection.append(table);
    labelGrids.append(daySection);
  });
}

function draftStorageKey() {
  return `${STORAGE_PREFIX}${encodeURIComponent(sampleId)}`;
}

function loadDraft() {
  try {
    const stored = localStorage.getItem(draftStorageKey());
    if (!stored) {
      actualLabels = {};
      return;
    }
    const draft = JSON.parse(stored);
    if (validLabels(draft)) {
      actualLabels = draft;
    } else if (validLabels(draft?.actualLabels) &&
        validPhraseAnnotations(draft.phraseAnnotations)) {
      actualLabels = draft.actualLabels;
      phraseAnnotations = draft.phraseAnnotations;
    } else {
      throw new Error("Saved draft has an invalid format.");
    }
  } catch (error) {
    actualLabels = {};
    setStatus(`Could not restore this browser's draft: ${error.message}`, "error");
  }
}

function saveDraft() {
  try {
    localStorage.setItem(draftStorageKey(), JSON.stringify({ actualLabels, phraseAnnotations }));
    return true;
  } catch (error) {
    setStatus(`Could not save this browser's draft: ${error.message}`, "error");
    return false;
  }
}

function currentTrainingSample() {
  return {
    id: sampleId,
    issueAt: sourceData.forecast.issuedAt ?? null,
    checkedAt: sourceData.checkedAt,
    sourceText: sourceData.forecast.windsText ?? "",
    modelInterpretation: predictions,
    phraseAnnotations,
    actual: actualLabels,
    labeledAt: new Date().toISOString()
  };
}

function exportTraining() {
  const samples = new Map(importedSamples.map(sample => [sample.id, sample]));
  samples.set(sampleId, currentTrainingSample());
  const payload = {
    schemaVersion: 1,
    timeSlots: TIME_SLOTS,
    speedCategories: categories,
    samples: [...samples.values()]
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `howe-sound-forecast-training-${issueDate.toISOString().slice(0, 10)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  setStatus(`Exported ${samples.size} training example${samples.size === 1 ? "" : "s"}.`, "success");
}

async function importTraining(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data?.schemaVersion !== 1 || !Array.isArray(data.samples) ||
        !data.samples.every(sample => sample && typeof sample.id === "string" &&
          validLabels(sample.actual) &&
          (sample.phraseAnnotations === undefined || validPhraseAnnotations(sample.phraseAnnotations)))) {
      throw new Error("This is not a supported training JSON file.");
    }
    importedSamples = data.samples;
    const existing = importedSamples.find(sample => sample.id === sampleId);
    if (existing) {
      actualLabels = existing.actual;
      if (existing.phraseAnnotations) phraseAnnotations = existing.phraseAnnotations;
      predictions = buildPredictions(phraseAnnotations);
      days = buildDays();
      renderPhraseMappings();
      renderModelPlot();
      renderLabelGrids();
    }
    const restored = existing && saveDraft();
    if (!existing || restored) {
      setStatus(`Loaded ${importedSamples.length} example${importedSamples.length === 1 ? "" : "s"}${existing ? " and restored this forecast's labels" : ""}.`, "success");
    }
  } catch (error) {
    setStatus(`Could not import training JSON: ${error.message}`, "error");
  }
}

async function loadForecast() {
  setStatus("Loading forecast data…");
  exportButton.disabled = true;
  selectingAnnotationId = null;
  sourceText.classList.remove("selecting-wording");
  sourceSelectionStatus.textContent = "Choose wording on a phrase below, then select the matching words in the source forecast.";
  try {
    const response = await fetch(`data/wind.json?admin=${Date.now()}`, { cache: "no-store" });
    if (!response.ok) throw new Error(`Forecast request failed (${response.status}).`);
    const data = await response.json();
    if (!data?.forecast || !Array.isArray(data.forecast.periods) ||
        !data.forecast.periods.every(period =>
          Number.isFinite(period.low) && Number.isFinite(period.high) &&
          period.low <= period.high && ["N", "S"].includes(period.direction)
        ) ||
        !Array.isArray(data.forecast.extended) ||
        !data.forecast.extended.every(day =>
          Array.isArray(day.periods) && day.periods.every(period =>
            Number.isFinite(period.low) && Number.isFinite(period.high) &&
            period.low <= period.high && ["N", "S"].includes(period.direction)
          )
        )) {
      throw new Error("The wind snapshot does not contain a complete forecast.");
    }

    sourceData = data;
    issueDate = issueDateFrom(data);
    sampleId = String(data.forecast.issuedAt || data.checkedAt);
    phraseAnnotations = buildPhraseAnnotations(data.forecast);
    predictions = buildPredictions(phraseAnnotations);
    days = buildDays();
    actualLabels = {};
    loadDraft();
    predictions = buildPredictions(phraseAnnotations);
    days = buildDays();

    const issuedLabel = data.forecast.issuedAt || "Issue time unavailable";
    const warningLabel = data.forecast.galeWarning ? " · Gale warning in effect" : "";
    issueTime.textContent = `${issuedLabel} · forecast day: ${WEEKDAYS[issueDate.getUTCDay()]}${warningLabel}`;
    sourceText.textContent = data.forecast.windsText || "Forecast text unavailable.";
    renderPhraseMappings();
    renderModelPlot();
    renderLabelGrids();
    exportButton.disabled = false;
    if (!trainingStatus.classList.contains("error")) {
      setStatus("Forecast loaded. Select the human labels, then export the JSON.", "");
    }
  } catch (error) {
    issueTime.textContent = "Forecast unavailable";
    sourceText.textContent = error.message;
    modelPlot.replaceChildren();
    phraseMappings.replaceChildren();
    labelGrids.replaceChildren();
    setStatus(`Could not load forecast: ${error.message}`, "error");
  }
}

document.querySelector("#reload-forecast").addEventListener("click", loadForecast);
sourceText.addEventListener("pointerup", () => window.setTimeout(applySourceSelection, 0));
sourceText.addEventListener("keyup", applySourceSelection);
exportButton.addEventListener("click", exportTraining);
importInput.addEventListener("change", () => {
  const [file] = importInput.files ?? [];
  if (file) importTraining(file);
  importInput.value = "";
});

loadForecast();
