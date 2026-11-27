import hashlib
import io
import json
import os
import re
import struct
import zipfile

SSPM_SIGNATURE = b"SS+m"
DIFFICULTY_NAMES = ["N/A", "Easy", "Medium", "Hard", "LOGIC?", "助 (Tasukete)"]
VALID_ID = re.compile(r"[^a-z0-9_-]+")


class RhmError(Exception):
    pass


def _entry(zf, name):
    try:
        return zf.read(name)
    except KeyError:
        return None


def _find_entry(zf, name, fallback=None):
    if not name:
        return None
    name = name.replace("\\", "/").lstrip("/")
    data = _entry(zf, name)
    if data is not None:
        return data
    base = os.path.basename(name)
    for candidate in zf.namelist():
        if os.path.basename(candidate) == base:
            return zf.read(candidate)
    if fallback:
        return _entry(zf, fallback)
    return None


def _slug(text):
    text = (text or "").lower().replace("&", " and ")
    text = VALID_ID.sub("_", text)
    text = re.sub(r"_+", "_", text).strip("_-")
    return text or "untitled"


def _title_parts(title):
    if " - " in title:
        artist, song = title.split(" - ", 1)
        return artist.strip(), song.strip()
    return "", title.strip()


def _notes(meta):
    raw = meta.get("Notes") or []
    notes = []
    for note in raw:
        try:
            ms = int(round(float(note.get("Time", 0))))
            x = float(note.get("X", 1))
            y = 2.0 - float(note.get("Y", 1))
        except (TypeError, ValueError):
            continue
        notes.append((ms, x, y))
    notes.sort(key=lambda n: n[0])
    return notes


def _note_block(notes):
    out = bytearray()
    for ms, x, y in notes:
        out += struct.pack("<I", max(0, ms))
        if float(int(x)) == x and float(int(y)) == y and 0 <= x <= 2 and 0 <= y <= 2:
            out += b"\x00" + bytes((int(x), int(y)))
        else:
            out += b"\x01" + struct.pack("<ff", x, y)
    return bytes(out)


def convert(blob, source_name=""):
    try:
        archive = zipfile.ZipFile(io.BytesIO(blob))
    except zipfile.BadZipFile:
        raise RhmError("not a zip archive")

    with archive as zf:
        raw = _entry(zf, "map")
        if raw is None:
            raise RhmError("map entry is missing")
        try:
            meta = json.loads(raw.decode("utf-8-sig"))
        except (UnicodeDecodeError, ValueError):
            raise RhmError("map entry is not valid JSON")

        title = str(meta.get("Title") or meta.get("Song") or source_name or "Untitled")
        artist, song = _title_parts(title)
        mappers = meta.get("Mappers") or []
        if isinstance(mappers, str):
            mappers = [mappers]
        mappers = [str(m) for m in mappers if str(m).strip()]
        creator = " & ".join(mappers) if mappers else "Unknown"

        difficulty = int(meta.get("Difficulty", 0) or 0)
        if difficulty < -1 or difficulty > 4:
            difficulty = 0
        difficulty_name = str(meta.get("CustomDifficultyName") or "").strip()
        if not difficulty_name:
            difficulty_name = DIFFICULTY_NAMES[difficulty + 1]

        notes = _notes(meta)
        if not notes:
            raise RhmError("map has no notes")

        audio = _find_entry(zf, "audio") or _find_entry(zf, meta.get("AudioFileName"))
        if not audio:
            raise RhmError("audio is missing")

        cover = _find_entry(zf, meta.get("ImagePath"))
        if cover is not None and not cover.startswith(b"\x89PNG"):
            cover = None

        last_ms = notes[-1][0]
        digest = hashlib.sha1(blob).hexdigest()[:8]
        map_id = "%s-%s-%s" % (_slug(artist), _slug(song), digest)
        map_id = VALID_ID.sub("_", map_id) or "rhm_%s" % digest

        body = bytearray()
        body += SSPM_SIGNATURE + struct.pack("<HH", 1, 0)
        for line in (map_id, title, creator):
            body += line.replace("\n", " ").encode("utf-8") + b"\n"
        body += struct.pack("<IIB", last_ms, len(notes), difficulty + 1)
        if cover:
            body += b"\x02" + struct.pack("<Q", len(cover)) + cover
        else:
            body += b"\x00"
        body += b"\x01" + struct.pack("<Q", len(audio)) + audio
        body += _note_block(notes)

    entry = {
        "id": map_id,
        "download": "/rhythia-web/build/imported/%s.sspm" % map_id,
        "version": 1,
        "name": title,
        "song": song or title,
        "author": mappers or [creator],
        "difficulty": difficulty,
        "difficulty_name": difficulty_name,
        "stars": -1,
        "length_ms": last_ms,
        "note_count": len(notes),
        "has_cover": bool(cover),
        "broken": False,
        "tags": ["rhm"],
        "content_warnings": [],
        "cover": None,
    }
    return map_id, bytes(body), entry
