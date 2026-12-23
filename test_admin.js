"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const test = require("node:test");

function createWorkbench() {
  const element = {
    addEventListener() {},
    classList: { toggle() {}, remove() {} },
    querySelectorAll() { return []; }
  };
  const saved = new Map();
  const snapshot = {
    checkedAt: "2026-12-23T18:30:00Z",
    forecast: {
      issuedAt: "Issued 10:30 AM PCT 23 December 2026",
      windsText: "Wind northerly outflow 20 to 30 knots today.",
      periods: [{ label: "Today", direction: "N", low: 20, high: 30 }],
      extended: []
    }
  };
  let exported;
  const context = {
    snapshot,
    Blob,
    URL: { createObjectURL(blob) { exported = blob; return "blob:test"; }, revokeObjectURL() {} },
    window: { setTimeout() {} },
    document: {
      querySelector() { return element; },
      createElement() { return { click() {}, remove() {} }; },
      body: { append() {} }
    },
    localStorage: {
      setItem(key, value) { saved.set(key, value); },
      getItem(key) { return saved.get(key) ?? null; }
    }
  };
  vm.createContext(context);
  const script = fs.readFileSync("admin.js", "utf8")
    .split('document.querySelector("#reload-forecast").addEventListener')[0];
  vm.runInContext(`${script}
    sourceData = snapshot;
    issueDate = issueDateFrom(snapshot);
    sampleId = "test";
    phraseAnnotations = buildPhraseAnnotations(snapshot.forecast);
    predictions = buildPredictions(phraseAnnotations);
    days = buildDays();
    refreshPhrasePlot = () => { predictions = buildPredictions(phraseAnnotations); days = buildDays(); };
    highlightSourceAnnotation = () => {};
    setStatus = () => {};
  `, context);
  return { context, saved, getExport: () => exported };
}

