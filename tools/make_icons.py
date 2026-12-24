#!/usr/bin/env python3
"""Draws Silver's own artwork (a brushed-silver ring) using only the standard library."""
import math, struct, sys, zlib
from pathlib import Path

def pixels(n, private=False):
    out = bytearray()
    aa = 1.5 / n
    for y in range(n):
        for x in range(n):
            u, v = (x + .5) / n * 2 - 1, (y + .5) / n * 2 - 1
            r = math.hypot(u, v)
            ring = max(0, min(1, (.86 - r) / aa)) * max(0, min(1, (r - .46) / aa))
            shade = .5 + .5 * math.cos(2 * (math.atan2(v, u) + 2.2))
            lo, hi = ((70, 60, 105), (170, 155, 215)) if private else ((112, 120, 132), (240, 243, 247))
            out += bytes(int(a + (b - a) * shade) for a, b in zip(lo, hi)) + bytes([int(255 * ring)])
    return bytes(out)

def png(n, private=False):
    px = pixels(n, private)
    raw = b"".join(b"\0" + px[i * n * 4:(i + 1) * n * 4] for i in range(n))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d))
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", n, n, 8, 6, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b"")

def icns(cache):
    body = b"".join(t + struct.pack(">I", len(cache(n)) + 8) + cache(n)
                    for t, n in ((b"icp4", 16), (b"icp5", 32), (b"ic07", 128), (b"ic08", 256), (b"ic09", 512), (b"ic10", 1024)))
    return b"icns" + struct.pack(">I", len(body) + 8) + body

def ico(cache, sizes=(16, 24, 32, 48, 64, 256)):
    head, data, off = struct.pack("<HHH", 0, 1, len(sizes)), b"", 6 + 16 * len(sizes)
    for n in sizes:
        d = cache(n)
        head += struct.pack("<BBBBHHII", n % 256, n % 256, 0, 0, 1, 32, len(d), off + len(data))
        data += d
    return head + data

def bmp(w, h, rgb=(236, 238, 241)):
    row = bytes(reversed(rgb)) * w
    row += b"\0" * (-len(row) % 4)
    return (struct.pack("<2sIHHI", b"BM", 54 + len(row) * h, 0, 0, 54)
            + struct.pack("<IiiHHIIiiII", 40, w, h, 1, 24, 0, len(row) * h, 2835, 2835, 0, 0) + row * h)

def main(dest):
    d = Path(dest); memo = {}
    def get(n, private=False):
        if (n, private) not in memo: memo[n, private] = png(n, private)
        return memo[n, private]
    for n in (16, 22, 24, 32, 48, 64, 128, 256): (d / f"default{n}.png").write_bytes(get(n))
    for n in (70, 150):
        (d / f"VisualElements_{n}.png").write_bytes(get(n))
        (d / f"PrivateBrowsing_{n}.png").write_bytes(get(n, True))
    for f in ("firefox", "document", "disk"): (d / f"{f}.icns").write_bytes(icns(get))
    for f in ("firefox", "firefox64", "document", "document_pdf", "newtab", "newwindow"): (d / f"{f}.ico").write_bytes(ico(get))
    (d / "pbmode.ico").write_bytes(ico(lambda n: get(n, True)))
    # Only have to exist for the engine build; our own installer does not show them.
    for f, w, h in (("wizHeader", 150, 57), ("wizHeaderRTL", 150, 57), ("wizWatermark", 164, 314)):
        (d / f"{f}.bmp").write_bytes(bmp(w, h))
    c = d / "content"
    for name, n, p in (("about.png", 192, 0), ("about-logo.png", 192, 0), ("about-logo@2x.png", 384, 0),
                       ("about-logo-private.png", 192, 1), ("about-logo-private@2x.png", 384, 1)):
        (c / name).write_bytes(get(n, bool(p)))
    ring = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x2="1" y2="1">'
            '<stop stop-color="#f0f3f7"/><stop offset=".5" stop-color="#707884"/><stop offset="1" stop-color="#f0f3f7"/>'
            '</linearGradient></defs><circle cx="50" cy="50" r="33" fill="none" stroke="url(#g)" stroke-width="20"/></svg>\n')
    for f in ("about-logo.svg", "document_pdf.svg"): (c / f).write_text(ring)
    word = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 150 48"><text x="4" y="36" font-family="system-ui" font-size="38" fill="context-fill">Silver</text></svg>\n'
    for f in ("about-wordmark.svg", "firefox-wordmark.svg"): (c / f).write_text(word)

if __name__ == "__main__":
    main(sys.argv[1])
