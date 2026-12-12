#!/usr/bin/env python3
"""Rebuild the static recording catalog from the checked-in source lists."""
import csv
import json
from pathlib import Path
import re
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "sources"
BOOKS = {
    "1": ("திருஞானசம்பந்தர்", "சற்குருநாத தேசிகர்"),
    "2": ("திருஞானசம்பந்தர்", "சற்குருநாத தேசிகர்"),
    "3": ("திருஞானசம்பந்தர்", "சற்குருநாத தேசிகர்"),
    "4": ("திருநாவுக்கரசர்", "மதுரை முத்துக்குமரன் ஓதுவார்"),
    "5": ("திருநாவுக்கரசர்", "சற்குருநாத தேசிகர்"),
    "6": ("திருநாவுக்கரசர்", "மதுரை முத்துக்குமரன் ஓதுவார்"),
    "7": ("சுந்தரர்", "சற்குருநாத தேசிகர்"),
    "8": ("மாணிக்கவாசகர்", "சற்குருநாத தேசிகர்"),
    "9": ("", "கரூர் சுவாமிநாதன் ஓதுவார்"),
}
AUTHORS_9 = {
    "thirumalikaidevar": "திருமாளிகைத் தேவர்",
    "sendanar": "சேந்தனார்",
    "karuvurdevar": "கருவூர்த் தேவர்",
    "pnkadanambi": "பூந்துருத்தி நம்பி காடநம்பி",
    "kandarathithar": "கண்டராதித்தர்",
    "venattadikal": "வேணாட்டடிகள்",
    "thiruvaliyamudhanar": "திருவாலியமுதனார்",
    "purodothamanambi": "புருடோத்தம நம்பி",
    "sedhirayar": "சேதிராயர்",
}

def identify(book, filename, indexes):
    if filename == "tis_sat_mar_sandama.mp3" and book == "3":
        return 36
    if book in ("1", "2", "3"):
        match = re.search(r"-part-[12]-\d+-" + book + r"-(\d+)-", filename)
        return int(match[1])
    if book in ("4", "6"):
        match = re.search(r"-part-([12])-(\d{3})-", filename)
        return indexes["appar"][book][match[1] + match[2]]
    if book == "7":
        match = re.fullmatch(r"tis-sat-sun-thevaram-(\d+)-.+\.mp3", filename)
        return indexes["sundarar"][match[1]]
    if book == "8":
        match = re.fullmatch(r"tis-sat-tvkm1-(\d{2})-.+\.mp3", filename)
        recording = int(match[1])
        # Track 05 contains all ten sections of Tiruchatakam. File IDs 06–14
        # are skipped in this release, so item 15 is composition 8.006.
        if not (1 <= recording <= 5 or 15 <= recording <= 60):
            raise ValueError(f"Unexpected Tiruvacakam recording number: {recording}")
        return recording if recording <= 5 else recording - 9
    match = re.search(r"(?:aintham-thirumurai|thiruvisaippa)-(\d+)-", filename)
    return int(match[1])

def main():
    with (SOURCE / "titles.tsv").open(encoding="utf-8", newline="") as contents:
        titles = dict(csv.reader(contents, delimiter="\t"))
    indexes = json.loads((SOURCE / "hymn-map.json").read_text(encoding="utf-8"))
    duration_file = SOURCE / "durations.json"
    durations = json.loads(duration_file.read_text()) if duration_file.exists() else {}
    seen = set()
    catalog = []
    for source in sorted((SOURCE / "lists").glob("*.txt")):
        book = source.name.split("_")[1]
        author, singer = BOOKS[book]
        for url in source.read_text(encoding="utf-8-sig").splitlines():
            url = url.strip()
            if not url or url in seen:
                continue
            seen.add(url)
            parsed = urlsplit(url)
            filename = parsed.path.rsplit("/", 1)[-1]
            if parsed.scheme != "https" or not filename.endswith(".mp3"):
                raise ValueError(f"Invalid recording URL: {url}")
            hymn = identify(book, filename, indexes)
            key = f"{book}.{hymn:03d}"
            pann = next((name for start, end, name in indexes["panns"].get(book, [])
                         if start <= hymn <= end), None)
            meter = (
                "kuruntokai" if book == "5" else "tandakam" if book == "6" else
                "viruttam" if book == "4" and hymn >= 80 else
                "nericai" if book == "4" and hymn >= 22 else None
            )
            hymn_author = author
            if book == "9":
                hymn_author = AUTHORS_9[filename.split("-")[5]]
            track = dict(id=key, book=int(book), title=titles[key], author=hymn_author,
                         singer=singer, pann=pann, meter=meter, url=url,
                         filename=unquote(filename) if book == "8" else filename,
                         seconds=durations.get(key))
            listening = indexes["tiruvacakam_listening"].get(key)
            if listening:
                track["listening_pann"] = listening["pann"]
                track["listening_source"] = listening["source"]
            catalog.append(track)
    ids = [track["id"] for track in catalog]
    if len(set(ids)) != len(ids):
        raise ValueError("Multiple recordings have the same hymn ID")
    catalog.sort(key=lambda track: (track["book"], int(track["id"].split(".")[1])))
    content = json.dumps(catalog, ensure_ascii=False, separators=(",", ":\n"))
    (ROOT / "data" / "tracks.json").write_text(content + "\n", encoding="utf-8")
    print(f"{len(catalog)} recordings")

if __name__ == "__main__":
    main()
