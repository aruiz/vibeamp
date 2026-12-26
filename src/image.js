// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// RGBA pixel buffers, skin sheets and a BMP decoder. No GTK dependency.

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
        const x0 = Math.max(0, x), x1 = Math.min(this.width, x + w);
        const y0 = Math.max(0, y), y1 = Math.min(this.height, y + h);
        if (x0 >= x1 || y0 >= y1)
            return;
        for (let i = x0; i < x1; i++)
            this.set(i, y0, color);
        const row = this.width * 4, from = y0 * row + x0 * 4, to = y0 * row + x1 * 4;
        for (let j = y0 + 1; j < y1; j++)
            this.data.copyWithin(from + (j - y0) * row, from, to);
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

    /** Copy with every pixel repeated `times` across and down. */
    enlarge(times) {
        if (times <= 1)
            return this;
        const out = new Image(this.width * times, this.height * times);
        const from = new Uint32Array(this.data.buffer, this.data.byteOffset, this.width * this.height);
        const to = new Uint32Array(out.data.buffer);
        for (let y = 0; y < this.height; y++) {
            const start = y * times * out.width;
            for (let x = 0; x < out.width; x++)
                to[start + x] = from[y * this.width + Math.floor(x / times)];
            for (let i = 1; i < times; i++)
                to.copyWithin(start + i * out.width, start, start + out.width);
        }
        return out;
    }
}

/**
 * One sheet of a skin, at classic size and optionally at whole multiples of it.
 * All positions on it are in classic pixels.
 */
export class Sheet {
    /**
     * @param {Image} image the classic sheet
     * @param {Map<number, Image>} larger the same sheet at 2, 3 or 4 times the size
     */
    constructor(image, larger = new Map()) {
        this.image = image;
        this.width = image.width;
        this.height = image.height;
        this._larger = larger;
    }

    /**
     * The best image for drawing each classic pixel `ratio` screen pixels wide:
     * the smallest that has enough detail, or else the largest there is.
     * @returns {[Image, number]} the image and its multiple of the classic size
     */
    pick(ratio) {
        const sizes = [1, ...this._larger.keys()].sort((a, b) => a - b);
        const size = sizes.find(n => n >= ratio) ?? sizes.at(-1);
        return [size === 1 ? this.image : this._larger.get(size), size];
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
