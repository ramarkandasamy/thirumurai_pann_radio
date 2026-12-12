export function toMinutes(time) {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
}

export function activeSlot(schedule, minutes, useDawn = false) {
  const includes = ({start, end}) => {
    const first = toMinutes(start);
    const last = toMinutes(end);
    return first < last
      ? minutes >= first && minutes < last
      : minutes >= first || minutes < last;
  };
  if (useDawn && includes(schedule.dawn)) return schedule.dawn;
  return schedule.slots.find(includes);
}

export function tracksForGroup(tracks, group, unavailable = new Set()) {
  return tracks.filter((track) => !unavailable.has(track.id) && (
    group.panns.includes(track.pann ?? track.listening_pann) || group.meters?.includes(track.meter)
  ));
}

export function buildQueue(schedule, tracks, minutes, useDawn, unavailable = new Set()) {
  const slot = activeSlot(schedule, minutes, useDawn);
  const matches = (group) => tracksForGroup(tracks, group, unavailable);
  const timed = matches(slot);
  if (timed.length) return {slot, tracks: timed, kind: "timed"};
  if (minutes >= 1080 || minutes < 360) {
    const night = matches(schedule.night);
    if (night.length) return {slot, tracks: night, kind: "night"};
  }
  return {slot, tracks: matches(schedule.common), kind: "common"};
}
