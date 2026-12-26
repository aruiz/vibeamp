#!/usr/bin/env python3
# SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
# SPDX-License-Identifier: GPL-2.0-only
"""Compile a skin drawn as SVG into a .wsz file.

Every <svg id="NAME" x y width height> child of the document becomes NAME.bmp, plus
NAME@2x.png, NAME@3x.png and NAME@4x.png. Other files are added as they are.

usage: compile-skin.py SOURCE.svg OUTPUT.wsz [viscolor.txt pledit.txt region.txt ...]
"""
import io
import os
import struct
import sys
import xml.etree.ElementTree as ET
import zipfile

import cairo
import gi
gi.require_version('Rsvg', '2.0')
from gi.repository import Rsvg  # noqa: E402

SVG = '{http://www.w3.org/2000/svg}svg'


def render(handle, box, page, size, matte=None):
    x, y, width, height = box
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, width * size, height * size)
    context = cairo.Context(surface)
    if matte:
        context.set_source_rgb(*(int(matte[i:i + 2], 16) / 255 for i in (1, 3, 5)))
        context.paint()
    context.scale(size, size)
    context.translate(-x, -y)
    area = Rsvg.Rectangle()
    area.x, area.y, area.width, area.height = 0, 0, *page
    handle.render_document(context, area)
    surface.flush()
    return surface


def bmp(surface):
    """24-bit BMP, the format every classic player reads."""
    width, height, stride = surface.get_width(), surface.get_height(), surface.get_stride()
    data = bytes(surface.get_data())
    rows = []
    for y in reversed(range(height)):
        row = bytearray(width * 3)
        for channel in range(3):
            row[channel::3] = data[y * stride + channel:y * stride + width * 4:4]
        rows.append(bytes(row).ljust((width * 3 + 3) // 4 * 4, b'\0'))
    pixels = b''.join(rows)
    return (struct.pack('<2sIHHI', b'BM', 54 + len(pixels), 0, 0, 54) +
            struct.pack('<IiiHHIIiiII', 40, width, height, 1, 24, 0, len(pixels), 2835, 2835, 0, 0) + pixels)


def png(surface):
    out = io.BytesIO()
    surface.write_to_png(out)
    return out.getvalue()


def main(source, output, *extra):
    root = ET.parse(source).getroot()
    page = tuple(float(root.get(key)) for key in ('width', 'height'))
    handle = Rsvg.Handle.new_from_file(source)
    files = {os.path.basename(path): open(path, 'rb').read() for path in extra}
    for sheet in root.findall(SVG):
        name = sheet.get('id')
        box = [int(sheet.get(key)) for key in ('x', 'y', 'width', 'height')]
        files[f'{name}.bmp'] = bmp(render(handle, box, page, 1, sheet.get('data-matte', '#f6f5f4')))
        for size in (2, 3, 4):
            files[f'{name}@{size}x.png'] = png(render(handle, box, page, size))
    with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
        for name in sorted(files):
            # A fixed date makes the output depend on the input alone.
            archive.writestr(zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0)), files[name], zipfile.ZIP_DEFLATED)


if __name__ == '__main__':
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    main(*sys.argv[1:])
