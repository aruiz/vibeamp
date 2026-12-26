// SPDX-FileCopyrightText: 2026 Alberto Ruiz <aruiz@gnome.org>
// SPDX-License-Identifier: GPL-2.0-only

// The window and its three panels. Structure lives in the .ui templates.
import Gdk from 'gi://Gdk';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Gio from 'gi://Gio';
import Graphene from 'gi://Graphene';
import Gtk from 'gi://Gtk';

import {formatTime, Track} from './playlist.js';
import {settings, theme} from './theme.js';
import './widgets.js';

const ui = name => `resource:///io/github/aruiz/Vibeamp/ui/${name}.ui`;

function boundAdjustment(key, lower, upper, step) {
    const adjustment = new Gtk.Adjustment({lower, upper, step_increment: step});
    settings.bind(key, adjustment, 'value', Gio.SettingsBindFlags.DEFAULT);
    return adjustment;
}

function bindShade(key, full, shade) {
    settings.bind(key, shade, 'visible', Gio.SettingsBindFlags.GET);
    settings.bind(key, full, 'visible', Gio.SettingsBindFlags.GET | Gio.SettingsBindFlags.INVERT_BOOLEAN);
}

const MainPanel = GObject.registerClass({
    GTypeName: 'VibeampMainPanel',
    Template: ui('main-panel'),
    Signals: {'seek': {param_types: [GObject.TYPE_DOUBLE]}},
    InternalChildren: ['full', 'shade', 'play_state', 'clock', 'visualizer', 'marquee', 'bitrate',
        'sample_rate', 'channels', 'volume', 'balance', 'position', 'shade_visualizer',
        'shade_minutes', 'shade_seconds', 'shade_position', 'skins_section'],
}, class MainPanel extends Gtk.Box {
    constructor(params) {
        super(params);
        bindShade('main-shaded', this._full, this._shade);
        this._volume.adjustment = boundAdjustment('volume', 0, 100, 2);
        this._balance.adjustment = boundAdjustment('balance', -100, 100, 10);
        this._volume.adjustment.connect('value-changed', a =>
            this._marquee.flash(`Volume: ${Math.round(a.value)}%`));
        this._balance.adjustment.connect('value-changed', a => {
            const value = Math.round(a.value);
            this._marquee.flash(value ? `Balance: ${Math.abs(value)}% ${value < 0 ? 'left' : 'right'}`
                : 'Balance: center');
        });

        this._progress = new Gtk.Adjustment({lower: 0, upper: 0, step_increment: 5});
        for (const slider of [this._position, this._shade_position]) {
            slider.adjustment = this._progress;
            slider.connect('released', () => this.emit('seek', this._progress.value));
        }
        this._progress.connect('value-changed', () => {
            if (this._seeking) {
                this._marquee.flash(`Seek to: ${formatTime(this._progress.value)} / ${
                    formatTime(this._progress.upper)}`);
            }
        });

        const scroll = new Gtk.EventControllerScroll({
            flags: Gtk.EventControllerScrollFlags.VERTICAL | Gtk.EventControllerScrollFlags.DISCRETE,
        });
        scroll.connect('scroll', (_controller, _dx, dy) => {
            this._volume.adjustment.value -= dy * 4;
            return true;
        });
        this.add_controller(scroll);
    }

    get skins_section() {
        return this._skins_section;
    }

    get _seeking() {
        return this._position.dragging || this._shade_position.dragging;
    }

    flash(message) {
        this._marquee.flash(message);
    }

    updateInfo(player, title) {
        this._play_state.value = player.state;
        this._marquee.text = title;
        const stopped = player.state === 'stopped';
        this._bitrate.text = stopped || !player.bitrate ? ''
            : String(Math.min(999, Math.round(player.bitrate / 1000))).padStart(3);
        this._sample_rate.text = stopped || !player.sampleRate ? ''
            : String(Math.min(99, Math.floor(player.sampleRate / 1000))).padStart(2);
        this._channels.value = stopped || !player.channels ? 'none'
            : player.channels === 1 ? 'mono' : 'stereo';
    }

    updateTime(player) {
        const stopped = player.state === 'stopped';
        const {position, duration} = player;
        const seekable = duration > 0;
        this._position.visible = seekable;
        this._shade_position.visible = seekable;
        if (!this._seeking) {
            this._progress.upper = Math.max(0, duration);
            this._progress.value = seekable ? position : 0;
        }
        const remaining = seekable && settings.get_boolean('time-remaining');
        const shown = remaining ? Math.max(0, duration - position) : position;
        this._clock.show_time(stopped ? null : shown, remaining);
        const pad = n => String(n).padStart(2, '0');
        this._shade_minutes.text = stopped ? '' : pad(Math.min(99, Math.floor(shown / 60)));
        this._shade_seconds.text = stopped ? '' : pad(Math.floor(shown % 60));
        return stopped ? '' : `${remaining ? '-' : ''}${formatTime(shown)}`;
    }

    visualize(samples, rate) {
        this._visualizer.feed(samples, rate);
        this._shade_visualizer.feed(samples, rate);
    }
});

