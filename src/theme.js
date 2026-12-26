// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// The active skin as GTK textures, shared by every skinned widget.
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Graphene from 'gi://Graphene';
import Gsk from 'gi://Gsk';
import Gtk from 'gi://Gtk';

import {FONT_ROWS} from './defaultSkin.js';
import {Skin} from './skin.js';

export const settings = new Gio.Settings({schema_id: 'io.github.aruiz.Vibeamp'});

export const rect = (x, y, w, h) => new Graphene.Rect().init(x, y, w, h);

export function textureFrom(image) {
    return Gdk.MemoryTexture.new(image.width, image.height, Gdk.MemoryFormat.R8G8B8A8,
        new GLib.Bytes(image.data), image.width * 4);
}

const GLYPH_CELLS = new Map();
FONT_ROWS.forEach((row, y) => [...row].forEach((char, x) => {
    if (!GLYPH_CELLS.has(char))
        GLYPH_CELLS.set(char, [x * 5, y * 6]);
}));
// Classic text sheets keep the blank cell at the end of the first row.
GLYPH_CELLS.set(' ', [150, 0]);

function glyphCell(char) {
    const lower = char.toLowerCase();
    return GLYPH_CELLS.get(lower) ?? GLYPH_CELLS.get(lower.normalize('NFD')[0]) ??
        GLYPH_CELLS.get({'‘': "'", '’': "'", '“': '"', '”': '"', '–': '-', '—': '-',
            '{': '(', '}': ')', '<': '(', '>': ')', '|': '/', ';': ':'}[lower] ?? '?');
}

const Theme = GObject.registerClass({
    GTypeName: 'VibeampTheme',
    Signals: {'changed': {}},
}, class Theme extends GObject.Object {
    constructor() {
        super();
        this.skin = new Skin();
        this._textures = new Map();
        this._paths = new Map();
        this._css = new Gtk.CssProvider();
        this.scale = settings.get_int('scale');
        this._density = 1;
        settings.connect('changed::scale', () => {
            this.scale = settings.get_int('scale');
            this._textures.clear();
            this._update();
        });
    }

    /** Screen pixels per logical pixel of the monitor; may be fractional. */
    set density(value) {
        if (value === this._density)
            return;
        this._density = value;
        this._textures.clear();
        this.emit('changed');
    }

    /** Screen pixels per skin pixel; may be fractional. */
    get ratio() {
        return this.scale * this._density;
    }

    /** Whether the skin has detailed art to match, so that generated graphics should be fine too. */
    get detailed() {
        return this.skin.sheets.main.pick(Infinity)[1] > 1;
    }

    /** The image to draw a sheet from at the current size, and its multiple of the classic size. */
    pick(sheet) {
        return this.skin.sheets[sheet].pick(this.ratio);
    }

    attach(display) {
        const base = new Gtk.CssProvider();
        base.load_from_resource('/io/github/aruiz/Vibeamp/style.css');
        Gtk.StyleContext.add_provider_for_display(display, base,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION);
        Gtk.StyleContext.add_provider_for_display(display, this._css,
            Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION + 1);
        this._update();
    }

    /** Load a skin by path, or a built-in one: '' or 'purple'. Throws on failure. */
    load(path) {
        this.skin = path === 'purple' ? new Skin() : Skin.load(path ? Gio.File.new_for_path(path)
            : Gio.File.new_for_uri('resource:///io/github/aruiz/Vibeamp/skins/adwaita.wsz'));
        for (const warning of this.skin.warnings)
            console.warn(`Skin: ${warning}`);
        this._textures.clear();
        this._paths.clear();
        this._update();
    }

    _update() {
        const {normal, current, normalbg, selectedbg} = this.skin.playlistColors;
        const s = this.scale;
        this._css.load_from_string(`
            .playlist-view { background: ${normalbg}; color: ${normal};
                font-family: "Liberation Sans", Arial, sans-serif; font-size: ${9 * s}px; }
            .playlist-view > row { background: ${normalbg}; color: ${normal};
                min-height: ${13 * s}px; padding: 0 ${2 * s}px; margin: 0; border-radius: 0; }
            .playlist-view > row:selected { background: ${selectedbg}; }
            .playlist-view .current { color: ${current}; }
            .playlist-view .failed { text-decoration: line-through; }`);
        this.emit('changed');
    }

    draw(snapshot, sheet, x, y, w, h, dx = 0, dy = 0) {
        const [image, size] = this.pick(sheet);
        const key = `${sheet}:${x}:${y}:${w}:${h}`;
        let texture = this._textures.get(key);
        if (!texture) {
            // Enlarge to whole pixels here: a scaled texture node would resample to the
            // unscaled size first, and blur once the snapshot's scale is applied.
            texture = textureFrom(image.crop(x * size, y * size, w * size, h * size)
                .enlarge(Math.ceil(this.ratio / size)));
            this._textures.set(key, texture);
        }
        // Whole screen pixels, so that no gap shows between tiles at fractional sizes.
        const snap = v => Math.round(v * this.ratio) / this.ratio;
        const [left, top] = [snap(dx), snap(dy)];
        snapshot.append_texture(texture, rect(left, top, snap(dx + w) - left, snap(dy + h) - top));
    }

    drawText(snapshot, text, x, y, maxWidth = Infinity) {
        for (const char of text) {
            if (maxWidth <= 0)
                break;
            const [cx, cy] = glyphCell(char);
            this.draw(snapshot, 'text', cx, cy, Math.min(5, maxWidth), 6, x, y);
            x += 5;
            maxWidth -= 5;
        }
    }

    /** Window outline from region.txt in skin pixels, or null for a rectangle. */
    regionPath(name) {
        const polygons = this.skin.regions[name];
        if (!polygons)
            return null;
        if (!this._paths.has(name)) {
            const builder = new Gsk.PathBuilder();
            for (const [first, ...rest] of polygons) {
                builder.move_to(...first);
                rest.forEach(point => builder.line_to(...point));
                builder.close();
            }
            this._paths.set(name, builder.to_path());
        }
        return this._paths.get(name);
    }
});

export const theme = new Theme();
