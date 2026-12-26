// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// RGBA pixel buffers and a BMP decoder. No GTK dependency.

export class Image {
    constructor(width, height, data = new Uint8Array(width * height * 4)) {
        this.width = width;
        this.height = height;
        this.data = data;
    }

    set(x, y, [r, g, b, a = 255]) {
        if (x < 0 || y < 0 || x >= this.width || y >= this.height)
            return;
        const o = (y * this.width + x) * 4;
        this.data[o] = r;
        this.data[o + 1] = g;
        this.data[o + 2] = b;
        this.data[o + 3] = a;
    }

    get(x, y) {
        if (x < 0 || y < 0 || x >= this.width || y >= this.height)
            return [0, 0, 0, 0];
        const o = (y * this.width + x) * 4;
        return [...this.data.subarray(o, o + 4)];
    }

    fill(x, y, w, h, color) {
        for (let j = y; j < y + h; j++) {
            for (let i = x; i < x + w; i++)
                this.set(i, j, color);
        }
    }

    /** Copy of a rectangle; anything outside the image is transparent. */
    crop(x, y, w, h) {
        const out = new Image(w, h);
        const x0 = Math.max(0, x), x1 = Math.min(this.width, x + w);
        for (let j = Math.max(0, y); j < Math.min(this.height, y + h) && x1 > x0; j++) {
            const from = (j * this.width + x0) * 4;
            out.data.set(this.data.subarray(from, from + (x1 - x0) * 4),
                ((j - y) * w + x0 - x) * 4);
        }
        return out;
    }
}

function decodeRle(bytes, width, height, nibbles) {
    const out = new Uint8Array(width * height);
    let x = 0, y = 0, p = 0;
    const put = value => {
        if (x < width && y < height)
            out[y * width + x] = value;
        x++;
    };
    while (p + 1 < bytes.length && y < height) {
        const count = bytes[p++], value = bytes[p++];
        if (count) {
            for (let i = 0; i < count; i++)
                put(nibbles ? (i & 1 ? value & 15 : value >> 4) : value);
        } else if (value === 0) {
            x = 0;
            y++;
        } else if (value === 1) {
            break;
        } else if (value === 2) {
            x += bytes[p++];
            y += bytes[p++];
        } else {
            for (let i = 0; i < value; i++) {
                const byte = bytes[p + (nibbles ? i >> 1 : i)];
                put(nibbles ? (i & 1 ? byte & 15 : byte >> 4) : byte);
            }
            const used = nibbles ? value + 1 >> 1 : value;
            p += used + (used & 1);
        }
    }
    return out;
}

function channel(mask) {
    if (!mask)
        return () => 0;
    let shift = 0;
    while (!(mask >>> shift & 1))
        shift++;
    const max = mask >>> shift;
    return value => Math.round(((value & mask) >>> shift) * 255 / max);
}

/** Decode 1/4/8/16/24/32-bit BMPs, including RLE and the old OS/2 header. */
export function decodeBmp(data) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (data.length < 26 || view.getUint16(0, true) !== 0x4d42)
        throw new Error('Not a BMP image');
    const pixels = view.getUint32(10, true);
    const header = view.getUint32(14, true);
    const core = header === 12;
    const width = core ? view.getUint16(18, true) : view.getInt32(18, true);
    const signedHeight = core ? view.getUint16(20, true) : view.getInt32(22, true);
    const height = Math.abs(signedHeight);
    const bits = view.getUint16(core ? 24 : 28, true);
    const compression = core ? 0 : view.getUint32(30, true);
    if (width < 1 || height < 1 || width > 4096 || height > 4096)
        throw new Error(`Unreasonable BMP size ${width}×${height}`);
    if (![1, 4, 8, 16, 24, 32].includes(bits) || compression > 3)
        throw new Error(`Unsupported BMP format (${bits}-bit, type ${compression})`);

    const palette = [];
    if (bits <= 8) {
        const size = core ? 3 : 4;
        const used = core ? 0 : view.getUint32(46, true);
        const start = 14 + header;
        for (let i = 0; i < (used || 1 << bits); i++) {
            const o = start + i * size;
            if (o + 3 > data.length)
                break;
            palette.push([data[o + 2], data[o + 1], data[o]]);
        }
    }

    const image = new Image(width, height);
    const rle = compression === 1 || compression === 2
        ? decodeRle(data.subarray(pixels), width, height, compression === 2) : null;
    const masks = compression === 3
        ? [54, 58, 62].map(o => view.getUint32(o, true)) : [0x7c00, 0x3e0, 0x1f];
    const [red, green, blue] = masks.map(channel);
    const stride = (width * bits + 31 >> 5) * 4;

    for (let row = 0; row < height; row++) {
        const y = signedHeight < 0 ? row : height - 1 - row;
        const line = pixels + row * stride;
        if (!rle && line + Math.ceil(width * bits / 8) > data.length)
            break; // truncated file: keep what we have
        for (let x = 0; x < width; x++) {
            let color;
            if (rle) {
                color = palette[rle[row * width + x]];
            } else if (bits <= 8) {
                const byte = data[line + (x * bits >> 3)];
                const shift = 8 - bits - (x * bits & 7);
                color = palette[byte >> shift & (1 << bits) - 1];
            } else if (bits === 16 || bits === 32 && compression === 3) {
                const o = line + x * bits / 8;
                const v = bits === 16 ? view.getUint16(o, true) : view.getUint32(o, true);
                color = [red(v), green(v), blue(v)];
            } else {
                const o = line + x * bits / 8;
                color = [data[o + 2], data[o + 1], data[o]];
            }
            image.set(x, y, color ?? [0, 0, 0]);
        }
    }
    return image;
}
