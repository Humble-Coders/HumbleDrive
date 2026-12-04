import os
import json

DIR = "/q"
CUR = DIR + "/cur.jsonl"


def _count(path):
    n = 0
    try:
        with open(path) as f:
            for line in f:
                if line.strip():
                    n += 1
    except OSError:
        pass
    return n


def _looks_whole(line):
    # A line torn by a power cut won't be a complete JSON object.
    return len(line) > 2 and line[0] == "{" and line[-1] == "}"


class _FileBody:
    """Streaming request body for uplink.request (has .length and .chunks())."""

    def __init__(self, path, length):
        self.path = path
        self.length = length

    def chunks(self):
        yield '{"fixes":['
        first = True
        with open(self.path) as f:
            for line in f:
                line = line.strip()
                if _looks_whole(line):
                    yield line if first else "," + line
                    first = False
        yield "]}"


class Store:
    """Offline queue on flash. Every fix is appended to cur.jsonl first; full
    or due batches become numbered segment files, which are deleted only after
    the server acknowledges them with a 2xx."""

    def __init__(self, seg_max, min_free):
        try:
            os.mkdir(DIR)
        except OSError:
            pass
        self.seg_max = seg_max
        self.min_free = min_free
        self.cur_count = _count(CUR)
        segs = self.segments()
        self.next_id = int(segs[-1][1:9]) + 1 if segs else 1

    def segments(self):
        return sorted(n for n in os.listdir(DIR) if n.startswith("s") and n.endswith(".jsonl"))

    def free_bytes(self):
        s = os.statvfs("/")
        return s[0] * s[3]

    def append(self, fix):
        while self.free_bytes() < self.min_free:
            segs = self.segments()
            if not segs:
                break
            os.remove(DIR + "/" + segs[0])
            print("store: flash full, dropped oldest batch", segs[0])
        with open(CUR, "a") as f:
            f.write(json.dumps(fix) + "\n")
        self.cur_count += 1
        if self.cur_count >= self.seg_max:
            self.rotate()

    def rotate(self):
        if self.cur_count == 0:
            return
        os.rename(CUR, DIR + "/s%08d.jsonl" % self.next_id)
        self.next_id += 1
        self.cur_count = 0

    def oldest(self):
        """(name, fixes) of the oldest batch waiting to be sent, or (None, None)."""
        segs = self.segments()
        if not segs:
            self.rotate()
            segs = self.segments()
            if not segs:
                return None, None
        name = segs[0]
        fixes = []
        with open(DIR + "/" + name) as f:
            for line in f:
                line = line.strip()
                if line:
                    try:
                        fixes.append(json.loads(line))
                    except ValueError:
                        pass  # line torn by a power cut mid-write
        return name, fixes

    def oldest_lines(self):
        """(name, [json line, ...]) of the oldest batch, keeping each fix as its
        stored JSON text so the upload never builds one big string."""
        segs = self.segments()
        if not segs:
            self.rotate()
            segs = self.segments()
            if not segs:
                return None, None
        name = segs[0]
        lines = []
        with open(DIR + "/" + name) as f:
            for line in f:
                line = line.strip()
                if line:
                    try:
                        json.loads(line)  # skip a line torn by a power cut
                        lines.append(line)
                    except ValueError:
                        pass
        return name, lines

    def oldest_body(self):
        """(name, count, body) for the oldest batch, where body streams the
        JSON {"fixes":[...]} straight from flash: only one line is in RAM at a
        time, so a 60-fix batch costs no heap during the TLS session."""
        segs = self.segments()
        if not segs:
            self.rotate()
            segs = self.segments()
            if not segs:
                return None, 0, None
        name = segs[0]
        path = DIR + "/" + name
        count = 0
        length = 0
        with open(path) as f:
            for line in f:
                line = line.strip()
                if _looks_whole(line):
                    length += len(line)
                    count += 1
        if count:
            length += count - 1 + len('{"fixes":[') + len("]}")
        return name, count, _FileBody(path, length)

    def remove(self, name):
        os.remove(DIR + "/" + name)

    def reject(self, name, status, reply, keep_bytes=16384):
        """Keep a server-rejected batch for inspection in /q/rejected.jsonl
        (capped: the oldest rejections are discarded first)."""
        path = DIR + "/rejected.jsonl"
        try:
            with open(path) as f:
                old = f.read()
        except OSError:
            old = ""
        with open(DIR + "/" + name) as f:
            batch = f.read()
        entry = json.dumps({"status": status, "reply": reply, "batch": batch}) + "\n"
        data = (old + entry)[-keep_bytes:]
        if "\n" in data and not data.startswith("{"):
            data = data[data.index("\n") + 1:]  # drop a partial first entry
        with open(path + ".tmp", "w") as f:
            f.write(data)
        os.rename(path + ".tmp", path)
        os.remove(DIR + "/" + name)

    def pending(self):
        return self.cur_count + sum(_count(DIR + "/" + s) for s in self.segments())