const BANDS = Array.from({length: 10}, (_, i) => `band${i}`);

const EqualizerPanel = GObject.registerClass({
    GTypeName: 'VibeampEqualizerPanel',
    Template: ui('equalizer-panel'),
    Signals: {'message': {param_types: [GObject.TYPE_STRING]}},
    InternalChildren: ['preamp', ...BANDS],
}, class EqualizerPanel extends Gtk.Box {
    constructor(params) {
        super(params);
        settings.bind('show-equalizer', this, 'visible', Gio.SettingsBindFlags.GET);
        this._preamp.adjustment = boundAdjustment('preamp', -12, 12, 1);
        this._bands = BANDS.map(id => {
            const adjustment = new Gtk.Adjustment({lower: -12, upper: 12, step_increment: 1});
            this[`_${id}`].adjustment = adjustment;
            adjustment.connect('value-changed', () => {
                if (!this._loading)
                    settings.set_value('equalizer-bands', new GLib.Variant('ad', this._bands.map(a => a.value)));
            });
            return adjustment;
        });
        for (const id of ['preamp', ...BANDS]) {
            const slider = this[`_${id}`];
            slider.adjustment.connect('value-changed', a => {
                if (slider.dragging)
                    this.emit('message', `EQ: ${a.value >= 0 ? '+' : ''}${a.value.toFixed(1)} dB`);
            });
        }
        settings.connect('changed::equalizer-bands', () => this._load());
        this._load();
    }

    _load() {
        const values = settings.get_value('equalizer-bands').deepUnpack();
        this._loading = true;
        this._bands.forEach((adjustment, i) => {
            adjustment.value = values[i] ?? 0;
        });
        this._loading = false;
    }
});

GObject.registerClass({
    GTypeName: 'VibeampPlaylistRow',
    Template: ui('playlist-row'),
    Properties: {
        track: GObject.ParamSpec.object('track', null, null, GObject.ParamFlags.READWRITE, Track),
        position: GObject.ParamSpec.uint('position', null, null, GObject.ParamFlags.READWRITE,
            0, 0xffffffff, 0),
    },
    InternalChildren: ['title', 'duration'],
}, class PlaylistRow extends Gtk.Box {
    constructor(params) {
        super(params);
        this.connect('notify::track', () => {
            if (this._handler)
                this._shown.disconnect(this._handler);
            this._shown = this.track;
            this._handler = this._shown?.connect('notify', () => this._update()) ?? 0;
            this._update();
        });
        this.connect('notify::position', () => this._update());
    }

    _update() {
        if (!this.track)
            return;
        this._title.label = `${this.position + 1}. ${this.track.title}`;
        this._duration.label = formatTime(this.track.duration);
        this.css_classes = [this.track.current ? 'current' : '', this.track.failed ? 'failed' : '']
            .filter(Boolean);
    }
});

/** Bottom-right corner of the playlist; resizes in the skin's tile steps. */
GObject.registerClass({
    GTypeName: 'VibeampResizeGrip',
}, class ResizeGrip extends Gtk.Widget {
    constructor(params) {
        super(params);
        this.cursor = Gdk.Cursor.new_from_name('se-resize', null);
        const drag = new Gtk.GestureDrag();
        let start = null;
        // The grip moves while resizing, so measure against the fixed panel origin.
        const locate = (x, y) => this.compute_point(this.get_parent(), new Graphene.Point({x, y}))[1];
        drag.connect('drag-begin', (_gesture, x, y) => {
            drag.set_state(Gtk.EventSequenceState.CLAIMED);
            const {x: px, y: py} = locate(x, y);
            start = {px, py, w: settings.get_int('playlist-width'), h: settings.get_int('playlist-height')};
        });
        drag.connect('drag-update', (_gesture, dx, dy) => {
            const [, x, y] = drag.get_start_point();
            const now = locate(x + dx, y + dy);
            const size = (from, delta, base, step) => Math.max(base, Math.min(2000,
                base + Math.round((from + delta / theme.scale - base) / step) * step));
            settings.set_int('playlist-width', size(start.w, now.x - start.px, 275, 25));
            settings.set_int('playlist-height', size(start.h, now.y - start.py, 116, 29));
        });
        this.add_controller(drag);
    }
});

