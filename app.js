import {activeSlot, buildQueue, tracksForGroup} from "./schedule.js";

const element = (id) => document.getElementById(id);
const audio = element("audio");
const seek = element("seek");
const elQueue = element("queue");
const browseResults = element("browse-results");
const mediaSession = typeof navigator === "undefined" ? undefined : navigator.mediaSession;
const clockFormat = new Intl.DateTimeFormat("ta-IN", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const numberFormat = new Intl.NumberFormat("ta-IN");
const books = {1:"முதல் திருமுறை",2:"இரண்டாம் திருமுறை",3:"மூன்றாம் திருமுறை",
  4:"நான்காம் திருமுறை",5:"ஐந்தாம் திருமுறை",6:"ஆறாம் திருமுறை",7:"ஏழாம் திருமுறை",8:"எட்டாம் திருமுறை",9:"ஒன்பதாம் திருமுறை"};

let schedule;
let catalog;
let available = [];
let currentQueue;
let commonTracks = [];
let queueView = "timed";
let playback = {mode: "timed", filter: "", fromStart: false};
let browseTracks = [];
const pannFilters = {timed: "", common: ""};
const queueNames = {timed: "இந்நேரப் பாடல்கள்", common: "பொதுப்பண்", browse: "பாடல் தேடல்"};
let selected;
let selectionPinned = false;
let sourceFiles = null;
let objectURL;
let loadNumber = 0;
let startTimer;
let starting = false;
let automaticFailuresLeft = 0;
const START_TIMEOUT_MS = 20_000;
const AUTOMATIC_ATTEMPTS = 3;
let wanted = false;
let recovering = false;
let pendingPosition = 0;
let played = false;
let lastSaved = 0;
let resumeRecord;
let failed = new Set();
const shuffleKey = "thirumurai-timed-shuffle";
let shuffleTimed = false;
let shuffledQueue;
const durations = new Map();
const rows = new Map();

function status(message = "", offerRecovery = false) {
  element("status").textContent = message;
  recovering = offerRecovery;
  element("recovery").hidden = !offerRecovery;
}

function names(group) {
  return [...group.panns.map((id) => schedule.names[id]),
    ...(group.meters ?? []).map((id) => schedule.meters[id])].join(", ");
}

function trackPann(track) {
  return track?.pann ?? track?.listening_pann ?? track?.meter ?? "unknown";
}

function pannName(key) {
  return schedule.names[key] ?? schedule.meters[key] ?? "பண் குறிப்பிடப்படவில்லை";
}

function trackPannLabel(track) {
  return [track.pann && pannName(track.pann),
    !track.pann && track.listening_pann && `${pannName(track.listening_pann)} (கேட்பதற்கான பரிந்துரை)`,
    track.meter && `${pannName(track.meter)} (பாடல் வகை)`].filter(Boolean).join(" · ")
    || "பண் குறிப்பிடப்படவில்லை";
}

function listTracks(mode) {
  return mode === "common" ? commonTracks : currentQueue?.tracks ?? [];
}

function byPann(tracks, filter) {
  return filter ? tracks.filter((track) => trackPann(track) === filter || track.meter === filter) : tracks;
}

function queueTracks() {
  if (playback.mode === "browse") return playback.tracks;
  const source = listTracks(playback.mode);
  if (playback.mode !== "timed" || !shuffleTimed) return byPann(source, playback.filter);

  if (shuffledQueue?.source !== source || shuffledQueue.filter !== playback.filter) {
    const order = [...byPann(source, playback.filter)];
    // Keep the current song at the front of a new shuffle, then shuffle the rest.
    const current = playback.fromStart ? -1 : order.findIndex((track) => track.id === selected?.id);
    if (current > 0) [order[0], order[current]] = [order[current], order[0]];
    const first = current < 0 ? 0 : 1;
    for (let i = order.length - 1; i > first; i--) {
      const j = first + Math.floor(Math.random() * (i - first + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    if (playback.fromStart && order.length > 1 && order[0].id === selected?.id) {
      const j = 1 + Math.floor(Math.random() * (order.length - 1));
      [order[0], order[j]] = [order[j], order[0]];
    }
    shuffledQueue = {source, filter: playback.filter, order};
  }
  return shuffledQueue.order;
}

function adjacentTrack(step) {
  const tracks = queueTracks();
  const index = playback.fromStart ? -1 : tracks.findIndex((track) => track.id === selected?.id);
  const start = index < 0 && step < 0 ? 0 : index;
  for (let offset = 1; offset <= tracks.length; offset++) {
    const track = tracks[(start + step * offset + tracks.length) % tracks.length];
    if (!failed.has(track.id)) return track;
  }
}

function pannButtons(container, keys, tracks, canFilter) {
  const filters = canFilter ? ["", ...keys] : keys;
  container.replaceChildren(...filters.map((key) => {
    const count = byPann(tracks, key).length;
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.pann = key;
    button.disabled = !canFilter || count === 0;
    button.textContent = `${key ? pannName(key) : "அனைத்தும்"} (${numberFormat.format(count)})`;
    if (canFilter) button.setAttribute("aria-pressed", String(pannFilters[queueView] === key));
    return button;
  }));
}

function updateQueuePanns() {
  const {slot, kind, tracks} = currentQueue;
  const timed = queueView === "timed";
  const fallback = timed && kind !== "timed";
  const group = timed ? (kind === "timed" ? slot : schedule[kind]) : schedule.common;
  const keys = [...group.panns, ...(group.meters ?? [])];
  pannButtons(element("slot-options"), fallback ? [...slot.panns, ...(slot.meters ?? [])] : [], [], false);
  const explanation = element("fallback-note");
  explanation.hidden = !fallback;
  explanation.textContent = fallback ? (tracks.length
    ? `இந்நேரப் பண்களுக்கு ஒலிப்பதிவு இல்லை. ${kind === "night" ? "இராப்பண்" : "பொதுப்பண்"} பட்டியல் காட்டப்படுகிறது.`
    : "இந்நேரத்திற்கோ மாற்றுப் பண்களுக்கோ ஒலிப்பதிவு இல்லை.") : "";
  pannButtons(element("queue-panns"), keys, listTracks(queueView), true);
}

function timeLabel(value) {
  if (!Number.isFinite(value) || value < 0) return "—";
  const seconds = Math.floor(value);
  return [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, "0")).join(":");
}

function trackDuration(track) {
  return track ? durations.get(track.id) ?? track.seconds : null;
}

function updateProgress() {
  const duration = audio.hasAttribute("src") && Number.isFinite(audio.duration)
    ? audio.duration : trackDuration(selected);
  const position = pendingPosition || (audio.hasAttribute("src") ? audio.currentTime : 0);
  element("elapsed").textContent = timeLabel(position);
  element("duration").textContent = timeLabel(duration);
  seek.disabled = !audio.hasAttribute("src") || !Number.isFinite(audio.duration) || audio.duration <= 0;
  seek.max = duration > 0 ? duration : 1;
  seek.value = position;
  seek.setAttribute("aria-valuetext", timeLabel(position));
}

function renderTrack() {
  element("song-title").textContent = selected?.title ?? "தேர்ந்த பட்டியலில் பாடல் இல்லை";
  const dockTitle = element("dock-title");
  dockTitle.hidden = !selected;
  dockTitle.textContent = selected?.title ?? "";
  const origin = element("queue-origin");
  origin.hidden = !selected;
  const queueName = queueNames[playback.mode];
  origin.textContent = selected ? `இயங்கும் பட்டியல் · ${queueName}${playback.filter ? ` · ${pannName(playback.filter)}` : ""}` : "";
  element("author").textContent = selected?.author ?? "—";
  element("singer").textContent = selected?.singer ?? "—";
  element("hymn").textContent = selected ? `${books[selected.book]} · ${selected.id}` : "—";
  const recommendation = !selected?.pann && selected?.listening_pann;
  const meterOnly = !selected?.pann && !recommendation && selected?.meter;
  element("song-pann-label").textContent = recommendation ? "கேட்பதற்கான பரிந்துரை" : meterOnly ? "பாடல் வகை" : "பாடலின் பண்";
  element("song-pann").textContent = selected
    ? [pannName(trackPann(selected)), !meterOnly && selected.meter && `${pannName(selected.meter)} (பாடல் வகை)`]
        .filter(Boolean).join(" · ") : "—";
  element("original").href = selected?.url ?? "https://shaivam.org/audio-gallery/";
  if (mediaSession && typeof MediaMetadata === "function") {
    mediaSession.metadata = selected ? new MediaMetadata({
      title: selected.title, artist: selected.singer || selected.author,
      album: books[selected.book], artwork: [{src: "assets/nandhi.webp", type: "image/webp"}],
    }) : null;
  }
  updateProgress();
  updateControls();
}

function updateControls() {
  const shuffle = element("shuffle-timed");
  shuffle.hidden = queueView !== "timed";
  shuffle.disabled = !currentQueue?.tracks.length;
  shuffle.setAttribute("aria-pressed", String(shuffleTimed));
  const playing = wanted;
  const toggle = element("toggle");
  toggle.disabled = !selected;
  element("toggle-icon").textContent = playing ? "Ⅱ" : "▶";
  element("toggle-label").textContent = playing ? "இடைநிறுத்து" :
    pendingPosition || audio.hasAttribute("src") && audio.currentTime > 0 ? "தொடர்க" : "இயக்கு";
  const next = adjacentTrack(1);
  const previous = adjacentTrack(-1);
  element("next").disabled = !next || next.id === selected?.id && !playback.fromStart;
  element("prev").disabled = !previous || previous.id === selected?.id && !playback.fromStart;
  element("skip").disabled = element("next").disabled;
  element("up-next").hidden = !next || !selected;
  element("up-next-title").textContent = next?.title ?? "";
  if (mediaSession) mediaSession.playbackState = !selected ? "none" : audio.paused ? "paused" : "playing";
  for (const button of [...elQueue.querySelectorAll("button"), ...browseResults.querySelectorAll("button")]) {
    if (button.dataset.id === selected?.id) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
}

function renderQueueTabs() {
  for (const mode of ["timed", "common", "browse"]) {
    const button = element(`queue-tab-${mode}`);
    button.textContent = mode === "browse" ? queueNames[mode]
      : `${queueNames[mode]} (${numberFormat.format(listTracks(mode).length)})`;
    button.setAttribute("aria-pressed", String(queueView === mode));
    button.disabled = false;
  }
}

function renderQueue() {
  const tracks = byPann(listTracks(queueView), pannFilters[queueView]);
  element("queue-note").textContent = tracks.length
    ? `${numberFormat.format(tracks.length)} பாடல்கள்`
    : queueView === "common" ? "பொதுப்பண் ஒலிப்பதிவுகள் கிடைக்கவில்லை."
      : "இந்நேரத்திற்குப் பொருந்தும் ஒலிப்பதிவுகள் இல்லை.";
  if (tracks.length) {
    const counts = new Map();
    for (const track of tracks) counts.set(track.book, (counts.get(track.book) ?? 0) + 1);
    const breakdown = [...counts].sort(([a], [b]) => a - b).map(([book, count]) =>
      `${books[book]} (${numberFormat.format(count)})`);
    element("queue-note").textContent += ` · ${breakdown.join(", ")}`;
  }
  const buttons = tracks.map((track) => {
    const li = document.createElement("li");
    const button = document.createElement("button");
    const id = document.createElement("span");
    const title = document.createElement("span");
    button.type = "button";
    button.dataset.id = track.id;
    id.textContent = track.id;
    title.textContent = track.title;
    const tune = document.createElement("span");
    tune.className = "track-tune";
    tune.textContent = trackPannLabel(track);
    title.append(tune);
    button.append(id, title);
    li.append(button);
    return li;
  });
  elQueue.replaceChildren(...buttons);
}

function normalizeSearch(value) {
  return value.normalize("NFC").toLocaleLowerCase("ta")
    .replace(/[\u200c\u200d]/g, "")
    .replace(/[௦-௯]/g, (digit) => String(digit.charCodeAt(0) - 0x0be6))
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

function renderPannLibrary() {
  if (!catalog || queueView !== "browse") return;
  const book = element("browse-book").value;
  const pannFilter = element("browse-pann");
  const previous = pannFilter.value;
  const tracks = available.filter((track) => !book || String(track.book) === book);
  const keys = [...new Set(tracks.flatMap((track) => [trackPann(track), track.meter].filter(Boolean)))]
    .sort((a, b) => pannName(a).localeCompare(pannName(b), "ta"));
  pannFilter.replaceChildren(new Option("அனைத்துப் பண்கள்", ""),
    ...keys.map((key) => new Option(pannName(key), key)));
  pannFilter.value = keys.includes(previous) ? previous : "";

  const query = normalizeSearch(element("browse-search").value || "");
  const terms = query ? query.split(" ") : [];
  const hymn = query.match(/^(\d+) (\d+)$/);
  const filtered = byPann(tracks, pannFilter.value);
  browseTracks = filtered.filter((track) => {
    if (!terms.length) return true;
    if (hymn) {
      const [volume, number] = track.id.split(".");
      return Number(volume) === Number(hymn[1]) && Number(number) === Number(hymn[2]);
    }
    const text = normalizeSearch([track.id, track.title, track.singer, track.author, trackPannLabel(track)].join(" "));
    return terms.every((term) => text.includes(term));
  });
  element("browse-count").textContent = browseTracks.length ? `${numberFormat.format(browseTracks.length)} பாடல்கள்`
    : "தேடலுக்குப் பொருந்தும் பாடல்கள் இல்லை.";
  const rows = browseTracks.map((track) => {
    const row = document.createElement("li");
    const details = document.createElement("span");
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.id = track.id;
    button.textContent = `${track.id} · ${track.title}`;
    details.className = "track-tune";
    details.textContent = `${books[track.book]} · ${trackPannLabel(track)}`;
    button.append(details);
    row.append(button);
    return row;
  });
  browseResults.replaceChildren(...rows);
}

function renderSchedule() {
  for (const slot of [...schedule.slots, schedule.dawn]) {
    const row = document.createElement("tr");
    const time = document.createElement("td");
    const panns = document.createElement("td");
    time.textContent = `${slot.start}–${slot.end}`;
    panns.textContent = names(slot);
    if (slot === schedule.dawn) row.hidden = true;
    row.append(time, panns);
    element("schedule-rows").append(row);
    rows.set(slot, row);
  }
  element("common-note").textContent =
    `பொதுப்பண்: ${names(schedule.common)}. இராப்பண்: ${names(schedule.night)}.`;
}

function tick(force = false) {
  if (!schedule || !catalog) return;
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const dawn = element("dawn").checked;
  const clock = clockFormat.format(now);
  if (element("clock").textContent !== clock) element("clock").textContent = clock;
  const nextSlot = activeSlot(schedule, minutes, dawn);
  const slotChanged = currentQueue?.slot !== nextSlot;
  if (!force && !slotChanged) return;

  currentQueue = buildQueue(schedule, available, minutes, dawn);
  element("start-timed").disabled = !currentQueue.tracks.length;
  if (slotChanged) {
    pannFilters.timed = "";
    if (playback.mode === "timed") playback = {mode: "timed", filter: "", fromStart: selectionPinned};
  }
  if (force) commonTracks = tracksForGroup(available, schedule.common);
  for (const mode of ["timed", "common"]) {
    if (!byPann(listTracks(mode), pannFilters[mode]).length) pannFilters[mode] = "";
  }
  element("slot-pann").textContent = names(nextSlot);
  element("slot-time").textContent = `${nextSlot.start}–${nextSlot.end}`;
  for (const [slot, row] of rows) {
    if (slot === schedule.dawn) row.hidden = !dawn;
    if (slot === nextSlot) row.setAttribute("aria-current", "time");
    else row.removeAttribute("aria-current");
  }
  if (!selectionPinned) selected = queueTracks()[0];
  renderQueueTabs();
  if (queueView === "browse") {
    if (force) renderPannLibrary();
  } else if (force || queueView === "timed") {
    updateQueuePanns();
    renderQueue();
  }
  renderTrack();
}

function resumeKey() {
  return sourceFiles ? "thirumurai-local-resume" : "thirumurai-stream-resume";
}

function slotKey() {
  return currentQueue.slot === schedule.dawn ? "dawn" : currentQueue.slot.start;
}

function showResume() {
  try {
    resumeRecord = JSON.parse(localStorage.getItem(resumeKey()));
  } catch {
    resumeRecord = null;
  }
  const track = available.find((item) => item.id === resumeRecord?.id);
  if (!track || !Number.isFinite(resumeRecord.position) || resumeRecord.position < 0) resumeRecord = null;
  element("resume-panel").hidden = !resumeRecord;
  element("resume-description").textContent = resumeRecord ? `${track.title} · ${timeLabel(resumeRecord.position)}` : "";
}

function saveProgress(force = false) {
  if (!selected || !played || audio.ended || !audio.hasAttribute("src")) return;
  const now = Date.now();
  if (!force && now - lastSaved < 5000) return;
  lastSaved = now;
  try {
    localStorage.setItem(resumeKey(), JSON.stringify({
      id: selected.id,
      position: audio.currentTime,
      mode: playback.mode,
      filter: playback.filter,
      tracks: playback.mode === "browse" ? playback.tracks.map((track) => track.id) : undefined,
      fromStart: playback.fromStart,
      slot: slotKey(),
    }));
  } catch {
    // Listening still works when the browser blocks storage.
  }
}

function clearStart() {
  clearTimeout(startTimer);
  starting = false;
}

function clearAudio() {
  wanted = false;
  loadNumber++;
  clearStart();
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  if (objectURL) URL.revokeObjectURL(objectURL);
  objectURL = undefined;
}

function setTrackSource() {
  const previousURL = objectURL;
  objectURL = sourceFiles ? URL.createObjectURL(sourceFiles.get(selected.filename)) : undefined;
  audio.src = objectURL ?? selected.url;
  if (previousURL) URL.revokeObjectURL(previousURL);
}

async function play(automaticAttempts = 0) {
  if (!selected) return;
  selectionPinned = true;
  element("resume-panel").hidden = true;
  failed.delete(selected.id);
  if (!audio.hasAttribute("src")) setTrackSource();
  const attempt = ++loadNumber;
  clearStart();
  automaticFailuresLeft = automaticAttempts;
  wanted = true;
  starting = true;
  startTimer = setTimeout(() => {
    if (attempt === loadNumber && starting) failTrack("ஒலிப்பதிவு தொடங்க அதிக நேரம் ஆகிறது.");
  }, START_TIMEOUT_MS);
  status("ஒலிப்பதிவு ஏற்றப்படுகிறது…");
  updateControls();
  try {
    await audio.play();
    if (attempt !== loadNumber) return;
    clearStart();
    automaticFailuresLeft = 0;
    status();
    updateControls();
  } catch (error) {
    if (attempt !== loadNumber) return;
    if (error.name === "NotAllowedError" || error.name === "AbortError") {
      clearStart();
      automaticFailuresLeft = 0;
      wanted = false;
      status("தொடர, இயக்கு பொத்தானை அழுத்தவும்.");
      updateControls();
    } else {
      failTrack();
    }
  }
}

function selectTrack(track, autoplay, queue = playback, position = 0, automaticAttempts = 0) {
  if (!track) return;
  if (autoplay) {
    // Change src on the existing element and start it without an intermediate load().
    loadNumber++;
    clearStart();
  } else {
    clearAudio();
  }
  playback = {...queue, fromStart: Boolean(queue.fromStart)};
  selected = track;
  selectionPinned = true;
  played = false;
  pendingPosition = position;
  if (autoplay) setTrackSource();
  element("resume-panel").hidden = true;
  status();
  renderTrack();
  if (autoplay) void play(automaticAttempts);
}

function move(step, autoplay) {
  tick();
  const track = adjacentTrack(step);
  if (!track || track.id === selected?.id && !playback.fromStart) return;
  selectTrack(track, autoplay, {...playback, fromStart: false});
}

function failTrack(message = "இந்த ஒலிப்பதிவை இயக்க முடியவில்லை.") {
  if (!selected || !audio.hasAttribute("src")) return;
  saveProgress(true);
  pendingPosition = pendingPosition || audio.currentTime;
  failed.add(selected.id);
  const attempts = starting ? automaticFailuresLeft - 1 : 0;
  clearAudio();
  const next = attempts > 0 ? adjacentTrack(1) : undefined;
  if (next) {
    selectTrack(next, true, {...playback, fromStart: false}, 0, attempts);
    return;
  }
  status(message, true);
  updateProgress();
  updateControls();
}

audio.addEventListener("loadedmetadata", () => {
  if (selected && Number.isFinite(audio.duration)) {
    durations.set(selected.id, audio.duration);
    if (pendingPosition) audio.currentTime = Math.min(pendingPosition, Math.max(0, audio.duration - 1));
    pendingPosition = 0;
    updateProgress();
  }
});
audio.addEventListener("timeupdate", () => { updateProgress(); saveProgress(); });
audio.addEventListener("playing", () => {
  if (audio.paused || !audio.hasAttribute("src")) return;
  clearStart();
  automaticFailuresLeft = 0;
  wanted = true;
  played = true;
  status();
  saveProgress(true);
  updateControls();
});
audio.addEventListener("pause", () => {
  if (!wanted || starting || !audio.paused || !audio.hasAttribute("src") || audio.ended) return;
  pause();
});
audio.addEventListener("waiting", () => {
  if (wanted && !recovering) status("ஒலிப்பதிவு ஏற்றப்படுகிறது…");
});
audio.addEventListener("stalled", () => {
  if (wanted && audio.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
    status("ஒலிப்பதிவைப் பெறுவதில் தாமதம்.", true);
  }
});
audio.addEventListener("error", () => {
  if (audio.error) failTrack();
});
audio.addEventListener("ended", () => {
  if (!audio.ended) return;
  tick();
  const next = adjacentTrack(1);
  if (!next) {
    wanted = false;
    status("தேர்ந்த பட்டியல் முடிந்தது.");
    updateControls();
    return;
  }
  selectTrack(next, true, {...playback, fromStart: false}, 0, AUTOMATIC_ATTEMPTS);
});
seek.addEventListener("input", () => {
  seekTo(Number(seek.value));
});

function seekTo(seconds) {
  if (seek.disabled || !Number.isFinite(seconds)) return;
  audio.currentTime = Math.min(audio.duration, Math.max(0, seconds));
  updateProgress();
  saveProgress(true);
}

function pause() {
  wanted = false;
  loadNumber++;
  clearStart();
  if (!audio.paused) audio.pause();
  if (!recovering) status();
  saveProgress(true);
  updateControls();
}

element("toggle").addEventListener("click", () => {
  if (wanted) pause();
  else void play();
});
element("prev").addEventListener("click", () => move(-1, wanted));
element("next").addEventListener("click", () => move(1, wanted || recovering));
element("skip").addEventListener("click", () => move(1, true));
element("shuffle-timed").addEventListener("click", () => {
  shuffleTimed = !shuffleTimed;
  shuffledQueue = undefined;
  try {
    localStorage.setItem(shuffleKey, String(shuffleTimed));
  } catch {
    // Shuffle also works for this session when browser storage is unavailable.
  }
  updateControls();
});
element("retry").addEventListener("click", () => {
  pendingPosition = pendingPosition || audio.currentTime;
  clearAudio();
  void play();
});

element("resume-track").addEventListener("click", () => {
  if (!resumeRecord) return;
  tick();
  const track = available.find((item) => item.id === resumeRecord.id);
  if (!track) return;
  const {mode, filter, tracks, position, fromStart, slot} = resumeRecord;
  if (mode === "browse" && Array.isArray(tracks)) {
    const byId = new Map(available.map((item) => [item.id, item]));
    const matches = tracks.map((id) => byId.get(id)).filter(Boolean);
    selectTrack(track, true, {mode, tracks: matches.length ? matches : [track]}, position);
  } else {
    const queueMode = mode === "common" ? "common" : "timed";
    const rollover = queueMode === "timed" && (slot !== slotKey() || fromStart);
    const savedFilter = !rollover && typeof filter === "string" && byPann(listTracks(queueMode), filter).length ? filter : "";
    selectTrack(track, true, {mode: queueMode, filter: savedFilter, fromStart: rollover}, position);
  }
});
element("start-timed").addEventListener("click", () => {
  tick();
  selectTrack(currentQueue.tracks[0], true, {mode: "timed", filter: ""});
});

if (mediaSession) {
  const handlers = {
    play: () => { if (!wanted) void play(); },
    pause,
    previoustrack: () => move(-1, wanted),
    nexttrack: () => move(1, wanted || recovering),
    seekto: ({seekTime}) => seekTo(seekTime),
  };
  for (const [action, handler] of Object.entries(handlers)) {
    try {
      mediaSession.setActionHandler(action, handler);
    } catch {
      // Some browsers expose Media Session with only a subset of actions.
    }
  }
}
elQueue.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-id]");
  if (!button) return;
  const filter = pannFilters[queueView];
  const track = byPann(listTracks(queueView), filter).find((item) => item.id === button.dataset.id);
  if (track) selectTrack(track, true, {mode: queueView, filter});
});
for (const mode of ["timed", "common", "browse"]) {
  element(`queue-tab-${mode}`).addEventListener("click", () => {
    if (!currentQueue || queueView === mode) return;
    queueView = mode;
    element("radio-queue").hidden = mode === "browse";
    element("pann-library").hidden = mode !== "browse";
    renderQueueTabs();
    if (mode === "browse") {
      renderPannLibrary();
    } else {
      updateQueuePanns();
      renderQueue();
    }
    updateControls();
  });
}
element("queue-panns").addEventListener("click", (event) => {
  const chosen = event.target.closest("button[data-pann]");
  if (!chosen || chosen.disabled) return;
  pannFilters[queueView] = chosen.dataset.pann;
  for (const button of element("queue-panns").querySelectorAll("button")) {
    button.setAttribute("aria-pressed", String(button === chosen));
  }
  elQueue.scrollTop = 0;
  renderQueue();
  updateControls();
});
browseResults.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-id]");
  if (!button) return;
  const track = browseTracks.find((item) => item.id === button.dataset.id);
  if (track) selectTrack(track, true, {mode: "browse", tracks: browseTracks});
});
element("dawn").addEventListener("change", () => tick(true));
document.querySelector(".masthead a").addEventListener("click", () => {
  element("schedule").open = true;
});
element("pick-files").addEventListener("click", () => element("files").click());

