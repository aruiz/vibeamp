// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// Skinned widgets. Positions and sizes come from the templates in skin pixels,
// through SkinLayout; the theme's scale is applied when allocating and drawing.
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Gsk from 'gi://Gsk';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk';

import {Image} from './image.js';
import {bandLevels} from './spectrum.js';
import {rect, settings, textureFrom, theme} from './theme.js';

const RW = GObject.ParamFlags.READWRITE;
const int = (name, value = 0) => GObject.ParamSpec.int(name, null, null, RW, -10000, 10000, value);
const string = name => GObject.ParamSpec.string(name, null, null, RW, '');
const boolean = name => GObject.ParamSpec.boolean(name, null, null, RW, false);

const SkinLayoutChild = GObject.registerClass({
    GTypeName: 'VibeampSkinLayoutChild',
    Properties: {x: int('x'), y: int('y'), width: int('width'), height: int('height')},
}, class SkinLayoutChild extends Gtk.LayoutChild {});

/**
 * Fixed layout in skin pixels. A negative x or y counts from the right or
 * bottom edge; a negative width or height stops that far short of it.
 */
export const SkinLayout = GObject.registerClass({
    GTypeName: 'VibeampSkinLayout',
}, class SkinLayout extends Gtk.LayoutManager {
    vfunc_create_layout_child(_widget, child) {
        return new SkinLayoutChild({layout_manager: this, child_widget: child});
    }

    vfunc_measure(widget, orientation) {
        const size = theme.scale * (orientation === Gtk.Orientation.HORIZONTAL
            ? widget.base_width : widget.base_height);
        return [size, size, -1, -1];
    }

    vfunc_allocate(widget, width, height) {
        const s = theme.scale;
        for (let child = widget.get_first_child(); child; child = child.get_next_sibling()) {
            if (!child.should_layout())
                continue;
            const place = this.get_layout_child(child);
            const x = place.x < 0 ? width / s + place.x : place.x;
            const y = place.y < 0 ? height / s + place.y : place.y;
            const w = place.width <= 0 ? width / s - x + place.width : place.width;
            const h = place.height <= 0 ? height / s - y + place.height : place.height;
            child.measure(Gtk.Orientation.HORIZONTAL, -1);
            child.allocate(Math.max(0, w * s), Math.max(0, h * s), -1,
                new Gsk.Transform().translate(new Graphene.Point({x: x * s, y: y * s})));
        }
    }
});

const BACKGROUNDS = {
    'main'(snapshot, w, h, active) {
        theme.draw(snapshot, 'main', 0, 0, 275, 116);
        theme.draw(snapshot, 'titlebar', 27, active ? 0 : 15, 275, 14);
        theme.draw(snapshot, 'titlebar', 304, 0, 8, 43, 10, 22);
    },
    'main-shade'(snapshot, w, h, active) {
        theme.draw(snapshot, 'titlebar', 27, active ? 29 : 42, 275, 14);
    },
    'equalizer'(snapshot, w, h, active) {
        theme.draw(snapshot, 'eqmain', 0, 0, 275, 116);
        theme.draw(snapshot, 'eqmain', 0, active ? 134 : 149, 275, 14);
    },
    'playlist'(snapshot, w, h, active) {
        const top = active ? 0 : 21;
        for (let x = 25; x < w - 25; x += 25)
            theme.draw(snapshot, 'pledit', 127, top, Math.min(25, w - 25 - x), 20, x, 0);
        theme.draw(snapshot, 'pledit', 0, top, 25, 20);
        theme.draw(snapshot, 'pledit', 26, top, 100, 20, Math.floor((w - 100) / 2), 0);
        theme.draw(snapshot, 'pledit', 153, top, 25, 20, w - 25, 0);
        for (let y = 20; y < h - 38; y += 29) {
            const part = Math.min(29, h - 38 - y);
            theme.draw(snapshot, 'pledit', 0, 42, 12, part, 0, y);
            theme.draw(snapshot, 'pledit', 31, 42, 20, part, w - 20, y);
        }
        for (let x = 125; x < w - 150; x += 25)
            theme.draw(snapshot, 'pledit', 179, 0, Math.min(25, w - 150 - x), 38, x, h - 38);
        if (w >= 350)
            theme.draw(snapshot, 'pledit', 205, 0, 75, 38, w - 225, h - 38);
        theme.draw(snapshot, 'pledit', 0, 72, 125, 38, 0, h - 38);
        theme.draw(snapshot, 'pledit', 126, 72, 150, 38, w - 150, h - 38);
    },
    'playlist-shade'(snapshot, w, h, active) {
        for (let x = 25; x < w - 50; x += 25)
            theme.draw(snapshot, 'pledit', 72, 57, Math.min(25, w - 50 - x), 14, x, 0);
        theme.draw(snapshot, 'pledit', 72, 42, 25, 14);
        theme.draw(snapshot, 'pledit', 99, active ? 42 : 57, 50, 14, w - 50, 0);
    },
};

