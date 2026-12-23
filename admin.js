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
const plotScroll = document.querySelector("#plot-scroll");
const plotAxis = document.querySelector("#plot-axis");
const phraseMappings = document.querySelector("#phrase-mappings");
const labelGrids = document.querySelector("#label-grids");
const trainingStatus = document.querySelector("#training-status");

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
let dragSourceChange = null;
let sourcePairRanges = [];

function resizedSourcePair(ranges, index, edge, offset, source) {
  const pair = ranges[index];
  if (!pair || !["start", "end"].includes(edge) || !Number.isFinite(offset)) return null;
  const boundaries = [0, source.length];
  for (const match of source.matchAll(/\S+/g)) {
    boundaries.push(match.index, match.index + match[0].length);
  }
  const minimum = edge === "start" ? (ranges[index - 1]?.end ?? 0) : pair.start + 1;
  const maximum = edge === "end" ? (ranges[index + 1]?.start ?? source.length) : pair.end - 1;
  const candidates = boundaries.filter(value => value >= minimum && value <= maximum);
  if (!candidates.length) return null;
  const snapped = candidates.reduce((nearest, value) =>
    Math.abs(value - offset) < Math.abs(nearest - offset) ? value : nearest
  );
  if (snapped === pair[edge] || !source.slice(edge === "start" ? snapped : pair.start, edge === "end" ? snapped : pair.end).trim()) return null;
  return ranges.map((range, rangeIndex) => rangeIndex === index ? { ...range, [edge]: snapped } : { ...range });
}

function setStatus(message, kind = "") {
  trainingStatus.textContent = message;
  trainingStatus.className = `refresh-status${kind ? ` ${kind}` : ""}`;
}

function createSvgElement(name, attributes = {}) {
  const element = document.createElementNS(SVG_NS, name);
  Object.entries(attributes).forEach(([key, value]) => element.setAttribute(key, String(value)));
  return element;
}

function renderSourceForecast(text) {
  const source = String(text);
  const patterns = [
    { type: "time", pattern: new RegExp(TIME_PHRASE_PATTERN.source, TIME_PHRASE_PATTERN.flags) },
    {
      type: "direction",
      pattern: /\b(?:northerly|southerly|easterly|westerly|northwesterly|northeasterly|southwesterly|southeasterly)(?:\s+(?:outflow|inflow))?\b/gi
    },
    {
      type: "speed",
      pattern: /\b\d{1,2}\s+to\s+\d{1,2}(?:\s+knots?)?\b|\b\d{1,2}\s+knots?\b/gi
    }
  ];
  const matches = patterns.flatMap(({ type, pattern }) =>
    [...source.matchAll(pattern)].map(match => ({
      type,
      index: match.index,
      text: match[0]
    }))
  ).sort((left, right) => left.index - right.index || right.text.length - left.text.length);

  const pairRanges = [];
  const directions = matches.filter(match => match.type === "direction");

  directions.forEach((directionMatch, directionIndex) => {
    const directionEnd = directionMatch.index + directionMatch.text.length;
    const nextDirection = directions[directionIndex + 1];
    const limit = nextDirection?.index ?? source.length;
    const previousEnd = pairRanges[pairRanges.length - 1]?.end ?? 0;

    const beforeTime = matches
      .filter(match => match.type === "time" &&
        match.index < directionMatch.index && match.index >= directionMatch.index - 45 &&
        match.index >= previousEnd)
      .sort((left, right) => right.index - left.index)[0];
    const afterTime = matches
      .filter(match => match.type === "time" &&
        match.index >= directionEnd && match.index < limit)
      .sort((left, right) => left.index - right.index)[0];

    const start = beforeTime ? Math.min(beforeTime.index, directionMatch.index) : directionMatch.index;
    let end = directionEnd;

    const nearbySpeed = matches
      .filter(match => match.type === "speed" &&
        match.index >= directionEnd && match.index < limit)
      .sort((left, right) => left.index - right.index)[0];
    if (nearbySpeed) end = Math.max(end, nearbySpeed.index + nearbySpeed.text.length);

    if (afterTime) {
      end = Math.max(end, afterTime.index + afterTime.text.length);
    }

    pairRanges.push({ start, end, anchor: directionMatch.index });
  });

  if (sourcePairRanges.length === pairRanges.length && sourcePairRanges.every((pair, index) =>
    pair && pair.anchor === pairRanges[index].anchor && Number.isInteger(pair.start) && Number.isInteger(pair.end) &&
    pair.start >= (sourcePairRanges[index - 1]?.end ?? 0) && pair.end > pair.start && pair.end <= source.length
  )) {
    pairRanges.splice(0, pairRanges.length, ...sourcePairRanges.map(pair => ({ ...pair })));
  } else {
    sourcePairRanges = pairRanges.map(pair => ({ ...pair }));
  }

  const appendMatches = (container, start, end) => {
    let position = start;
    matches.forEach(match => {
      const matchEnd = match.index + match.text.length;
      if (matchEnd <= start || match.index >= end || match.index < position) return;
      container.append(document.createTextNode(source.slice(position, match.index)));
      const highlight = document.createElement("span");
      highlight.className = `source-highlight ${match.type}`;
      highlight.textContent = match.text;
      highlight.dataset.sourceStart = String(match.index);
      container.append(highlight);
      position = matchEnd;
    });
    container.append(document.createTextNode(source.slice(position, end)));
  };

  sourceText.replaceChildren();
  let position = 0;
  pairRanges.forEach((pair, index) => {
    if (pair.start < position) return;
    sourceText.append(document.createTextNode(source.slice(position, pair.start)));
    const pairElement = document.createElement("span");
    pairElement.className = "source-time-direction-pair";
    pairElement.dataset.sourceStart = String(pair.start);
    pairElement.dataset.sourceEnd = String(pair.end);
    pairElement.append(createSourceBoundaryHandle(index, "start"));
    appendMatches(pairElement, pair.start, pair.end);
    pairElement.append(createSourceBoundaryHandle(index, "end"));
    sourceText.append(pairElement);
    position = pair.end;
  });

  appendMatches(sourceText, position, source.length);
  updateSourceTimeTooltips();
}