function switchSource(files, tracks) {
  saveProgress(true);
  clearAudio();
  played = false;
  selectionPinned = false;
  pendingPosition = 0;
  failed = new Set();
  sourceFiles = files;
  available = tracks;
  playback = {mode: "timed", filter: "", fromStart: false};
  status();
  tick(true);
  showResume();
}

element("files").addEventListener("change", (event) => {
  if (!catalog) return;
  const selectedFiles = new Map(Array.from(event.target.files, (file) => [file.name, file]));
  const tracks = catalog.filter((track) => selectedFiles.has(track.filename));
  const count = tracks.length;
  if (!count) {
    element("local-note").textContent = "பட்டியலுடன் பொருந்தும் கோப்புகள் கிடைக்கவில்லை.";
    return;
  }
  switchSource(selectedFiles, tracks);
  element("remote").hidden = false;
  element("local-note").textContent = `${numberFormat.format(count)} ஒலிப்பதிவுகள் கிடைத்தன.`;
});
element("remote").addEventListener("click", () => {
  switchSource(null, catalog);
  element("remote").hidden = true;
  element("files").value = "";
  element("local-note").textContent = "";
});

if (typeof ResizeObserver === "function") {
  const transport = element("transport");
  new ResizeObserver(() => {
    document.documentElement.style.setProperty("--transport-height", `${transport.offsetHeight}px`);
  }).observe(transport);
}