/** Redraw on skin changes, and when focus, press or backdrop state changes. */
function follow(widget) {
    theme.connect('changed', () => {
        widget.queue_resize();
        widget.queue_draw();
    });
    widget.connect('state-flags-changed', () => widget.queue_draw());
}

function drawFocus(widget, snapshot) {
    if (!(widget.get_state_flags() & Gtk.StateFlags.FOCUS_VISIBLE))
        return;
    // Light outside dark, to show on any skin.
    [1, 0].forEach((light, inset) => {
        const color = new Gdk.RGBA({red: light, green: light, blue: light, alpha: .8});
        const outline = new Gsk.RoundedRect();
        outline.init_from_rect(rect(inset, inset, widget.get_width() - 2 * inset,
            widget.get_height() - 2 * inset), 0);
        snapshot.append_border(outline, [1, 1, 1, 1], [color, color, color, color]);
    });
}

/** One skinned area. Dragging its background moves the window. */
export const SkinPanel = GObject.registerClass({
    GTypeName: 'VibeampSkinPanel',
    Properties: {
        'base-width': int('base-width', 275),
        'base-height': int('base-height', 116),
        'background': string('background'),
        'region': string('region'),
        // Action to run when the title bar is double-clicked.
        'title-action': string('title-action'),
        'menu': GObject.ParamSpec.object('menu', null, null, RW, Gio.MenuModel),
    },
}, class SkinPanel extends Gtk.Widget {
    constructor(params) {
        super(params);
        this.layout_manager = new SkinLayout();
        this.halign = Gtk.Align.START;
        follow(this);

        const drag = new Gtk.GestureDrag();
        drag.connect('drag-begin', (_gesture, x, y) => {
            // Dragging in the track list must not move the window.
            if (this.pick(x, y, Gtk.PickFlags.DEFAULT)?.get_ancestor(Gtk.ScrolledWindow.$gtype))
                drag.set_state(Gtk.EventSequenceState.DENIED);
        });
        drag.connect('drag-update', (_gesture, dx, dy) => {
            if (Math.hypot(dx, dy) < 4)
                return;
            const [, x, y] = drag.get_start_point();
            const native = this.get_native();
            const [, point] = this.compute_point(native, new Graphene.Point({x, y}));
            const [sx, sy] = native.get_surface_transform();
            drag.set_state(Gtk.EventSequenceState.CLAIMED);
            native.get_surface().begin_move(drag.get_device(), drag.get_current_button(),
                point.x + sx, point.y + sy, drag.get_current_event_time());
            drag.reset();
        });
        this.add_controller(drag);

        const click = new Gtk.GestureClick();
        click.connect('pressed', (_gesture, count, _x, y) => {
            if (count === 2 && y < 14 * theme.scale && this.title_action)
                this.activate_action(this.title_action, null);
        });
        this.add_controller(click);

        const context = new Gtk.GestureClick({button: Gdk.BUTTON_SECONDARY});
        context.connect('pressed', (_gesture, _count, x, y) => {
            if (!this.menu)
                return;
            if (!this._popover) {
                this._popover = Gtk.PopoverMenu.new_from_model(this.menu);
                this._popover.set_parent(this);
                this._popover.has_arrow = false;
                this._popover.halign = Gtk.Align.START;
            }
            this._popover.set_pointing_to(new Gdk.Rectangle({x, y, width: 1, height: 1}));
            this._popover.popup();
        });
        this.add_controller(context);
    }

    vfunc_snapshot(snapshot) {
        const s = theme.scale;
        const active = !(this.get_state_flags() & Gtk.StateFlags.BACKDROP);
        const path = this.region ? theme.regionPath(this.region) : null;
        snapshot.save();
        snapshot.scale(s, s);
        if (path)
            snapshot.push_fill(path, Gsk.FillRule.WINDING);
        BACKGROUNDS[this.background]?.(snapshot, this.get_width() / s, this.get_height() / s, active);
        snapshot.scale(1 / s, 1 / s);
        for (let child = this.get_first_child(); child; child = child.get_next_sibling()) {
            if (!(child instanceof Gtk.Popover))
                this.snapshot_child(child, snapshot);
        }
        if (path)
            snapshot.pop();
        snapshot.restore();
    }
});

