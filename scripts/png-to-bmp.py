"""把 build/installer-*.png 转成 NSIS LoadImage 可读的 24-bit BMP。

NSIS 原生 LoadImage 只认 BMP/ICO，不认 PNG；Chrome 渲染出的安装页背景
先落成 PNG，再由本脚本转为 BMP 供安装程序加载。仅用 Python 标准库。
"""
import struct
import sys
import zlib
from pathlib import Path


def read_png(path: Path):
    data = path.read_bytes()
    assert data[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    pos = 8
    idat = bytearray()
    width = height = bit_depth = color_type = None
    while pos < len(data):
        length = struct.unpack_from(">I", data, pos)[0]
        tag = data[pos + 4:pos + 8]
        body = data[pos + 8:pos + 8 + length]
        pos += 12 + length
        if tag == b"IHDR":
            width, height, bit_depth, color_type, comp, filt, interlace = struct.unpack(">IIBBBBB", body)
            assert bit_depth == 8 and interlace == 0, "only 8-bit non-interlaced PNG supported"
            assert color_type in (2, 6), "only RGB/RGBA PNG supported"
        elif tag == b"IDAT":
            idat.extend(body)
        elif tag == b"IEND":
            break
    raw = zlib.decompress(bytes(idat))
    bpp = 3 if color_type == 2 else 4
    stride = width * bpp
    rows = []
    prev = bytearray(stride)
    p = 0
    for _ in range(height):
        f = raw[p]
        line = bytearray(raw[p + 1:p + 1 + stride])
        p += 1 + stride
        if f == 1:
            for i in range(bpp, stride):
                line[i] = (line[i] + line[i - bpp]) & 0xFF
        elif f == 2:
            for i in range(stride):
                line[i] = (line[i] + prev[i]) & 0xFF
        elif f == 3:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                line[i] = (line[i] + ((a + prev[i]) >> 1)) & 0xFF
        elif f == 4:
            for i in range(stride):
                a = line[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                pa, pb, pc = abs(b - c), abs(a - c), abs(a + b - 2 * c)
                pr = a if pa <= pb and pa <= pc else (b if pb <= pc else c)
                line[i] = (line[i] + pr) & 0xFF
        elif f != 0:
            raise ValueError(f"unknown PNG filter {f}")
        rows.append(line)
        prev = line
    return width, height, bpp, rows


def write_bmp(path: Path, width: int, height: int, bpp: int, rows):
    row_bytes = ((width * 3 + 3) // 4) * 4
    pixel_size = row_bytes * height
    header_size = 14 + 40
    out = bytearray()
    out += b"BM" + struct.pack("<IHHI", header_size + pixel_size, 0, 0, header_size)
    out += struct.pack("<IiiHHIIiiII", 40, width, height, 1, 24, 0, pixel_size, 2835, 2835, 0, 0)
    pad = bytes(row_bytes - width * 3)
    for y in range(height - 1, -1, -1):
        src = rows[y]
        line = bytearray(width * 3)
        line[0::3] = src[2::bpp]  # B
        line[1::3] = src[1::bpp]  # G
        line[2::3] = src[0::bpp]  # R
        out += line
        out += pad
    path.write_bytes(out)


SCALES = [100, 125, 150, 175, 200]


if __name__ == "__main__":
    here = Path(__file__).resolve().parent.parent / "build"
    if sys.argv[1:]:
        targets = sys.argv[1:]
    else:
        targets = [f"{page}@{scale}" for page in ("installer-start", "installer-bg", "installer-done") for scale in SCALES]
        targets += [f"stroke-{k:02d}@{scale}" for scale in SCALES for k in range(21)]
    for name in targets:
        png, bmp = here / f"{name}.png", here / f"{name}.bmp"
        w, h, bpp, rows = read_png(png)
        write_bmp(bmp, w, h, bpp, rows)
        print(f"{bmp.name}: {w}x{h}, {bmp.stat().st_size} bytes")
