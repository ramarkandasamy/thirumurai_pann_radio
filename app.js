import {buildQueue} from "./schedule.js";

const element = (id) => document.getElementById(id);
const audio = element("audio");
const seek = element("seek");
const elQueue = element("queue");
const queuePann = element("queue-pann");
const clockFormat = new Intl.DateTimeFormat("ta-IN", {
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const numberFormat = new Intl.NumberFormat("ta-IN");
const books = {1:"முதல் திருமுறை",2:"இரண்டாம் திருமுறை",3:"மூன்றாம் திருமுறை",
  4:"நான்காம் திருமுறை",5:"ஐந்தாம் திருமுறை",6:"ஆறாம் திருமுறை",7:"ஏழாம் திருமுறை",8:"எட்டாம் திருமுறை",9:"ஒன்பதாம் திருமுறை"};

let schedule;
let catalog;
let currentQueue;
let tickKey;
let selected;
let sourceFiles = null;
let objectURL;
let loadNumber = 0;
let wanted = false;
let failed = new Set();
const durations = new Map();
const rows = new Map();

function status(message = "") {
  element("status").textContent = message;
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
  const name = pannName(trackPann(track));
  return track?.listening_pann && !track.pann ? `${name} (கேட்பதற்கான பரிந்துரை)` : name;
}

function queueTracks() {
  const tracks = currentQueue?.tracks ?? [];
  return queuePann.value ? tracks.filter((track) => trackPann(track) === queuePann.value) : tracks;
}

function updateQueuePanns() {
  const previous = queuePann.value;
  const keys = [...new Set(currentQueue.tracks.map(trackPann))];
  queuePann.replaceChildren(new Option("அனைத்துப் பண்கள்", ""),
    ...keys.map((key) => new Option(pannName(key), key)));
  queuePann.value = keys.includes(previous) ? previous : "";
  element("queue-pann-field").hidden = keys.length < 2;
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
  const position = audio.hasAttribute("src") ? audio.currentTime : 0;
  element("elapsed").textContent = timeLabel(position);
  element("duration").textContent = timeLabel(duration);
  seek.disabled = !audio.hasAttribute("src") || !Number.isFinite(audio.duration) || audio.duration <= 0;
  seek.max = duration > 0 ? duration : 1;
  seek.value = position;
  seek.setAttribute("aria-valuetext", timeLabel(position));
}

function renderTrack() {
  element("song-title").textContent = selected?.title ?? "இந்நேரத்திற்குப் பாடல் இல்லை";
  element("author").textContent = selected?.author ?? "—";
  element("singer").textContent = selected?.singer ?? "—";
  element("hymn").textContent = selected ? `${books[selected.book]} · ${selected.id}` : "—";
  element("song-pann").textContent = selected ? trackPannLabel(selected) : "—";
  element("original").href = selected?.url ?? "https://shaivam.org/audio-gallery/";
  updateProgress();
  updateControls();
}

function updateControls() {
  const playing = wanted;
  const toggle = element("toggle");
  toggle.disabled = !selected;
  toggle.textContent = playing ? "Ⅱ இடைநிறுத்து" :
    audio.hasAttribute("src") && audio.currentTime > 0 ? "▶ தொடர்க" : "▶ கேட்கத் தொடங்கு";
  const tracks = queueTracks();
  const canMove = tracks.length > 1 || Boolean(tracks.length && tracks[0].id !== selected?.id);
  for (const id of ["prev", "next"]) element(id).disabled = !canMove;
  for (const button of elQueue.querySelectorAll("button")) {
    if (button.dataset.id === selected?.id) button.setAttribute("aria-current", "true");
    else button.removeAttribute("aria-current");
  }
}

function renderQueue() {
  const {kind} = currentQueue;
  const tracks = queueTracks();
  const label = kind === "night" ? "இராப்பண் · " : kind === "common" ? "பொதுப்பண் · " : "";
  element("queue-note").textContent = tracks.length
    ? `${label}${numberFormat.format(tracks.length)} பாடல்கள்`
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

function renderPannLibrary() {
  if (!catalog || !element("pann-library").open) return;
  const book = element("browse-book").value;
  const pannFilter = element("browse-pann");
  const previous = pannFilter.value;
  const tracks = catalog.filter((track) => (!book || String(track.book) === book) &&
    (!sourceFiles || sourceFiles.has(track.filename)));
  const keys = [...new Set(tracks.map(trackPann))]
    .sort((a, b) => pannName(a).localeCompare(pannName(b), "ta"));
  pannFilter.replaceChildren(new Option("அனைத்துப் பண்கள்", ""),
    ...keys.map((key) => new Option(pannName(key), key)));
  pannFilter.value = keys.includes(previous) ? previous : "";

  const matches = pannFilter.value ? tracks.filter((track) => trackPann(track) === pannFilter.value) : tracks;
  element("browse-count").textContent = `${numberFormat.format(matches.length)} பாடல்கள்`;
  const rows = matches.map((track) => {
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
  element("browse-results").replaceChildren(...rows);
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
  element("clock").textContent = clockFormat.format(now);
  const available = sourceFiles ? catalog.filter((track) => sourceFiles.has(track.filename)) : catalog;
  const queue = buildQueue(schedule, available, minutes, dawn);
  if (!force && tickKey === queue.slot) return;

  if (tickKey !== queue.slot) queuePann.value = "";
  tickKey = queue.slot;
  currentQueue = queue;
  updateQueuePanns();
  element("slot-pann").textContent = names(queue.slot);
  element("slot-time").textContent = `${queue.slot.start}–${queue.slot.end}`;
  for (const [slot, row] of rows) {
    if (slot === schedule.dawn) row.hidden = !dawn;
    if (slot === queue.slot) row.setAttribute("aria-current", "time");
    else row.removeAttribute("aria-current");
  }
  if (!audio.hasAttribute("src")) selected = queueTracks()[0];
  if (force) renderPannLibrary();
  renderQueue();
  renderTrack();
}

function clearAudio() {
  wanted = false;
  loadNumber++;
  audio.pause();
  audio.removeAttribute("src");
  audio.load();
  if (objectURL) URL.revokeObjectURL(objectURL);
  objectURL = undefined;
}

async function play() {
  if (!selected) return;
  if (!audio.hasAttribute("src")) {
    if (sourceFiles) objectURL = URL.createObjectURL(sourceFiles.get(selected.filename));
    audio.src = objectURL ?? selected.url;
  }
  const attempt = ++loadNumber;
  wanted = true;
  status("ஒலிப்பதிவு ஏற்றப்படுகிறது…");
  updateControls();
  try {
    await audio.play();
    if (attempt !== loadNumber) return;
    status();
    updateControls();
  } catch (error) {
    if (attempt !== loadNumber || error.name === "AbortError") return;
    if (error.name === "NotAllowedError") {
      wanted = false;
      status("ஒலிக்கத் தொடங்க மீண்டும் அழுத்தவும்.");
      updateControls();
    } else {
      failTrack();
    }
  }
}

function selectTrack(track, autoplay) {
  clearAudio();
  selected = track;
  status();
  renderTrack();
  if (autoplay) void play();
}

function move(step, autoplay) {
  tick();
  const tracks = queueTracks();
  if (!tracks.length) return;
  const index = tracks.findIndex((track) => track.id === selected?.id);
  const next = index < 0 ? (step < 0 ? tracks.length - 1 : 0)
    : (index + step + tracks.length) % tracks.length;
  selectTrack(tracks[next], autoplay);
}

function failTrack() {
  if (!selected || !audio.hasAttribute("src")) return;
  failed.add(selected.id);
  clearAudio();
  status("இந்த ஒலிப்பதிவை இயக்க முடியவில்லை. அடுத்த பாடலைத் தேர்ந்தெடுக்கலாம் அல்லது மீண்டும் முயலலாம்.");
  updateControls();
}

audio.addEventListener("loadedmetadata", () => {
  if (selected && Number.isFinite(audio.duration)) {
    durations.set(selected.id, audio.duration);
    updateProgress();
  }
});
audio.addEventListener("timeupdate", updateProgress);
audio.addEventListener("playing", () => { status(); updateControls(); });
audio.addEventListener("pause", updateControls);
audio.addEventListener("error", failTrack);
audio.addEventListener("ended", () => {
  tick();
  const queue = queueTracks().filter((track) => !failed.has(track.id));
  if (!queue.length) {
    wanted = false;
    status("இந்நேரப் பட்டியல் முடிந்தது.");
    updateControls();
    return;
  }
  const index = queue.findIndex((track) => track.id === selected?.id);
  selectTrack(queue[(index + 1) % queue.length], true);
});
seek.addEventListener("input", () => {
  if (!seek.disabled) audio.currentTime = Number(seek.value);
});
element("toggle").addEventListener("click", () => {
  if (wanted) {
    wanted = false;
    loadNumber++;
    audio.pause();
    status();
    updateControls();
  } else {
    failed.delete(selected?.id);
    void play();
  }
});
element("prev").addEventListener("click", () => move(-1, wanted));
element("next").addEventListener("click", () => move(1, wanted));
elQueue.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-id]");
  if (!button) return;
  const track = queueTracks().find((item) => item.id === button.dataset.id);
  if (track) selectTrack(track, true);
});
queuePann.addEventListener("change", () => {
  if (!audio.hasAttribute("src")) selected = queueTracks()[0];
  renderQueue();
  renderTrack();
});
element("browse-results").addEventListener("click", (event) => {
  const button = event.target.closest("button[data-id]");
  if (!button || !catalog) return;
  const track = catalog.find((item) => item.id === button.dataset.id);
  if (track && (!sourceFiles || sourceFiles.has(track.filename))) selectTrack(track, true);
});
element("dawn").addEventListener("change", () => tick(true));
document.querySelector(".masthead a").addEventListener("click", () => {
  element("schedule").open = true;
});
element("pick-files").addEventListener("click", () => element("files").click());
element("files").addEventListener("change", (event) => {
  if (!catalog) return;
  const selectedFiles = new Map(Array.from(event.target.files, (file) => [file.name, file]));
  const count = catalog.filter((track) => selectedFiles.has(track.filename)).length;
  if (!count) {
    element("local-note").textContent = "பட்டியலுடன் பொருந்தும் கோப்புகள் கிடைக்கவில்லை.";
    return;
  }
  clearAudio();
  failed = new Set();
  sourceFiles = selectedFiles;
  element("remote").hidden = false;
  element("local-note").textContent = `${numberFormat.format(count)} ஒலிப்பதிவுகள் கிடைத்தன.`;
  status();
  tick(true);
});
element("remote").addEventListener("click", () => {
  clearAudio();
  failed = new Set();
  sourceFiles = null;
  element("remote").hidden = true;
  element("files").value = "";
  element("local-note").textContent = "";
  status();
  tick(true);
});

async function loadJSON(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error(path);
  return response.json();
}

try {
  [schedule, catalog] = await Promise.all([
    loadJSON("data/pann-schedule.json"), loadJSON("data/tracks.json"),
  ]);
  renderSchedule();
  const browse = element("pann-library");
  const bookSelect = element("browse-book");
  const bookIds = [...new Set(catalog.map((track) => track.book))].sort((a, b) => a - b);
  bookSelect.append(...bookIds.map((book) => new Option(books[book], String(book))));
  browse.addEventListener("toggle", renderPannLibrary);
  bookSelect.addEventListener("change", renderPannLibrary);
  element("browse-pann").addEventListener("change", renderPannLibrary);
  renderPannLibrary();
  tick(true);
  setInterval(tick, 1000);
  document.addEventListener("visibilitychange", () => tick());
} catch {
  element("song-title").textContent = "பாடல் பட்டியலை ஏற்ற முடியவில்லை";
  status("பக்கத்தை மீண்டும் திறக்கவும்.");
}