// [sheet, width, height, normal, pressed, active, active + pressed]
const BUTTONS = {
    'menu': ['titlebar', 9, 9, [0, 0], [0, 9]],
    'minimize': ['titlebar', 9, 9, [9, 0], [9, 9]],
    'shade': ['titlebar', 9, 9, [0, 18], [9, 18]],
    'unshade': ['titlebar', 9, 9, [0, 27], [9, 27]],
    'close': ['titlebar', 9, 9, [18, 0], [18, 9]],
    'previous': ['cbuttons', 23, 18, [0, 0], [0, 18]],
    'play': ['cbuttons', 23, 18, [23, 0], [23, 18]],
    'pause': ['cbuttons', 23, 18, [46, 0], [46, 18]],
    'stop': ['cbuttons', 23, 18, [69, 0], [69, 18]],
    'next': ['cbuttons', 22, 18, [92, 0], [92, 18]],
    'eject': ['cbuttons', 22, 16, [114, 0], [114, 16]],
    'repeat': ['shufrep', 28, 15, [0, 0], [0, 15], [0, 30], [0, 45]],
    'shuffle': ['shufrep', 47, 15, [28, 0], [28, 15], [28, 30], [28, 45]],
    'equalizer': ['shufrep', 23, 12, [0, 61], [46, 61], [0, 73], [46, 73]],
    'playlist': ['shufrep', 23, 12, [23, 61], [69, 61], [23, 73], [69, 73]],
    'eq-close': ['eqmain', 9, 9, [0, 116], [0, 125]],
    'eq-on': ['eqmain', 26, 12, [10, 119], [128, 119], [69, 119], [187, 119]],
    'eq-auto': ['eqmain', 32, 12, [36, 119], [154, 119], [95, 119], [213, 119]],
    'eq-presets': ['eqmain', 44, 12, [224, 164], [224, 176]],
    // The playlist frame already shows these unpressed.
    'pl-close': ['pledit', 9, 9, null, [52, 42]],
    'pl-shade': ['pledit', 9, 9, null, [62, 42]],
    'pl-unshade': ['pledit', 9, 9, null, [150, 42]],
};

function buttonClass(Base, GTypeName) {
    return GObject.registerClass({
        GTypeName,
        Properties: {
            // Empty for an invisible hot spot over artwork in the background.
            sprite: string('sprite'),
            menu: GObject.ParamSpec.object('menu', null, null, RW, Gio.MenuModel),
        },
    }, class extends Base {
        constructor(params) {
            super(params);
            this.layout_manager = null;
            this.focus_on_click = false;
            this.add_css_class('skinned');
            follow(this);
            this.connect('clicked', () => this._openMenu());
        }

        _openMenu() {
            if (!this.menu)
                return;
            if (!this._popover) {
                this._popover = Gtk.PopoverMenu.new_from_model(this.menu);
                this._popover.set_parent(this);
            }
            this._popover.popup();
        }

        vfunc_measure() {
            return [0, 0, -1, -1];
        }

        vfunc_size_allocate() {
            this._popover?.present();
        }

        vfunc_snapshot(snapshot) {
            const sprite = BUTTONS[this.sprite];
            if (sprite) {
                const [sheet, w, h, ...states] = sprite;
                const pressed = this.get_state_flags() & Gtk.StateFlags.ACTIVE ? 1 : 0;
                const at = states[(this.active ? 2 : 0) + pressed];
                if (at) {
                    snapshot.save();
                    snapshot.scale(theme.scale, theme.scale);
                    theme.draw(snapshot, sheet, ...at, w, h);
                    snapshot.restore();
                }
            }
            drawFocus(this, snapshot);
        }
    });
}