test("the plot axis tracks horizontal scrolling and retains slot labels", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    document.createElementNS = (namespace, name) => ({
      name, attributes: {}, children: [], style: {},
      setAttribute(key, value) { this.attributes[key] = value; },
      append(child) { this.children.push(child); }
    });
    plotAxis.replaceChildren = function (child) { this.firstElementChild = child; };
    plotScroll.scrollLeft = 144;
    renderPlotAxis(2580, 48, 72, () => true);
    const axis = plotAxis.firstElementChild;
    const morning = axis.children.find(child => child.textContent === "Morning");
    [axis.style.transform, axis.children.length, morning.attributes.x, morning.attributes["font-weight"],
      morning.attributes.y, axis.children[0].attributes.y];
  `, context);
  assert.equal(result[0], "translateX(-144px)");
  assert.equal(result[1], 42);
  assert.equal(result[2], "156");
  assert.equal(result[3], "700");
  assert.equal(result[4], "12");
  assert.equal(result[5], "31");
});

test("dragging a range moves and saves its placement with exact source wording", () => {
  const { context, saved } = createWorkbench();
  const listeners = {};
  context.group = {
    classList: { add() {}, remove() {} },
    setPointerCapture() {},
    setAttribute() {},
    removeAttribute() {},
    addEventListener(type, listener) { listeners[type] = listener; },
    removeEventListener() {}
  };
  context.svg = { viewBox: { baseVal: { width: 2520 } }, getBoundingClientRect() { return { width: 2520 }; } };
  vm.runInContext(`
    const prediction = predictions.find(item => item.annotationId === "near-term-0");
    startPlotDrag({ button: 0, pointerId: 1, clientX: 100, preventDefault() {} }, prediction, group, svg, 72);
  `, context);
  listeners.pointermove({ pointerId: 1, clientX: 172 });
  listeners.pointerup({ type: "pointerup", pointerId: 1, clientX: 172 });
  const draft = JSON.parse(saved.values().next().value);
  const annotation = draft.phraseAnnotations.find(item => item.id === "near-term-0");
  assert.ok(annotation.targets.some(target => target.dayOffset === 0 && target.slots.includes("noon")));
  assert.ok(!annotation.targets.some(target => target.dayOffset === 0 && target.slots.includes("morning")));
  assert.ok(context.snapshot.forecast.windsText.slice(annotation.sourceStart, annotation.sourceEnd).includes(annotation.sourceText));
});

test("cancelled drags and occupied destinations do not remove placements", () => {
  const { context, saved } = createWorkbench();
  const listeners = {};
  context.group = {
    classList: { add() {}, remove() {} },
    setPointerCapture() {},
    setAttribute() {},
    removeAttribute() {},
    addEventListener(type, listener) { listeners[type] = listener; },
    removeEventListener() {}
  };
  context.svg = { viewBox: { baseVal: { width: 2520 } }, getBoundingClientRect() { return { width: 2520 }; } };
  vm.runInContext(`
    const prediction = predictions[0];
    startPlotDrag({ button: 0, pointerId: 1, clientX: 100, preventDefault() {} }, prediction, group, svg, 72);
  `, context);
  listeners.pointercancel({ type: "pointercancel", pointerId: 1, clientX: 172 });
  assert.equal(saved.size, 0);
  const result = vm.runInContext(`
    const annotation = phraseAnnotations.find(item => item.id === prediction.annotationId);
    annotation.targets[0].slots.push("noon");
    const before = JSON.stringify(annotation.targets);
    const destination = prediction.dayOffset * TIME_SLOTS.length + TIME_SLOTS.findIndex(slot => slot.id === "noon");
    const moved = movePlotPrediction(prediction, destination);
    [moved, before === JSON.stringify(annotation.targets)];
  `, context);
  assert.equal(result[0], false);
  assert.equal(result[1], true);
  assert.equal(saved.size, 0);
});

test("moved near-term placements are included in correction exports", async () => {
  const { context, getExport } = createWorkbench();
  vm.runInContext(`
    movePlotPrediction(predictions[0], 2);
    exportCorrections();
  `, context);
  const payload = JSON.parse(await getExport().text());
  assert.equal(payload.rules[0].matchText, "northerly outflow 20 to 30 knots today");
  assert.deepEqual(payload.rules[0].targets, [{ dayOffset: 0, slots: ["noon"] }]);
});

test("the earlier forecast wins when overlapping phrases are equally explicit", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    const original = phraseAnnotations[0];
    const duplicate = { ...original, id: "duplicate" };
    buildPredictions([original, duplicate]).map(item => item.annotationId).join(",");
  `, context);
  assert.equal(result, "near-term-0");
});

test("an explicit time wins over an ambiguous forecast in the same period", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    const original = phraseAnnotations[0];
    const explicit = { ...original, id: "explicit", phrase: "Morning" };
    [buildPredictions([original, explicit])[0].annotationId,
      buildPredictions([explicit, original])[0].annotationId];
  `, context);
  assert.equal(result[0], "explicit");
  assert.equal(result[1], "explicit");
});

test("untimed diminishing and increasing transitions stay later on the previous forecast day", () => {
  for (const transition of ["diminishing", "increasing"]) {
    const { context } = createWorkbench();
    context.transition = transition;
    const result = vm.runInContext(`
      snapshot.forecast.windsText = "Wind northerly outflow 10 to 20 Thursday morning " + transition + " to northerly outflow 20 to 30.";
      snapshot.forecast.periods = [
        { label: "Today", direction: "N", low: 10, high: 20 },
        { label: "Forecast period", direction: "N", low: 20, high: 30 }
      ];
      const annotations = buildPhraseAnnotations(snapshot.forecast);
      [annotations[0].targets[0].dayOffset, annotations[0].targets[0].slots[0],
        annotations[1].targets[0].dayOffset, annotations[1].targets[0].slots[0]];
    `, context);
    assert.equal(result[0], 1);
    assert.equal(result[1], "morning");
    assert.equal(result[2], 1);
    assert.equal(result[3], "noon");
  }
});

test("explicit timing overrides same-day transition inference", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    snapshot.forecast.windsText = "Wind northerly outflow 10 to 20 Thursday morning increasing to northerly outflow 20 to 30 Friday morning.";
    snapshot.forecast.periods = [
      { label: "Today", direction: "N", low: 10, high: 20 },
      { label: "Friday morning", direction: "N", low: 20, high: 30 }
    ];
    const annotations = buildPhraseAnnotations(snapshot.forecast);
    [annotations[1].targets[0].dayOffset, annotations[1].targets[0].slots[0]];
  `, context);
  assert.equal(result[0], 2);
  assert.equal(result[1], "morning");
});