function createSourceBoundaryHandle(index, edge) {
  const handle = document.createElement("button");
  handle.type = "button";
  handle.className = `source-boundary-handle ${edge}`;
  handle.setAttribute("aria-label", `Adjust ${edge} of forecast phrase ${index + 1}`);
  handle.title = `Drag to adjust the ${edge} of this forecast phrase`;
  handle.addEventListener("pointerdown", event => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    handle.setPointerCapture(pointerId);
    handle.classList.add("is-dragging");
    const move = moveEvent => {
      if (moveEvent.pointerId !== pointerId) return;
      handle.style.transform = `translate(${moveEvent.clientX - startX}px, calc(-50% + ${moveEvent.clientY - startY}px))`;
    };
    const finish = endEvent => {
      if (endEvent.pointerId !== pointerId) return;
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", finish);
      handle.removeEventListener("pointercancel", finish);
      if (endEvent.type === "pointercancel") {
        handle.classList.remove("is-dragging");
        handle.style.transform = "";
        return;
      }
      const position = document.caretPositionFromPoint?.(endEvent.clientX, endEvent.clientY);
      const caret = position
        ? { node: position.offsetNode, offset: position.offset }
        : (() => {
          const range = document.caretRangeFromPoint?.(endEvent.clientX, endEvent.clientY);
          return range ? { node: range.startContainer, offset: range.startOffset } : null;
        })();
      handle.classList.remove("is-dragging");
      handle.style.transform = "";
      if (!caret || !sourceText.contains(caret.node)) return;
      const range = document.createRange();
      range.selectNodeContents(sourceText);
      range.setEnd(caret.node, caret.offset);
      applySourcePairBoundary(index, edge, range.toString().length);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
  });
  handle.addEventListener("keydown", event => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const direction = event.key === "ArrowLeft" ? -1 : 1;
    const source = buildSourceForecastText(sourceData.forecast);
    const boundaries = [0, source.length];
    for (const match of source.matchAll(/\S+/g)) boundaries.push(match.index, match.index + match[0].length);
    const current = sourcePairRanges[index][edge];
    const next = boundaries.filter(value => direction < 0 ? value < current : value > current)
      .sort((left, right) => direction < 0 ? right - left : left - right)[0];
    if (next !== undefined && applySourcePairBoundary(index, edge, next)) {
      sourceText.querySelectorAll(`.source-boundary-handle.${edge}`)[index]?.focus();
    }
  });
  return handle;
}