export const SkinButton = buttonClass(Gtk.Button, 'VibeampSkinButton');
export const SkinToggle = buttonClass(Gtk.ToggleButton, 'VibeampSkinToggle');

const frame = value => Math.max(0, Math.min(27, Math.round(value * 27)));

// `track(fraction)` and `thumb(pressed, fraction)` return [sheet, x, y, w, h].
const SLIDERS = {
    'position': {
        length: 29,
        track: () => ['posbar', 0, 0, 248, 10],
        thumb: pressed => ['posbar', pressed ? 278 : 248, 0, 29, 10],
    },
    'position-shade': {
        length: 3,
        track: () => ['titlebar', 0, 36, 17, 7],
        thumb: (_pressed, f) => ['titlebar', f < .33 ? 17 : f < .66 ? 20 : 23, 36, 3, 7],
    },
    'volume': {
        length: 14, inset: 1,
        track: f => ['volume', 0, frame(f) * 15, 68, 13],
        thumb: pressed => ['volume', pressed ? 0 : 15, 422, 14, 11],
    },
    'balance': {
        length: 14, inset: 1, snap: .08,
        track: f => ['balance', 9, frame(Math.abs(f - .5) * 2) * 15, 38, 13],
        thumb: pressed => ['balance', pressed ? 0 : 15, 422, 14, 11],
    },
    'equalizer': {
        length: 11, inset: 1, vertical: true, inverted: true, snap: .03,
        track: f => ['eqmain', 13 + frame(f) % 14 * 15, 164 + Math.floor(frame(f) / 14) * 65, 14, 63],
        thumb: pressed => ['eqmain', 0, pressed ? 176 : 164, 11, 11],
    },
    'scroll': {
        length: 18, vertical: true,
        thumb: pressed => ['pledit', pressed ? 61 : 52, 53, 8, 18],
    },
};

