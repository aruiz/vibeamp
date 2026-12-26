// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// Loads classic (2.x) skins: a ZIP or directory of BMP sheets and text files.
// Vibeamp also reads larger versions of the sheets, such as main@2x.png.
import Gdk from 'gi://Gdk?version=4.0';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {createDefaultSheets, DEFAULT_COLORS} from './defaultSkin.js';
import {decodeBmp, Image, Sheet} from './image.js';
import {readZip} from './zip.js';

const SHEETS = ['main', 'titlebar', 'cbuttons', 'shufrep', 'posbar', 'volume', 'balance',
    'monoster', 'playpaus', 'numbers', 'nums_ex', 'text', 'eqmain', 'pledit'];
const TEXTS = ['pledit.txt', 'viscolor.txt', 'region.txt'];
const SIZES = [2, 3, 4];
const WANTED = new Set([...SHEETS.flatMap(name => [`${name}.bmp`,
    ...SIZES.map(size => `${name}@${size}x.png`)]), ...TEXTS]);

const latin1 = bytes => Array.from(bytes, b => String.fromCharCode(b)).join('');

export function parseIni(text) {
    const sections = {};
    let section = sections[''] = {};
    for (const raw of text.split(/\r\n|\r|\n/)) {
        const line = raw.replace(/;.*/, '').trim();
        const header = line.match(/^\[(.*?)\]/);
        if (header) {
            section = sections[header[1].trim().toLowerCase()] ??= {};
            continue;
        }
        const equals = line.indexOf('=');
        if (equals > 0)
            section[line.slice(0, equals).trim().toLowerCase()] = line.slice(equals + 1).trim();
    }
    return sections;
}

/** Text file colours to a map of `#rrggbb`; malformed values are dropped. */
export function parsePlaylistColors(text) {
    const values = parseIni(text)['text'] ?? {};
    const colors = {};
    for (const key of ['normal', 'current', 'normalbg', 'selectedbg']) {
        const match = values[key]?.match(/^#?([0-9a-f]{6})/i);
        if (match)
            colors[key] = `#${match[1].toLowerCase()}`;
    }
    return colors;
}

export function parseVisColors(text) {
    const colors = [];
    for (const line of text.split(/\r\n|\r|\n/)) {
        const match = line.match(/^\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/);
        if (match)
            colors.push(match.slice(1).map(n => Math.min(255, Number(n))));
    }
    return colors.slice(0, 24);
}

/** region.txt sections to lists of polygons, each a list of [x, y]. */
export function parseRegions(text) {
    const regions = {};
    for (const [name, values] of Object.entries(parseIni(text))) {
        const counts = (values.numpoints ?? '').match(/\d+/g)?.map(Number) ?? [];
        const numbers = (values.pointlist ?? '').match(/-?\d+/g)?.map(Number) ?? [];
        const polygons = [];
        let at = 0;
        for (const count of counts) {
            const flat = numbers.slice(at, at += count * 2);
            if (count >= 3 && flat.length === count * 2)
                polygons.push(Array.from({length: count}, (_, i) => [flat[i * 2], flat[i * 2 + 1]]));
        }
        if (polygons.length)
            regions[name] = polygons;
    }
    return regions;
}

function readDirectory(directory) {
    const files = new Map();
    const children = directory.enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    for (const info of children) {
        const name = info.get_name().toLowerCase();
        if (WANTED.has(name))
            files.set(name, directory.get_child(info.get_name()).load_contents(null)[1]);
    }
    return files;
}

function decodePng(data) {
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (data.length < 24 || view.getUint32(0) !== 0x89504e47)
        throw new Error('Not a PNG image');
    // Check the size in the header before spending memory on the pixels.
    const width = view.getUint32(16), height = view.getUint32(20);
    if (width < 1 || height < 1 || width > 4096 || height > 4096)
        throw new Error(`Unreasonable PNG size ${width}×${height}`);
    const downloader = new Gdk.TextureDownloader(Gdk.Texture.new_from_bytes(new GLib.Bytes(data)));
    downloader.set_format(Gdk.MemoryFormat.R8G8B8A8);
    const [bytes, stride] = downloader.download_bytes();
    const pixels = bytes.toArray();
    if (stride === width * 4)
        return new Image(width, height, pixels);
    const image = new Image(width, height);
    for (let y = 0; y < height; y++)
        image.data.set(pixels.subarray(y * stride, y * stride + width * 4), y * width * 4);
    return image;
}

let defaults = null;

export class Skin {
    constructor(files = new Map()) {
        defaults ??= Object.fromEntries(Object.entries(createDefaultSheets())
            .map(([name, image]) => [name, new Sheet(image)]));
        this.warnings = [];
        this.sheets = {};
        for (const name of SHEETS) {
            const image = this._decode(files, `${name}.bmp`, decodeBmp);
            const larger = new Map();
            for (const size of SIZES) {
                const file = `${name}@${size}x.png`;
                const detailed = this._decode(files, file, decodePng);
                if (!detailed)
                    continue;
                if (!image)
                    this.warnings.push(`${file}: ignored, because ${name}.bmp is missing`);
                else if (detailed.width < image.width * size || detailed.height < image.height * size)
                    this.warnings.push(`${file}: ignored, because it is smaller than ${size} times ${name}.bmp`);
                else
                    larger.set(size, detailed);
            }
            if (image)
                this.sheets[name] = new Sheet(image, larger);
        }
        // Sheets that classic skins may leave out have specific stand-ins.
        this.sheets.balance ??= this.sheets.volume;
        const ownDigits = this.sheets.nums_ex || this.sheets.numbers;
        this.extendedDigits = Boolean(this.sheets.nums_ex) || !ownDigits;
        this.sheets.digits = this.sheets.nums_ex ?? this.sheets.numbers ?? defaults.nums_ex;
        for (const [name, sheet] of Object.entries(defaults))
            this.sheets[name] ??= sheet;

        const text = name => files.has(name) ? latin1(files.get(name)) : '';
        this.playlistColors = {...DEFAULT_COLORS.playlist, ...parsePlaylistColors(text('pledit.txt'))};
        const vis = parseVisColors(text('viscolor.txt'));
        this.visColors = DEFAULT_COLORS.vis.map((color, i) => vis[i] ?? color);
        this.regions = parseRegions(text('region.txt'));
    }

    _decode(files, name, decode) {
        if (!files.has(name))
            return null;
        try {
            return decode(files.get(name));
        } catch (error) {
            this.warnings.push(`${name}: ${error.message}`);
            return null;
        }
    }

    static load(file) {
        const type = file.query_file_type(Gio.FileQueryInfoFlags.NONE, null);
        const files = type === Gio.FileType.DIRECTORY
            ? readDirectory(file)
            : readZip(file.load_contents(null)[1], name => WANTED.has(name));
        if (!files.has('main.bmp'))
            throw new Error('This is not a classic skin: it has no main.bmp');
        return new Skin(files);
    }
}
