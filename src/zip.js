// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// Minimal read-only ZIP reader: enough for .wsz/.zip skins, using only GIO.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

const MAX_ENTRY = 32 * 1024 * 1024;

function inflate(bytes, limit) {
    const stream = Gio.ConverterInputStream.new(
        Gio.MemoryInputStream.new_from_bytes(new GLib.Bytes(bytes)),
        new Gio.ZlibDecompressor({format: Gio.ZlibCompressorFormat.RAW}));
    const chunks = [];
    let total = 0;
    for (;;) {
        const chunk = stream.read_bytes(65536, null).toArray();
        if (!chunk.length)
            break;
        total += chunk.length;
        if (total > limit)
            throw new Error('ZIP entry is too large');
        chunks.push(chunk);
    }
    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
    }
    return out;
}

/**
 * @param {Uint8Array} data contents of the archive
 * @param {(name: string) => boolean} wanted filter on lower-case base names
 * @returns {Map<string, Uint8Array>} lower-case base name to contents
 */
export function readZip(data, wanted = () => true) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    const lowest = Math.max(0, data.length - 22 - 65535);
    let end = data.length - 22;
    while (end >= lowest && view.getUint32(end, true) !== 0x06054b50)
        end--;
    if (end < lowest || end < 0)
        throw new Error('Not a ZIP archive');

    const files = new Map();
    const count = view.getUint16(end + 10, true);
    let pos = view.getUint32(end + 16, true);
    for (let i = 0; i < count; i++) {
        if (view.getUint32(pos, true) !== 0x02014b50)
            throw new Error('Corrupt ZIP directory');
        const flags = view.getUint16(pos + 8, true);
        const method = view.getUint16(pos + 10, true);
        const packed = view.getUint32(pos + 20, true);
        const nameLength = view.getUint16(pos + 28, true);
        const local = view.getUint32(pos + 42, true);
        const path = String.fromCharCode(...data.subarray(pos + 46, pos + 46 + nameLength));
        pos += 46 + nameLength + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true);

        const name = path.split(/[\\/]/).pop().toLowerCase();
        if (!name || files.has(name) || !wanted(name))
            continue;
        if (flags & 1)
            throw new Error('Encrypted ZIP archives are not supported');
        const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
        const body = data.slice(start, start + packed);
        if (method === 0)
            files.set(name, body);
        else if (method === 8)
            files.set(name, inflate(body, MAX_ENTRY));
        else
            throw new Error(`Unsupported ZIP compression method ${method}`);
    }
    return files;
}