export const SkinSlider = GObject.registerClass({
    GTypeName: 'VibeampSkinSlider',
    Properties: {
        kind: string('kind'),
        adjustment: GObject.ParamSpec.object('adjustment', null, null, RW, Gtk.Adjustment),
    },
    Signals: {'released': {}},
}, class SkinSlider extends Gtk.Widget {
    constructor(params) {
        super({accessible_role: Gtk.AccessibleRole.SLIDER, focusable: true, ...params});
        this.dragging = false;
        follow(this);
        this.connect('notify::adjustment', () => this._watch());
        this._watch();

        const drag = new Gtk.GestureDrag();
        let grab = 0;
        drag.connect('drag-begin', (_gesture, x, y) => {
            drag.set_state(Gtk.EventSequenceState.CLAIMED);
            this.dragging = true;
            const {length} = SLIDERS[this.kind];
            const at = this._along(x, y) - this._thumbStart();
            grab = at >= 0 && at < length ? at : length / 2;
            this._moveTo(this._along(x, y) - grab);
        });
        drag.connect('drag-update', (_gesture, dx, dy) => {
            const [, x, y] = drag.get_start_point();
            this._moveTo(this._along(x + dx, y + dy) - grab);
        });
        const finish = () => {
            if (!this.dragging)
                return;
            this.dragging = false;
            this.queue_draw();
            this.emit('released');
        };
        drag.connect('drag-end', finish);
        drag.connect('cancel', finish);
        this.add_controller(drag);

        const keys = new Gtk.EventControllerKey();
        keys.connect('key-pressed', (_controller, key) => {
            const step = {[Gdk.KEY_Left]: -1, [Gdk.KEY_Down]: -1,
                [Gdk.KEY_Right]: 1, [Gdk.KEY_Up]: 1}[key];
            if (!step || !this.adjustment)
                return false;
            this.adjustment.value += step * this.adjustment.step_increment;
            this.emit('released');
            return true;
        });
        this.add_controller(keys);
    }

    _watch() {
        this._watched?.forEach(id => this._source.disconnect(id));
        this._source = this.adjustment;
        const update = () => {
            this.update_property([Gtk.AccessibleProperty.VALUE_NOW, Gtk.AccessibleProperty.VALUE_MIN,
                Gtk.AccessibleProperty.VALUE_MAX],
            [this._source.value, this._source.lower, this._source.upper]);
            this.queue_draw();
        };
        this._watched = this._source
            ? ['value-changed', 'changed'].map(signal => this._source.connect(signal, update)) : null;
        if (this._source)
            update();
    }

    _along(x, y) {
        return (SLIDERS[this.kind].vertical ? y : x) / theme.scale;
    }

    get _travel() {
        const {vertical, length} = SLIDERS[this.kind];
        return Math.max(1, (vertical ? this.get_height() : this.get_width()) / theme.scale - length);
    }

    get fraction() {
        const a = this.adjustment;
        const span = a ? a.upper - a.page_size - a.lower : 0;
        return span > 0 ? Math.max(0, Math.min(1, (a.value - a.lower) / span)) : 0;
    }

    _thumbStart() {
        const f = SLIDERS[this.kind].inverted ? 1 - this.fraction : this.fraction;
        return Math.round(f * this._travel);
    }

    _moveTo(start) {
        const {inverted, snap} = SLIDERS[this.kind];
        const a = this.adjustment;
        let f = Math.max(0, Math.min(1, start / this._travel));
        if (inverted)
            f = 1 - f;
        if (snap && Math.abs(f - .5) < snap)
            f = .5;
        if (a)
            a.value = a.lower + f * (a.upper - a.page_size - a.lower);
        this.queue_draw();
    }

    vfunc_measure() {
        return [0, 0, -1, -1];
    }

    vfunc_snapshot(snapshot) {
        const {track, thumb, vertical, inset = 0} = SLIDERS[this.kind];
        snapshot.save();
        snapshot.scale(theme.scale, theme.scale);
        if (track)
            theme.draw(snapshot, ...track(this.fraction));
        const start = this._thumbStart();
        theme.draw(snapshot, ...thumb(this.dragging, this.fraction),
            vertical ? inset : start, vertical ? start : inset);
        snapshot.restore();
        drawFocus(this, snapshot);
    }
});

/** Shared base of the display-only widgets: subclasses implement draw(). */
class Display extends Gtk.Widget {
    constructor(params) {
        super(params);
        follow(this);
    }

    vfunc_measure() {
        return [0, 0, -1, -1];
    }

    vfunc_snapshot(snapshot) {
        const s = theme.scale;
        snapshot.save();
        snapshot.push_clip(rect(0, 0, this.get_width(), this.get_height()));
        snapshot.scale(s, s);
        this.draw(snapshot, this.get_width() / s, this.get_height() / s);
        snapshot.pop();
        snapshot.restore();
    }
}
const DisplayBase = GObject.registerClass({GTypeName: 'VibeampDisplay'}, Display);