test("an untimed transition after evening is not moved to the next day", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    snapshot.forecast.windsText = "Wind northerly outflow 10 to 20 Thursday evening diminishing to northerly outflow 5 to 15.";
    snapshot.forecast.periods = [
      { label: "Today", direction: "N", low: 10, high: 20 },
      { label: "Forecast period", direction: "N", low: 5, high: 15 }
    ];
    buildPhraseAnnotations(snapshot.forecast)[1].targets.length;
  `, context);
  assert.equal(result, 0);
});

test("an untimed extended transition follows its preceding range on the same day", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    snapshot.forecast.extended = [{
      day: "Saturday", text: "Wind northerly outflow 30 knots diminishing to northerly outflow 5 to 15.",
      periods: [
        { direction: "N", timeOfDay: "Morning", low: 30, high: 30 },
        { direction: "N", timeOfDay: "Forecast period", low: 5, high: 15 }
      ]
    }];
    const annotations = buildPhraseAnnotations(snapshot.forecast).filter(item => item.id.startsWith("extended-"));
    [annotations[0].targets[0].dayOffset, annotations[0].targets[0].slots[0],
      annotations[1].targets[0].dayOffset, annotations[1].targets[0].slots[0]];
  `, context);
  assert.equal(result[0], 3);
  assert.equal(result[1], "morning");
  assert.equal(result[2], 3);
  assert.equal(result[3], "noon");
});

test("an afternoon transition continues through the evening on the same day", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    snapshot.forecast.extended = [{
      day: "Friday", text: "Wind northerly outflow 15 knots becoming southerly inflow 10 to 15 in the afternoon.",
      periods: [
        { direction: "N", timeOfDay: "Morning", low: 15, high: 15 },
        { direction: "S", timeOfDay: "Afternoon", low: 10, high: 15 }
      ]
    }];
    const annotations = buildPhraseAnnotations(snapshot.forecast).filter(item => item.id.startsWith("extended-"));
    [annotations[0].targets[0].dayOffset, annotations[0].targets[0].slots.join(","),
      annotations[1].targets[0].dayOffset, annotations[1].targets[0].slots.join(",")];
  `, context);
  assert.equal(result[0], 2);
  assert.equal(result[1], "morning");
  assert.equal(result[2], 2);
  assert.equal(result[3], "afternoon,evening");
});

test("a later explicit transition replaces the previous forecast from that time", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    snapshot.forecast.extended = [{
      day: "Friday", text: "Wind northerly outflow 15 knots becoming southerly inflow 10 to 15 in the afternoon becoming northerly outflow 20 knots in the evening.",
      periods: [
        { direction: "N", timeOfDay: "Morning", low: 15, high: 15 },
        { direction: "S", timeOfDay: "Afternoon", low: 10, high: 15 },
        { direction: "N", timeOfDay: "Evening", low: 20, high: 20 }
      ]
    }];
    buildPhraseAnnotations(snapshot.forecast).filter(item => item.id.startsWith("extended-"))
      .map(item => item.targets[0].slots.join(",")).join("|");
  `, context);
  assert.equal(result, "morning|afternoon|evening");
});