async function loadJSON(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path);
  return response.json();
}

try {
  [schedule, catalog] = await Promise.all([
    loadJSON("data/pann-schedule.json"), loadJSON("data/tracks.json"),
  ]);
  available = catalog;
  try {
    shuffleTimed = localStorage.getItem(shuffleKey) === "true";
  } catch {
    // Storage can be unavailable in private or restricted browsing contexts.
  }
  renderSchedule();
  const bookSelect = element("browse-book");
  const bookIds = [...new Set(catalog.map((track) => track.book))].sort((a, b) => a - b);
  bookSelect.append(...bookIds.map((book) => new Option(books[book], String(book))));
  const updateSearch = () => {
    browseResults.scrollTop = 0;
    renderPannLibrary();
    updateControls();
  };
  bookSelect.addEventListener("change", updateSearch);
  element("browse-pann").addEventListener("change", updateSearch);
  element("browse-search").addEventListener("input", updateSearch);
  tick(true);
  showResume();
  setInterval(tick, 1000);
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) saveProgress(true);
    else tick();
  });
  globalThis.addEventListener?.("pagehide", () => saveProgress(true));
} catch {
  element("song-title").textContent = "பாடல் பட்டியலை ஏற்ற முடியவில்லை";
  status("பக்கத்தை மீண்டும் திறக்கவும்.");
}