function applySourcePairBoundary(index, edge, offset) {
  const source = buildSourceForecastText(sourceData.forecast);
  const next = resizedSourcePair(sourcePairRanges, index, edge, offset, source);
  if (!next) return false;
  const pair = next[index];
  const original = buildPhraseAnnotations(sourceData.forecast);
  const wind = source.slice(pair.anchor).match(/^(northerly outflow|southerly inflow)\s+(\d+)(?:\s+to\s+(\d+))?(?:\s+knots?)?\b/i);
  const direction = wind?.[1].toLowerCase().startsWith("northerly") ? "N" : "S";
  const baseline = wind && original.find(annotation =>
    Number.isInteger(annotation.sourceStart) && annotation.sourceStart <= pair.anchor &&
    annotation.sourceEnd > pair.anchor && annotation.direction === direction &&
    annotation.low === Number(wind[2]) && annotation.high === Number(wind[3] ?? wind[2])
  );
  const annotation = baseline && phraseAnnotations.find(item => item.id === baseline.id);
  const selected = source.slice(pair.start, pair.end).trim();
  const selectedWind = selected.match(/\b(northerly outflow|southerly inflow)\s+(\d+)(?:\s+to\s+(\d+))?(?:\s+knots?)?\b/i);
  const hasWind = selectedWind && annotation &&
    (selectedWind[1].toLowerCase().startsWith("northerly") ? "N" : "S") === annotation.direction &&
    Number(selectedWind[2]) === annotation.low && Number(selectedWind[3] ?? selectedWind[2]) === annotation.high;
  sourcePairRanges = next;
  if (annotation) {
    annotation.sourceStart = pair.start;
    annotation.sourceEnd = pair.end;
    annotation.sourceText = selected;
    const timePattern = new RegExp(TIME_PHRASE_PATTERN.source, TIME_PHRASE_PATTERN.flags);
    const hasTime = timePattern.test(selected);
    if (!hasWind || !hasTime) {
      annotation.targets = [];
    } else {
      const dayOffset = annotation.targets[0]?.dayOffset ?? baseline.targets[0]?.dayOffset ?? 0;
      const weekday = WEEKDAYS[(issueDate.getUTCDay() + dayOffset) % 7];
      const hasDay = /\b(?:today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i.test(selected);
      const wording = hasDay ? selected : `${weekday} ${selected}`;
      annotation.phrase = extractTimePhrase(wording, weekday);
      annotation.targets = groupPlacements(placementsFor(wording, issueTimeSlot(sourceData.forecast.issuedAt)));
    }
  }
  renderSourceForecast(source);
  refreshPhrasePlot();
  if (saveDraft()) {
    setStatus(annotation && hasWind && /\b(?:today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday|morning|noon|afternoon|evening|tonight|overnight|midnight)\b/i.test(selected)
      ? "Forecast pairing saved in this browser."
      : "Outline saved. Include a time, direction, and speed to plot its forecast.", "success");
  }
  return true;
}

function restoreSourcePositions(annotations, forecast) {
  const generated = new Map(buildPhraseAnnotations(forecast)
    .filter(annotation => Number.isInteger(annotation.sourceStart))
    .map(annotation => [annotation.id, annotation]));
  return annotations.map(annotation => {
    if (Number.isInteger(annotation.sourceStart)) return annotation;
    const source = generated.get(annotation.id);
    return source
      ? { ...annotation, sourceStart: source.sourceStart, sourceEnd: source.sourceEnd }
      : annotation;
  });
}

function updateSourceTimeTooltips() {
  sourceText.querySelectorAll(".source-highlight").forEach(highlight => {
    const sourceStart = Number(highlight.dataset.sourceStart);
    const annotation = phraseAnnotations.find(item =>
      Number.isInteger(item.sourceStart) && Number.isInteger(item.sourceEnd) &&
      sourceStart >= item.sourceStart && sourceStart < item.sourceEnd
    ) ?? phraseAnnotations.find(item =>
      item.sourceText.toLowerCase().includes(highlight.textContent.toLowerCase())
    );
    if (!annotation) {
      highlight.title = "No mapped day or time slot for this forecast wording.";
      return;
    }

    const range = `${annotation.direction === "N" ? "North outflow" : "South inflow"} ${annotation.low}–${annotation.high} knots`;
    const mappings = annotation.targets.flatMap(target => {
      const day = days.find(item => item.dayOffset === target.dayOffset);
      const dayLabel = day
        ? `${day.label} · ${day.dateLabel}`
        : (issueDate
          ? `${WEEKDAYS[(issueDate.getUTCDay() + target.dayOffset) % 7]} · ${target.dayOffset + 1}`
          : `Day ${target.dayOffset + 1}`);
      return target.slots.filter(slotId => predictions.some(prediction =>
        prediction.annotationId === annotation.id && prediction.dayOffset === target.dayOffset && prediction.slotId === slotId
      )).map(slotId => {
        const slot = TIME_SLOTS.find(item => item.id === slotId);
        return `${dayLabel} — ${slot?.label ?? "Time not selected"}: ${range}`;
      });
    });

    highlight.title = mappings.length
      ? mappings.join("\n")
      : `No mapped day or time slot: ${range}`;
  });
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

function makePhraseAnnotation(id, range, text, fallback, defaultSlot, sourceSpan = null) {
  const phrase = extractTimePhrase(text, fallback);
  return {
    id,
    phrase,
    sourceText: String(text).trim(),
    ...(sourceSpan ? { sourceStart: sourceSpan.start, sourceEnd: sourceSpan.end } : {}),
    low: range.low,
    high: range.high,
    direction: range.direction,
    targets: groupPlacements(placementsFor(`${text} ${fallback ?? ""}`, defaultSlot))
  };
}

function applyImplicitTransition(annotation, previous, precedingText, followingText) {
  if (!previous || !/\b(?:diminishing|increasing)\s+to\s*$/i.test(precedingText) ||
      /\b(?:today|tomorrow|sunday|monday|tuesday|wednesday|thursday|friday|saturday|morning|noon|afternoon|evening|tonight|overnight|midnight)\b/i.test(followingText)) return;
  const previousTarget = previous.targets[previous.targets.length - 1];
  const previousSlot = previousTarget?.slots[previousTarget.slots.length - 1];
  const slotIndex = TIME_SLOTS.findIndex(slot => slot.id === previousSlot);
  annotation.targets = slotIndex >= 0 && slotIndex + 1 < TIME_SLOTS.length
    ? [{ dayOffset: previousTarget.dayOffset, slots: [TIME_SLOTS[slotIndex + 1].id] }]
    : [];
}

function applyExplicitTransition(annotation, previous, precedingText, followingText, hasFollowingRange) {
  if (!previous || !/\b(?:becoming|diminishing\s+to|increasing\s+to)\s*$/i.test(precedingText) ||
      !/\b(?:morning|noon|afternoon|evening)\b/i.test(followingText)) return;
  annotation.targets.forEach(target => {
    const firstSlot = Math.min(...target.slots.map(slot => TIME_SLOTS.findIndex(item => item.id === slot)));
    if (!Number.isFinite(firstSlot) || firstSlot < 0) return;
    previous.targets.forEach(previousTarget => {
      if (previousTarget.dayOffset === target.dayOffset) {
        previousTarget.slots = previousTarget.slots.filter(slot => TIME_SLOTS.findIndex(item => item.id === slot) < firstSlot);
      }
    });
    if (!hasFollowingRange && !/\b(?:until|through|till)\b/i.test(followingText)) {
      target.slots = TIME_SLOTS.slice(firstSlot).map(slot => slot.id);
    }
  });
}

function buildSourceForecastText(forecast) {
  const nearTerm = String(forecast.windsText ?? "").trim();
  const extended = (forecast.extended ?? [])
    .map(day => `${day.day}: ${String(day.text ?? "").trim()}`.trim())
    .filter(Boolean);
  return [nearTerm, ...extended].filter(Boolean).join("  ");
}

function buildPhraseAnnotations(forecast, { extendTimedTransitions = true } = {}) {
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
    const sourceSpan = match
      ? { start: match.index, end: match.index + segment.length }
      : null;
    const phraseSource = `${segment} ${period.label ?? ""}`.trim();
    const annotation = makePhraseAnnotation(
      `near-term-${index}`,
      period,
      phraseSource,
      period.label,
      defaultSlot,
      sourceSpan
    );
    if (match && index > 0) {
      const previousMatch = matches[index - 1];
      const preceding = source.slice(previousMatch.index + previousMatch[0].length, match.index);
      applyImplicitTransition(annotation, annotations[annotations.length - 1], preceding, phraseSource);
      if (extendTimedTransitions) {
        applyExplicitTransition(annotation, annotations[annotations.length - 1], preceding, segment, Boolean(matches[index + 1]));
      }
    }
    annotations.push(annotation);
  });

  const combinedSource = buildSourceForecastText(forecast);
  (forecast.extended ?? []).forEach((day, dayIndex) => {
    const extendedSource = String(day.text ?? "");
    const extendedMatches = [...extendedSource.matchAll(/\b(northerly outflow|southerly inflow)\s+(\d+)(?:\s+to\s+(\d+))?(?:\s+knots)?\b/gi)];
    let previousMatchIndex = -1;
    let previousAnnotation = null;
    (day.periods ?? []).forEach(period => {
      const phraseSource = `${day.day} ${period.timeOfDay ?? ""}`.trim();
      const dayStart = combinedSource.indexOf(String(day.text ?? ""));
      const sourceSpan = dayStart >= 0
        ? { start: dayStart, end: dayStart + String(day.text ?? "").length }
        : null;
      const annotation = makePhraseAnnotation(
        `extended-${dayIndex}-${annotations.length}`,
        period,
        phraseSource,
        day.day,
        defaultSlot,
        sourceSpan
      );
      const matchIndex = extendedMatches.findIndex((match, index) => index > previousMatchIndex &&
        (match[1].toLowerCase().startsWith("northerly") ? "N" : "S") === period.direction &&
        Number(match[2]) === period.low && Number(match[3] ?? match[2]) === period.high);
      if (matchIndex >= 0) {
        const match = extendedMatches[matchIndex];
        const previousMatch = extendedMatches[previousMatchIndex];
        const following = extendedSource.slice(match.index + match[0].length, extendedMatches[matchIndex + 1]?.index ?? extendedSource.length);
        if (previousMatch && previousAnnotation) {
          const preceding = extendedSource.slice(previousMatch.index + previousMatch[0].length, match.index);
          applyImplicitTransition(annotation, previousAnnotation, preceding, following);
          if (extendTimedTransitions) {
            applyExplicitTransition(annotation, previousAnnotation, preceding, following, Boolean(extendedMatches[matchIndex + 1]));
          }
        }
        previousMatchIndex = matchIndex;
        previousAnnotation = annotation;
      }
      annotations.push(annotation);
    });
  });

  return annotations;
}