test("a timed near-term transition also continues into the evening", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    snapshot.forecast.windsText = "Wind northerly outflow 10 to 20 knots becoming southerly inflow 10 to 15 this afternoon.";
    snapshot.forecast.periods = [
      { label: "Today", direction: "N", low: 10, high: 20 },
      { label: "This afternoon", direction: "S", low: 10, high: 15 }
    ];
    buildPhraseAnnotations(snapshot.forecast)[1].targets[0].slots.join(",");
  `, context);
  assert.equal(result, "afternoon,evening");
});

test("loading an older draft updates untouched defaults but keeps manual placements", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    snapshot.forecast.extended = [{
      day: "Friday", text: "Wind northerly outflow 15 knots becoming southerly inflow 10 to 15 in the afternoon.",
      periods: [
        { direction: "N", timeOfDay: "Morning", low: 15, high: 15 },
        { direction: "S", timeOfDay: "Afternoon", low: 10, high: 15 }
      ]
    }];
    const oldDraft = buildPhraseAnnotations(snapshot.forecast, { extendTimedTransitions: false });
    oldDraft.find(item => item.id.startsWith("extended-")).targets[0].slots = ["noon"];
    localStorage.setItem(draftStorageKey(), JSON.stringify({ actualLabels: {}, phraseAnnotations: oldDraft }));
    phraseAnnotations = buildPhraseAnnotations(snapshot.forecast);
    loadDraft();
    phraseAnnotations.filter(item => item.id.startsWith("extended-"))
      .map(item => item.targets[0].slots.join(",")).join("|");
  `, context);
  assert.equal(result, "noon|afternoon,evening");
});

test("moving a forecast into an occupied period replaces that period", () => {
  const { context, saved } = createWorkbench();
  const result = vm.runInContext(`
    const original = phraseAnnotations[0];
    const other = { ...original, id: "other", phrase: "Noon", targets: [{ dayOffset: 0, slots: ["noon"] }] };
    phraseAnnotations.push(other);
    predictions = buildPredictions(phraseAnnotations);
    const moved = movePlotPrediction(predictions.find(item => item.annotationId === original.id), 2);
    [moved, predictions.length, predictions[0].annotationId, other.targets[0].slots.length];
  `, context);
  assert.equal(result[0], true);
  assert.equal(result[1], 1);
  assert.equal(result[2], "near-term-0");
  assert.equal(result[3], 0);
  assert.equal(saved.size, 1);
});

test("source outlines separate forecast phrases without reusing time wording", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    function fakeElement() {
      return {
        children: [], dataset: {},
        setAttribute() {}, addEventListener() {},
        append(...items) { this.children.push(...items); },
        replaceChildren(...items) { this.children = items; }
      };
    }
    document.createElement = fakeElement;
    document.createTextNode = text => ({ textContent: text });
    sourceText.children = [];
    sourceText.append = function (...items) { this.children.push(...items); };
    sourceText.replaceChildren = function (...items) { this.children = items; };
    updateSourceTimeTooltips = () => {};
    renderSourceForecast("Wind northerly outflow 20 to 30 this morning. Wind southerly inflow 10 to 15 this afternoon.");
    sourceText.children.filter(item => item.className === "source-time-direction-pair").map(item => ({
      start: Number(item.dataset.sourceStart),
      end: Number(item.dataset.sourceEnd),
      types: item.children.filter(child => child.className?.startsWith("source-highlight ")).map(child => child.className)
    }));
  `, context);
  assert.equal(result.length, 2);
  assert.ok(result[0].end <= result[1].start);
  for (const segment of result) {
    assert.deepEqual(Array.from(segment.types), ["source-highlight direction", "source-highlight speed", "source-highlight time"]);
  }
});

test("a source phrase without a time does not borrow one from its neighbor", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    document.createElement = () => ({ children: [], dataset: {}, setAttribute() {}, addEventListener() {}, append(...items) { this.children.push(...items); } });
    document.createTextNode = text => ({ textContent: text });
    sourceText.children = [];
    sourceText.append = function (...items) { this.children.push(...items); };
    sourceText.replaceChildren = function (...items) { this.children = items; };
    updateSourceTimeTooltips = () => {};
    renderSourceForecast("Wind northerly outflow 20 to 30 diminishing to northerly outflow 10 to 20 early this afternoon. Wind northerly outflow 10 to 20 tonight.");
    sourceText.children.filter(item => item.className === "source-time-direction-pair").map(item =>
      item.children.filter(child => child.className === "source-highlight time").map(child => child.textContent)
    );
  `, context);
  assert.equal(result.length, 3);
  assert.equal(result[0].length, 0);
  assert.equal(result[1][0], "early this afternoon");
  assert.equal(result[2][0], "tonight");
});