const PlaylistPanel = GObject.registerClass({
    GTypeName: 'VibeampPlaylistPanel',
    Template: ui('playlist-panel'),
    Signals: {'activated': {param_types: [Track.$gtype]}},
    InternalChildren: ['full', 'shade', 'scroller', 'list', 'scrollbar', 'totals', 'time', 'shade_title'],
}, class PlaylistPanel extends Gtk.Box {
    constructor(params) {
        super(params);
        settings.bind('show-playlist', this, 'visible', Gio.SettingsBindFlags.GET);
        bindShade('playlist-shaded', this._full, this._shade);
        settings.bind('playlist-width', this._full, 'base-width', Gio.SettingsBindFlags.GET);
        settings.bind('playlist-width', this._shade, 'base-width', Gio.SettingsBindFlags.GET);
        settings.bind('playlist-height', this._full, 'base-height', Gio.SettingsBindFlags.GET);
        for (const key of ['playlist-width', 'playlist-height'])
            settings.connect(`changed::${key}`, () => [this._full, this._shade].forEach(p => p.queue_resize()));
        this._scrollbar.adjustment = this._scroller.vadjustment;
        this._list.connect('activate', (_list, position) =>
            this.emit('activated', this.selection.get_item(position)));
    }

    setQueue(queue) {
        this._queue = queue;
        this.selection = new Gtk.MultiSelection({model: queue.store});
        this._list.model = this.selection;
        this.selection.connect('selection-changed', () => this.updateTotals());
        queue.store.connect('items-changed', () => this.updateTotals());
        this.updateTotals();
    }

    get selected() {
        const set = this.selection.get_selection();
        return Array.from({length: set.get_size()}, (_, i) => this.selection.get_item(set.get_nth(i)));
    }

    select(tracks) {
        const wanted = new Set(tracks);
        this.selection.unselect_all();
        this._queue.tracks.forEach((track, i) => {
            if (wanted.has(track))
                this.selection.select_item(i, false);
        });
    }

    reveal(track) {
        const index = this._queue.tracks.indexOf(track);
        if (index >= 0)
            this._list.scroll_to(index, Gtk.ListScrollFlags.NONE, null);
    }

    updateTotals() {
        const sum = tracks => formatTime(tracks.reduce((t, {duration}) => t + Math.max(0, duration), 0));
        this._totals.text = `${sum(this.selected)}/${sum(this._queue.tracks)}`;
    }

    updateTime(text) {
        this._time.text = text.padStart(5);
    }

    updateTitle(title) {
        this._shade_title.text = title;
    }
});

export const Window = GObject.registerClass({
    GTypeName: 'VibeampWindow',
    Template: ui('window'),
    Children: ['main', 'equalizer', 'playlist'],
}, class Window extends Gtk.ApplicationWindow {
    constructor(params) {
        super(params);
        const minimize = new Gio.SimpleAction({name: 'minimize'});
        minimize.connect('activate', () => this.minimize());
        this.add_action(minimize);
        this.equalizer.connect('message', (_panel, message) => this.main.flash(message));
        this.connect('realize', () => {
            const surface = this.get_surface();
            const update = () => {
                theme.density = surface.get_scale();
            };
            surface.connect('notify::scale', update);
            update();
        });
    }
});

export const LocationDialog = GObject.registerClass({
    GTypeName: 'VibeampLocationDialog',
    Template: ui('location-dialog'),
    Signals: {'chosen': {param_types: [GObject.TYPE_STRING]}},
    InternalChildren: ['entry', 'open'],
}, class LocationDialog extends Gtk.Window {
    constructor(params) {
        super(params);
        const address = () => this._entry.text.trim();
        this._entry.connect('changed', () => {
            this._open.sensitive = /^[a-z][a-z0-9+.-]+:\/\/./i.test(address());
        });
        this._open.connect('clicked', () => {
            this.emit('chosen', address());
            this.close();
        });
    }
});