function buildPredictions(annotations) {
  const selected = new Map();
  annotations.forEach(annotation => {
    const explicitTime = /\b(?:morning|noon|afternoon|evening|tonight|overnight|midnight)\b/i.test(annotation.phrase);
    annotation.targets.forEach(target => target.slots.forEach(slotId => {
      const key = `${target.dayOffset}:${slotId}`;
      const previous = selected.get(key);
      if (previous && (previous.explicitTime || !explicitTime)) return;
      selected.set(key, {
        explicitTime,
        prediction: {
          annotationId: annotation.id,
          dayOffset: target.dayOffset,
          slotId,
          low: annotation.low,
          high: annotation.high,
          direction: annotation.direction,
          phrase: annotation.phrase
        }
      });
    }));
  });
  return [...selected.values()].map(item => item.prediction);
}

function buildDays() {
  const lastOffset = Math.max(
    6,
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

function renderPlotAxis(width, left, slotWidth, isMoved) {
  const axis = createSvgElement("svg", { width, height: 40, viewBox: `0 0 ${width} 40` });
  days.forEach((day, dayIndex) => {
    const dayLeft = left + dayIndex * slotWidth * TIME_SLOTS.length;
    const dayLabel = createSvgElement("text", {
      x: dayLeft + slotWidth * TIME_SLOTS.length / 2,
      y: 31,
      "text-anchor": "middle",
      fill: "var(--admin-plot-text)",
      "font-size": 11,
      "font-weight": 700
    });
    dayLabel.textContent = `${day.label} · ${day.dateLabel}`;
    axis.append(dayLabel);
    TIME_SLOTS.forEach((slot, slotIndex) => {
      const label = createSvgElement("text", {
        x: dayLeft + slotWidth * (slotIndex + 0.5),
        y: 12,
        "text-anchor": "middle",
        fill: "var(--admin-plot-muted)",
        "font-size": 9
      });
      label.textContent = slot.shortLabel;
      if (predictions.some(prediction => prediction.dayOffset === day.dayOffset &&
          prediction.slotId === slot.id && isMoved(prediction))) label.setAttribute("font-weight", "700");
      axis.append(label);
    });
  });
  plotAxis.replaceChildren(axis);
  syncPlotAxis();
}

function syncPlotAxis() {
  if (plotAxis.firstElementChild) plotAxis.firstElementChild.style.transform = `translateX(${-plotScroll.scrollLeft}px)`;
}

function renderModelPlot() {
  const plotStyle = getComputedStyle(document.documentElement);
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
  const top = 28;
  const bottom = 24;
  const slotWidth = 72;
  const dayWidth = slotWidth * TIME_SLOTS.length;
  const width = left + dayWidth * days.length + 12;
  const height = 298;
  const plotHeight = height - top - bottom;
  const plotBottom = top + plotHeight;
  const y = value => plotBottom - (value / yMax) * plotHeight;
  const originalAnnotations = new Map(buildPhraseAnnotations(sourceData.forecast)
    .map(annotation => [annotation.id, annotation]));
  const isMoved = prediction => !originalAnnotations.get(prediction.annotationId)?.targets.some(target =>
    target.dayOffset === prediction.dayOffset && target.slots.includes(prediction.slotId)
  );
  const svg = createSvgElement("svg", {
    viewBox: `0 0 ${width} ${height}`,
    width,
    height,
    role: "group",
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

        const group = createSvgElement("g", {
          class: "plot-range",
          tabindex: 0,
          role: "button",
          "aria-label": `${day.label} ${slot.label}: ${prediction.direction === "N" ? "North outflow" : "South inflow"} ${prediction.low} to ${prediction.high} knots. Use left and right arrows to move.`,
          "data-annotation-id": prediction.annotationId,
          "data-day-offset": prediction.dayOffset,
          "data-slot-id": prediction.slotId
        });
        group.addEventListener("pointerdown", event => startPlotDrag(event, prediction, group, svg, slotWidth));
        group.addEventListener("focus", () => highlightSourceAnnotation(prediction.annotationId));
        group.addEventListener("blur", () => highlightSourceAnnotation(null));
        group.addEventListener("keydown", event => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const index = prediction.dayOffset * TIME_SLOTS.length + TIME_SLOTS.findIndex(slot => slot.id === prediction.slotId);
          const nextIndex = index + (event.key === "ArrowLeft" ? -1 : 1);
          if (movePlotPrediction(prediction, nextIndex)) {
            const nextDay = Math.floor(nextIndex / TIME_SLOTS.length);
            const nextSlot = TIME_SLOTS[nextIndex % TIME_SLOTS.length].id;
            [...modelPlot.querySelectorAll(".plot-range")].find(item =>
              item.dataset.annotationId === prediction.annotationId &&
              Number(item.dataset.dayOffset) === nextDay && item.dataset.slotId === nextSlot
            )?.focus();
          }
        });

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
          group.append(point);
        } else {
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
          group.append(bar);
        }
        if (isMoved(prediction)) {
          const changedLabel = createSvgElement("text", {
            x: center + offset,
            y: Math.max(top + 10, yHigh - 6),
            "text-anchor": "middle",
            class: "plot-changed-label"
          });
          changedLabel.textContent = `${prediction.low}–${prediction.high}`;
          group.append(changedLabel);
        }
        svg.append(group);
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
  renderPlotAxis(width, left, slotWidth, isMoved);
  updateSourceTimeTooltips();
}

function highlightSourceAnnotation(annotationId) {
  const annotation = phraseAnnotations.find(item => item.id === annotationId);
  sourceText.querySelectorAll(".source-time-direction-pair").forEach(pair => {
    const overlaps = annotation && Number.isInteger(annotation.sourceStart) && Number.isInteger(annotation.sourceEnd) &&
      annotation.sourceStart < Number(pair.dataset.sourceEnd) && annotation.sourceEnd > Number(pair.dataset.sourceStart);
    pair.classList.toggle("is-editing", Boolean(overlaps));
  });
}

function movePlotPrediction(prediction, slotIndex) {
  if (slotIndex < 0 || slotIndex >= days.length * TIME_SLOTS.length) return false;
  const dayOffset = Math.floor(slotIndex / TIME_SLOTS.length);
  const slotId = TIME_SLOTS[slotIndex % TIME_SLOTS.length].id;
  if (dayOffset === prediction.dayOffset && slotId === prediction.slotId) return false;
  const annotation = phraseAnnotations.find(item => item.id === prediction.annotationId);
  if (!annotation) return false;
  if (annotation.targets.some(target => target.dayOffset === dayOffset && target.slots.includes(slotId))) {
    setStatus("This forecast range is already plotted in that time slot.", "error");
    return false;
  }
  phraseAnnotations.forEach(other => {
    if (other.id === annotation.id) return;
    other.targets.forEach(target => {
      if (target.dayOffset === dayOffset) target.slots = target.slots.filter(slot => slot !== slotId);
    });
  });
  const placements = annotation.targets.flatMap(target => target.slots.map(slot => ({
    dayOffset: target.dayOffset,
    slotId: slot
  }))).filter(placement => placement.dayOffset !== prediction.dayOffset || placement.slotId !== prediction.slotId);
  placements.push({ dayOffset, slotId });
  annotation.targets = groupPlacements(placements);
  const source = String(sourceData.forecast.windsText ?? "");
  if (prediction.annotationId.startsWith("near-term-") && Number.isInteger(annotation.sourceStart) &&
      Number.isInteger(annotation.sourceEnd) && !source.slice(annotation.sourceStart, annotation.sourceEnd).includes(annotation.sourceText)) {
    annotation.sourceText = source.slice(annotation.sourceStart, annotation.sourceEnd).trim();
  }
  refreshPhrasePlot();
  highlightSourceAnnotation(annotation.id);
  if (saveDraft()) setStatus("Plot placement saved in this browser.", "success");
  return true;
}

function startPlotDrag(event, prediction, group, svg, slotWidth) {
  if (event.button !== 0) return;
  event.preventDefault();
  highlightSourceAnnotation(prediction.annotationId);
  const startX = event.clientX;
  const pointerId = event.pointerId;
  group.classList.add("is-dragging");
  group.setPointerCapture(pointerId);
  const move = moveEvent => {
    if (moveEvent.pointerId !== pointerId) return;
    const scale = svg.viewBox.baseVal.width / svg.getBoundingClientRect().width;
    group.setAttribute("transform", `translate(${(moveEvent.clientX - startX) * scale} 0)`);
  };
  const finish = endEvent => {
    if (endEvent.pointerId !== pointerId) return;
    group.removeEventListener("pointermove", move);
    group.removeEventListener("pointerup", finish);
    group.removeEventListener("pointercancel", finish);
    group.classList.remove("is-dragging");
    group.removeAttribute("transform");
    const scale = svg.viewBox.baseVal.width / svg.getBoundingClientRect().width;
    const startIndex = prediction.dayOffset * TIME_SLOTS.length + TIME_SLOTS.findIndex(slot => slot.id === prediction.slotId);
    const slotDelta = Math.round((endEvent.clientX - startX) * scale / slotWidth);
    if (endEvent.type === "pointercancel" || !slotDelta ||
      !movePlotPrediction(prediction, startIndex + slotDelta)) {
      highlightSourceAnnotation(null);
    }
  };
  group.addEventListener("pointermove", move);
  group.addEventListener("pointerup", finish);
  group.addEventListener("pointercancel", finish);
}

function refreshPhrasePlot() {
  predictions = buildPredictions(phraseAnnotations);
  days = buildDays();
  renderModelPlot();
  renderPhraseMappings();
  renderLabelGrids();
}

function renderPhraseMappings() {
  if (!phraseMappings) return;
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
      if (sourceSelectionStatus) {
        sourceSelectionStatus.textContent = selectingAnnotationId
          ? `Select the matching forecast words above for the ${annotation.low}–${annotation.high} knot range.`
          : "";
      }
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
        if (sourceSelectionStatus) sourceSelectionStatus.textContent = "";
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
  if (sourceSelectionStatus) sourceSelectionStatus.textContent = `Source wording linked to the ${annotation.low}–${annotation.high} knot range.`;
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
    (annotation.sourceStart === undefined ||
      Number.isInteger(annotation.sourceStart) && annotation.sourceStart >= 0 &&
      Number.isInteger(annotation.sourceEnd) && annotation.sourceEnd >= annotation.sourceStart) &&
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

function createDayGraphPreview(day) {
  const preview = createSvgElement("svg", {
    class: "day-graph-preview",
    viewBox: "0 0 230 30",
    width: 230,
    height: 30,
    role: "img",
    "aria-label": `Graph for ${day.label}`
  });
  const slotWidth = 46;
  const plotBottom = 26;
  const plotTop = 4;
  const maxWind = Math.max(50, ...predictions
    .filter(prediction => prediction.dayOffset === day.dayOffset)
    .map(prediction => prediction.high));
  const y = value => plotBottom - (value / maxWind) * (plotBottom - plotTop);

  TIME_SLOTS.forEach((slot, slotIndex) => {
    const center = slotWidth * slotIndex + slotWidth / 2;
    const label = createSvgElement("text", {
      x: center,
      y: 29,
      "text-anchor": "middle",
      fill: "var(--subtle)",
      "font-size": 7
    });
    label.textContent = slot.shortLabel.slice(0, 3);
    preview.append(label);

    const slotPredictions = predictions.filter(prediction =>
      prediction.dayOffset === day.dayOffset && prediction.slotId === slot.id
    );
    slotPredictions.forEach((prediction, predictionIndex) => {
      const title = createSvgElement("title");
      title.textContent = `${slot.label}: ${prediction.direction === "N" ? "North outflow" : "South inflow"} ${prediction.low}–${prediction.high} knots`;
      const color = prediction.direction === "N" ? "var(--blue)" : "var(--amber)";
      const overlapOffset = (predictionIndex - (slotPredictions.length - 1) / 2) * 6;
      const bar = createSvgElement("rect", {
        x: center - 5 + overlapOffset,
        y: y(prediction.high),
        width: 10,
        height: Math.max(2, y(prediction.low) - y(prediction.high)),
        rx: 2,
        fill: color,
        "fill-opacity": .85
      });
      bar.append(title);
      preview.append(bar);
    });
  });

  return preview;
}

function renderLabelGrids() {
  if (!labelGrids) return;
  labelGrids.replaceChildren();
  days.forEach(day => {
    const daySection = document.createElement("section");
    daySection.className = "label-day";
    const heading = document.createElement("h3");
    heading.className = "label-day-heading";
    const headingText = document.createElement("span");
    headingText.className = "label-day-name";
    headingText.textContent = day.label;
    const date = document.createElement("span");
    date.className = "label-day-date";
    date.textContent = ` · ${day.dateLabel}`;
    headingText.append(date);
    heading.append(headingText, createDayGraphPreview(day));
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
      const currentDefaults = new Map(phraseAnnotations.map(annotation => [annotation.id, annotation]));
      const previousDefaults = new Map(buildPhraseAnnotations(sourceData.forecast, { extendTimedTransitions: false })
        .map(annotation => [annotation.id, annotation]));
      phraseAnnotations = draft.phraseAnnotations.map(annotation => {
        const previous = previousDefaults.get(annotation.id);
        const current = currentDefaults.get(annotation.id);
        const unchanged = previous && current && annotation.phrase === previous.phrase &&
          annotation.sourceText === previous.sourceText && annotation.sourceStart === previous.sourceStart &&
          annotation.sourceEnd === previous.sourceEnd && JSON.stringify(annotation.targets) === JSON.stringify(previous.targets);
        return unchanged ? { ...annotation, targets: current.targets } : annotation;
      });
      sourcePairRanges = Array.isArray(draft.sourcePairRanges) ? draft.sourcePairRanges : [];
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
    localStorage.setItem(draftStorageKey(), JSON.stringify({ actualLabels, phraseAnnotations, sourcePairRanges }));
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
    sourcePairRanges,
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

function exportCorrections() {
  const source = String(sourceData.forecast.windsText ?? "");
  const rules = new Map();
  let hasConflictingRules = false;
  let hasUnsupportedTarget = false;
  let hasUnsupportedWording = false;
  phraseAnnotations.forEach(annotation => {
    const matchText = annotation.sourceText.trim();
    const sourceWeekday = matchText.match(
      /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i
    )?.[1];
    const sourceSpan = Number.isInteger(annotation.sourceStart) &&
      Number.isInteger(annotation.sourceEnd)
      ? source.slice(annotation.sourceStart, annotation.sourceEnd)
      : "";
    const sourceRange = sourceSpan.match(
      /\b(northerly outflow|southerly inflow)\s+(\d+)\s+to\s+(\d+)(?:\s+knots)?\b/i
    );
    const direction = sourceRange?.[1].toLowerCase().startsWith("northerly") ? "N" : "S";
    const hasSourceSpan = sourceSpan.includes(matchText) && sourceRange &&
      direction === annotation.direction &&
      Number(sourceRange[2]) === annotation.low && Number(sourceRange[3]) === annotation.high;
    if (matchText && hasSourceSpan && annotation.targets.some(target => target.slots.length)) {
      const rangeStart = annotation.sourceStart + sourceRange.index;
      const following = source.slice(rangeStart);
      const nextRange = following.slice(sourceRange[0].length).search(
        /\b(?:northerly outflow|southerly inflow)\s+\d+\s+to\s+\d+\b/i
      );
      const segment = nextRange < 0 ? following : following.slice(0, sourceRange[0].length + nextRange);
      if (!segment.toLowerCase().includes(matchText.toLowerCase())) {
        hasUnsupportedWording = true;
        return;
      }
    }
    if (matchText && hasSourceSpan && annotation.targets.some(target =>
      target.slots.length && target.dayOffset > 6
    )) {
      hasUnsupportedTarget = true;
      return;
    }
    const targets = annotation.targets
      .filter(target => target.slots.length)
      .map(target => {
        const targetDate = new Date(issueDate.getTime() + target.dayOffset * 86400000);
        const targetWeekday = WEEKDAYS[targetDate.getUTCDay()];
        const slots = [...target.slots];
        return sourceWeekday?.toLowerCase() === targetWeekday.toLowerCase() && target.dayOffset <= 6
          ? { dayOfWeek: targetWeekday, slots }
          : { dayOffset: target.dayOffset, slots };
      });
    if (!matchText || !hasSourceSpan || !targets.length) return;

    const rule = {
      matchText,
      direction: annotation.direction,
      low: annotation.low,
      high: annotation.high,
      targets
    };
    const key = JSON.stringify([
      matchText.toLowerCase(),
      annotation.direction,
      annotation.low,
      annotation.high
    ]);
    const existing = rules.get(key);
    if (existing && JSON.stringify(existing.targets) !== JSON.stringify(rule.targets)) {
      hasConflictingRules = true;
      return;
    }
    rules.set(key, rule);
  });

  if (hasConflictingRules) {
    setStatus("The same source wording and wind range have conflicting target slots. Use more specific source wording before exporting.", "error");
    return;
  }

  if (hasUnsupportedTarget) {
    setStatus("Parser correction rules support targets within six days of the forecast issue date.", "error");
    return;
  }

  if (hasUnsupportedWording) {
    setStatus("Parser corrections cannot match wording before its wind range. Export training JSON to keep this pairing.", "error");
    return;
  }

  if (!rules.size) {
    setStatus("No corrections to export. Select exact source wording for a range and assign its day/time slots.", "error");
    return;
  }

  const payload = {
    schemaVersion: 1,
    sourceIssueDate: issueDate.toISOString().slice(0, 10),
    rules: [...rules.values()]
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "howe-sound-forecast-corrections.json";
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
  setStatus(
    `Exported ${rules.size} correction rule${rules.size === 1 ? "" : "s"}. Review and merge approved rules into data/forecast-corrections.json.`,
    "success"
  );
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
      sourcePairRanges = Array.isArray(existing.sourcePairRanges) ? existing.sourcePairRanges : [];
      if (existing.phraseAnnotations) {
        phraseAnnotations = restoreSourcePositions(existing.phraseAnnotations, sourceData.forecast);
      }
      predictions = buildPredictions(phraseAnnotations);
      days = buildDays();
      renderSourceForecast(buildSourceForecastText(sourceData.forecast));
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
  selectingAnnotationId = null;
  sourceText.classList.remove("selecting-wording");
  if (sourceSelectionStatus) sourceSelectionStatus.textContent = "";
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
    sourcePairRanges = [];
    predictions = buildPredictions(phraseAnnotations);
    days = buildDays();
    actualLabels = {};
    loadDraft();
    phraseAnnotations = restoreSourcePositions(phraseAnnotations, data.forecast);
    predictions = buildPredictions(phraseAnnotations);
    days = buildDays();

    const issuedLabel = data.forecast.issuedAt || "Issue time unavailable";
    const warningLabel = data.forecast.galeWarning ? " · Gale warning in effect" : "";
    issueTime.textContent = `${issuedLabel} · forecast day: ${WEEKDAYS[issueDate.getUTCDay()]}${warningLabel}`;
    renderSourceForecast(buildSourceForecastText(data.forecast) || "Forecast text unavailable.");
    renderPhraseMappings();
    renderModelPlot();
    renderLabelGrids();
    if (!trainingStatus.classList.contains("error")) {
      setStatus("", "");
    }
  } catch (error) {
    issueTime.textContent = "Forecast unavailable";
    renderSourceForecast(error.message);
    modelPlot.replaceChildren();
    plotAxis.replaceChildren();
    phraseMappings?.replaceChildren();
    labelGrids?.replaceChildren();
    setStatus(`Could not load forecast: ${error.message}`, "error");
  }
}

document.querySelector("#reload-forecast").addEventListener("click", loadForecast);
plotScroll.addEventListener("scroll", syncPlotAxis, { passive: true });
sourceText.addEventListener("pointerup", () => window.setTimeout(applySourceSelection, 0));
sourceText.addEventListener("keyup", applySourceSelection);
loadForecast();