test("outline boundaries snap to words without overlapping adjacent phrases", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    const text = "one two three four";
    const ranges = [{ start: 0, end: 7 }, { start: 8, end: 18 }];
    const extended = resizedSourcePair(ranges, 0, "end", 18, text);
    const shortened = resizedSourcePair(ranges, 1, "start", 13, text);
    [extended[0].end, extended[1].start, shortened[1].start, ranges[1].start];
  `, context);
  assert.equal(result[0], 8);
  assert.equal(result[1], 8);
  assert.equal(result[2], 13);
  assert.equal(result[3], 8);
});

test("resizing a source outline updates the pairing and saves its boundaries", () => {
  const { context, saved } = createWorkbench();
  const result = vm.runInContext(`
    snapshot.forecast.windsText = "Wind northerly outflow 20 to 30 knots today afternoon.";
    phraseAnnotations = buildPhraseAnnotations(snapshot.forecast);
    const text = buildSourceForecastText(snapshot.forecast);
    sourcePairRanges = [{ start: 5, end: text.indexOf(" afternoon"), anchor: 5 }];
    renderSourceForecast = () => {};
    const updated = applySourcePairBoundary(0, "end", text.length);
    [updated, predictions[0]?.slotId, phraseAnnotations[0].sourceText, sourcePairRanges[0].end];
  `, context);
  assert.equal(result[0], true);
  assert.equal(result[1], "afternoon");
  assert.equal(result[2], "northerly outflow 20 to 30 knots today afternoon.");
  assert.equal(result[3], context.snapshot.forecast.windsText.length);
  const draft = JSON.parse(saved.values().next().value);
  assert.equal(draft.sourcePairRanges[0].end, result[3]);
  assert.equal(draft.phraseAnnotations[0].targets[0].slots[0], "afternoon");
});

test("removing required wording leaves the forecast unplotted until restored", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    const text = buildSourceForecastText(snapshot.forecast);
    sourcePairRanges = [{ start: 5, end: text.length - 1, anchor: 5 }];
    renderSourceForecast = () => {};
    applySourcePairBoundary(0, "end", text.indexOf(" today"));
    const missing = predictions.length;
    applySourcePairBoundary(0, "end", text.length);
    [missing, predictions.length, predictions[0]?.slotId];
  `, context);
  assert.equal(result[0], 0);
  assert.equal(result[1], 1);
  assert.equal(result[2], "morning");
});

test("the knots unit is optional when a pairing includes direction and speed", () => {
  const { context } = createWorkbench();
  const result = vm.runInContext(`
    snapshot.forecast.windsText = "Today northerly outflow 20 to 30 knots.";
    phraseAnnotations = buildPhraseAnnotations(snapshot.forecast);
    const text = buildSourceForecastText(snapshot.forecast);
    sourcePairRanges = [{ start: 0, end: text.length, anchor: text.indexOf("northerly") }];
    renderSourceForecast = () => {};
    applySourcePairBoundary(0, "end", text.indexOf(" knots"));
    [predictions.length, predictions[0]?.low, predictions[0]?.high];
  `, context);
  assert.equal(result[0], 1);
  assert.equal(result[1], 20);
  assert.equal(result[2], 30);
});