/** Text in the skin's bitmap font. */
export const SkinText = GObject.registerClass({
    GTypeName: 'VibeampSkinText',
    Properties: {text: string('text'), scroll: boolean('scroll')},
}, class SkinText extends DisplayBase {
    constructor(params) {
        super(params);
        this._offset = 0;
        this.connect('notify::text', () => {
            this._offset = 0;
            this.update_property([Gtk.AccessibleProperty.LABEL], [this.text ?? '']);
            this.queue_draw();
        });
        if (this.scroll)
            this._start();
        this.connect('notify::scroll', () => this._start());
    }

    _start() {
        this._timer ??= GLib.timeout_add(GLib.PRIORITY_DEFAULT, 200, () => {
            if (this.get_mapped() && !this._message && this._overflows) {
                this._offset++;
                this.queue_draw();
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    get _overflows() {
        return [...this.text ?? ''].length * 5 > this.get_width() / theme.scale;
    }

    /** Show a message for a moment in place of the text. */
    flash(message) {
        this._message = message;
        if (this._flash)
            GLib.source_remove(this._flash);
        this._flash = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1200, () => {
            this._message = null;
            this._flash = 0;
            this.queue_draw();
            return GLib.SOURCE_REMOVE;
        });
        this.queue_draw();
    }

    draw(snapshot, width) {
        let text = this._message ?? this.text ?? '';
        if (!this._message && this.scroll && this._overflows) {
            const loop = [...`${text}  ***  `];
            const from = this._offset % loop.length;
            text = [...loop.slice(from), ...loop].join('');
        }
        theme.drawText(snapshot, text.padEnd(Math.ceil(width / 5)), 0, 0, width);
    }
});

/** The big clock. */
export const SkinClock = GObject.registerClass({
    GTypeName: 'VibeampSkinClock',
}, class SkinClock extends DisplayBase {
    /** @param {?number} seconds null for blank digits */
    show_time(seconds, negative) {
        const key = seconds === null ? null : Math.floor(seconds);
        if (key === this._seconds && negative === this._negative)
            return;
        this._seconds = key;
        this._negative = negative;
        this.queue_draw();
    }

    draw(snapshot) {
        const seconds = this._seconds ?? null;
        const minutes = Math.min(99, Math.floor(seconds / 60));
        const digits = seconds === null ? [10, 10, 10, 10]
            : [Math.floor(minutes / 10), minutes % 10, Math.floor(seconds % 60 / 10), seconds % 10];
        digits.forEach((digit, i) => {
            if (digit < 10)
                theme.draw(snapshot, 'digits', digit * 9, 0, 9, 13, [12, 24, 42, 54][i], 0);
        });
        if (seconds === null || !this._negative)
            return;
        if (theme.skin.extendedDigits)
            theme.draw(snapshot, 'digits', 99, 0, 9, 13, 1, 0);
        else
            theme.draw(snapshot, 'digits', 20, 6, 5, 1, 4, 6);
    }
});

/** Play state, or the mono and stereo lamps. */
export const SkinIndicator = GObject.registerClass({
    GTypeName: 'VibeampSkinIndicator',
    Properties: {value: string('value')},
}, class SkinIndicator extends DisplayBase {
    constructor(params) {
        super(params);
        this.connect('notify::value', () => this.queue_draw());
    }

    draw(snapshot) {
        const play = {playing: 0, paused: 9, stopped: 18}[this.value];
        if (play !== undefined) {
            theme.draw(snapshot, 'playpaus', play, 0, 9, 9);
            return;
        }
        theme.draw(snapshot, 'monoster', 29, this.value === 'mono' ? 0 : 12, 27, 12, 0, 0);
        theme.draw(snapshot, 'monoster', 0, this.value === 'stereo' ? 0 : 12, 29, 12, 27, 0);
    }
});

/** Spectrum analyser or oscilloscope. */
export const SkinVisualizer = GObject.registerClass({
    GTypeName: 'VibeampSkinVisualizer',
}, class SkinVisualizer extends DisplayBase {
    constructor(params) {
        super(params);
        this._bars = [];
        this._peaks = [];
        this._samples = null;
    }

    /** @param {?Float32Array} samples null when nothing is playing */
    feed(samples, rate) {
        if (!this.get_mapped())
            return;
        const wasIdle = !this._samples && !this._bars.some(v => v > 0) && !this._peaks.some(v => v > 0);
        this._samples = samples;
        if (!samples && wasIdle)
            return;
        const count = Math.floor((this.get_width() / theme.scale + 1) / 4);
        const levels = samples && settings.get_string('visualizer') === 'spectrum'
            ? bandLevels(samples, count, rate || 44100) : [];
        for (let i = 0; i < count; i++) {
            const level = levels[i] ?? 0;
            this._bars[i] = Math.max(level, (this._bars[i] ?? 0) - .06);
            this._peaks[i] = Math.max(this._bars[i], (this._peaks[i] ?? 0) - .015);
        }
        this.queue_draw();
    }

    draw(snapshot, width, height) {
        if (width < 1 || height < 1)
            return;
        const mode = settings.get_string('visualizer');
        const colors = theme.skin.visColors;
        // One unit is a skin pixel; `k` is how many image pixels it gets.
        const whole = Math.max(1, Math.ceil(theme.ratio));
        const k = theme.detailed ? whole : 1;
        const w = Math.round(width * k), h = Math.round(height * k);
        const image = new Image(w, h);
        image.fill(0, 0, w, h, colors[0]);
        if (mode === 'spectrum') {
            const dot = Math.ceil(k / 2);
            for (let y = 1; y < height; y += 2) {
                for (let x = 0; x < width; x += 2)
                    image.fill(x * k, y * k, dot, dot, colors[1]);
            }
            this._bars.forEach((level, i) => {
                for (let y = h - Math.round(level * h); y < h; y++)
                    image.fill(i * 4 * k, y, 3 * k, 1, colors[2 + Math.floor(y * 16 / h)]);
                const peak = Math.round(this._peaks[i] * h);
                if (peak > 0)
                    image.fill(i * 4 * k, h - peak, 3 * k, Math.ceil(k / 2), colors[23]);
            });
        } else if (mode === 'oscilloscope') {
            const line = Math.ceil(k / 2);
            const middle = (h - line) / 2;
            let last = null;
            for (let x = 0; x < w; x++) {
                const value = this._samples?.[Math.floor(x * 576 / w)] ?? 0;
                const y = Math.round(middle - Math.max(-1, Math.min(1, value)) * middle);
                const from = Math.min(y, last ?? y), to = Math.max(y, last ?? y);
                const color = colors[18 + Math.min(4, Math.floor(Math.abs(y - middle) * 5 / (middle + 1)))];
                image.fill(x, from, 1, to - from + line, color);
                last = y;
            }
        }
        snapshot.append_texture(textureFrom(image.enlarge(whole / k)), rect(0, 0, width, height));
    }
});

/** Response curve above the equalizer sliders. */
export const SkinGraph = GObject.registerClass({
    GTypeName: 'VibeampSkinGraph',
}, class SkinGraph extends DisplayBase {
    constructor(params) {
        super(params);
        for (const key of ['preamp', 'equalizer-bands'])
            settings.connect(`changed::${key}`, () => this.queue_draw());
    }

    draw(snapshot) {
        theme.draw(snapshot, 'eqmain', 0, 294, 113, 19);
        const row = db => Math.max(0, Math.min(18, Math.round(9 - db * 9 / 12)));
        theme.draw(snapshot, 'eqmain', 0, 314, 113, 1, 0, row(settings.get_double('preamp')));
        const bands = settings.get_value('equalizer-bands').deepUnpack();
        const at = i => bands[Math.max(0, Math.min(9, i))] ?? 0;
        // Catmull-Rom spline through the ten bands.
        const level = x => {
            const p = x / 108 * 9, i = Math.min(8, Math.floor(p)), t = p - i;
            const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
            return b + t / 2 * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));
        };
        if (theme.pick('eqmain')[1] > 1) {
            this._drawSmooth(snapshot, level);
            return;
        }
        let last = null;
        for (let x = 0; x < 109; x++) {
            const y = row(level(x));
            const from = Math.min(y, last ?? y), to = Math.max(y, last ?? y);
            for (let j = from; j <= to; j++)
                theme.draw(snapshot, 'eqmain', 115, 294 + j, 1, 1, x + 2, j);
            last = y;
        }
    }

    /** The curve as a line, in the colours that the sheet has for each row. */
    _drawSmooth(snapshot, level) {
        const builder = new Gsk.PathBuilder();
        for (let x = 0; x <= 108; x += .5) {
            const y = Math.max(1.5, Math.min(17.5, 9.5 - level(x) * 8 / 12));
            if (x === 0)
                builder.move_to(2.5, y);
            else
                builder.line_to(x + 2.5, y);
        }
        const stroke = new Gsk.Stroke(1);
        stroke.set_line_join(Gsk.LineJoin.ROUND);
        stroke.set_line_cap(Gsk.LineCap.ROUND);
        const [image, size] = theme.pick('eqmain');
        snapshot.push_stroke(builder.to_path(), stroke);
        for (let j = 0; j < 19; j++) {
            const [red, green, blue] = image.get(115 * size, (294 + j) * size).map(v => v / 255);
            snapshot.append_color(new Gdk.RGBA({red, green, blue, alpha: 1}), rect(0, j, 113, 1));
        }
        snapshot.pop();
    }
});