test("correction export rejects wording before its wind range", () => {
  const { context, getExport } = createWorkbench();
  vm.runInContext(`
    snapshot.forecast.windsText = "Today northerly outflow 20 to 30 knots.";
    phraseAnnotations = buildPhraseAnnotations(snapshot.forecast);
    const text = buildSourceForecastText(snapshot.forecast);
    const anchor = text.indexOf("northerly");
    sourcePairRanges = [{ start: anchor, end: text.length, anchor }];
    renderSourceForecast = () => {};
    applySourcePairBoundary(0, "start", 0);
    exportCorrections();
  `, context);
  assert.equal(getExport(), undefined);
});

test("dragging an outline handle applies the dropped word boundary", () => {
  const { context, saved } = createWorkbench();
  const listeners = {};
  const classes = new Set();
  const handle = {
    style: {},
    classList: { add(value) { classes.add(value); }, remove(value) { classes.delete(value); } },
    setAttribute() {}, setPointerCapture() {},
    addEventListener(type, listener) { listeners[type] = listener; },
    removeEventListener() {}
  };
  context.testHandle = handle;
  vm.runInContext(`
    snapshot.forecast.windsText = "Wind northerly outflow 20 to 30 knots today afternoon.";
    phraseAnnotations = buildPhraseAnnotations(snapshot.forecast);
    const text = buildSourceForecastText(snapshot.forecast);
    sourcePairRanges = [{ start: 5, end: text.indexOf(" afternoon"), anchor: 5 }];
    renderSourceForecast = () => {};
    document.createElement = () => testHandle;
    sourceText.contains = () => true;
    document.caretPositionFromPoint = () => ({ offsetNode: {}, offset: 0 });
    document.createRange = () => ({ selectNodeContents() {}, setEnd() {}, toString() { return text; } });
    createSourceBoundaryHandle(0, "end");
  `, context);
  listeners.pointerdown({ button: 0, pointerId: 7, clientX: 10, clientY: 10, preventDefault() {}, stopPropagation() {} });
  listeners.pointermove({ pointerId: 7, clientX: 20, clientY: 10 });
  listeners.pointerup({ type: "pointerup", pointerId: 7, clientX: 20, clientY: 10 });
  assert.equal(classes.has("is-dragging"), false);
  assert.equal(handle.style.transform, "");
  assert.equal(JSON.parse(saved.values().next().value).phraseAnnotations[0].targets[0].slots[0], "afternoon");
  vm.runInContext(`sourcePairRanges = []; phraseAnnotations = buildPhraseAnnotations(snapshot.forecast); loadDraft();`, context);
  assert.equal(vm.runInContext("sourcePairRanges[0].end", context), context.snapshot.forecast.windsText.length);
});

test("cancelling an outline drag restores the handle without saving", () => {
  const { context, saved } = createWorkbench();
  const listeners = {};
  const classes = new Set();
  context.testHandle = {
    style: {},
    classList: { add(value) { classes.add(value); }, remove(value) { classes.delete(value); } },
    setAttribute() {}, setPointerCapture() {},
    addEventListener(type, listener) { listeners[type] = listener; },
    removeEventListener() {}
  };
  vm.runInContext(`document.createElement = () => testHandle; createSourceBoundaryHandle(0, "end");`, context);
  listeners.pointerdown({ button: 0, pointerId: 7, clientX: 10, clientY: 10, preventDefault() {}, stopPropagation() {} });
  listeners.pointermove({ pointerId: 7, clientX: 20, clientY: 10 });
  listeners.pointercancel({ type: "pointercancel", pointerId: 7 });
  assert.equal(classes.has("is-dragging"), false);
  assert.equal(context.testHandle.style.transform, "");
  assert.equal(saved.size, 0);
});