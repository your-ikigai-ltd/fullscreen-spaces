// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Fill, hidesToolbar} from './fill.js';
import {manager} from './workspaces.js';

// Apps draw their own maximize button so this is a guess really
const BUTTONS_WIDTH = 160;
const BUTTONS_HEIGHT = 60;

export class Fullscreen {
    constructor(spaces) {
        this._spaces = spaces;
        this._laters = new Set();
    }

    destroy() {
        Meta.keybindings_set_custom_handler('toggle-fullscreen', null);
        const laters = global.compositor.get_laters();
        this._laters.forEach(id => laters.remove(id));
        this._laters.clear();
    }

    make(window, from = null) {
        const record = this._spaces.windows.get(window);
        record.from = from;
        if (hidesToolbar(window)) this._fill(window, record);
        else window.make_fullscreen();
        record.from = null;
    }

    unmake(window) {
        if (this._spaces.windows.get(window)?.fill) this.unfill(window);
        else window.unmake_fullscreen();
    }

    _fill(window, record) {
        if (record.fill) return;
        const {_spaces: spaces} = this;
        Main.wm._sizeChangeWindowDone(global.window_manager, window.get_compositor_private());
        const slides = spaces.transitions.startSlide(window, Meta.SizeChange.FULLSCREEN);
        const frame = record.from ?? (window.is_maximized() ? null : window.get_frame_rect());
        record.fill = new Fill(window, frame);
        spaces.quietly(slides, () => record.fill.place());
        this.update(true);
        spaces.queueSync();
    }

    unfill(window) {
        const {_spaces: spaces} = this;
        const record = spaces.windows.get(window);
        const {frame} = record.fill;
        if (window.fullscreen) window.unmake_fullscreen();
        Main.wm._sizeChangeWindowDone(global.window_manager, window.get_compositor_private());
        this.dropFill(record);
        const slides = spaces.transitions.startSlide(window, Meta.SizeChange.UNFULLSCREEN);
        if (frame) {
            spaces.quietly(slides, () => window.unmaximize());
            // Switching workspace makes it forget its old size, so this sets it again after
            record.splitFrame ??= frame;
            if (!spaces.byWindow.has(window)) spaces.restoreFrame(window, record);
        } else {
            const {x, y, width, height} = window.get_frame_rect();
            window.move_resize_frame(false, x, y, width, height);
        }
        this.update(true);
        spaces.queueSync();
    }

    dropFill(record) {
        record.fill?.destroy();
        record.fill = null;
    }

    covers(index) {
        if (index === Main.layoutManager.primaryIndex && this._spaces.splitView.active) return true;
        const workspace = manager.get_active_workspace();
        return [...this._spaces.windows].some(
            ([window, {fill}]) =>
                fill &&
                !window.minimized &&
                window.get_monitor() === index &&
                window.located_on_workspace(workspace),
        );
    }

    update(changed = false) {
        if (
            changed ||
            [...this._spaces.byWindow.values()].some(({split}) => split) ||
            [...this._spaces.windows.values()].some(({fill}) => fill)
        )
            global.display.emit('in-fullscreen-changed');
    }

    // Just for browsers, cause you can't call gnome's own handler from here
    syncShortcut() {
        const {focus_window: focus} = global.display;
        Meta.keybindings_set_custom_handler(
            'toggle-fullscreen',
            focus && hidesToolbar(focus) ? (_display, window) => this._toggle(window) : null,
        );
    }

    _toggle(window) {
        const {_spaces: spaces} = this;
        if (spaces.splitView.of(window)) {
            window.maximize();
            spaces.queueSync();
        } else if (window.fullscreen) window.unmake_fullscreen();
        else if (spaces.windows.get(window)?.fill) this.unfill(window);
        else if (spaces.windows.has(window)) this.make(window);
    }

    onMaximized(window, record) {
        const {dragging} = this._spaces;
        if (record.fill) {
            if (!window.is_maximized() && !dragging)
                this._later(window, () => {
                    if (record.fill && !window.is_maximized()) this.unfill(window);
                });
            return;
        }
        if (!record.shown || !window.is_maximized() || dragging || !this._pointerOnButtons(window))
            return;
        const {fullscreen} = window;
        const from = window.get_frame_rect();
        this._later(window, () => {
            if (!window.is_maximized() || window.fullscreen !== fullscreen) return;
            if (fullscreen || !hidesToolbar(window)) window.unmaximize();
            if (fullscreen) window.unmake_fullscreen();
            else this.make(window, from);
        });
    }

    _later(window, action) {
        const id = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._laters.delete(id);
            if (this._spaces.windows.has(window)) action();
            return GLib.SOURCE_REMOVE;
        });
        this._laters.add(id);
    }

    _pointerOnButtons(window) {
        const [x, y, state] = global.get_pointer();
        const {BUTTON1_MASK, MOD1_MASK, MOD4_MASK, SUPER_MASK} = Clutter.ModifierType;
        // The button's already up after a click, but not on the 2nd press of a double click
        if (state & (BUTTON1_MASK | MOD1_MASK | MOD4_MASK | SUPER_MASK)) return false;
        const frame = window.get_frame_rect();
        const onLeft = this._spaces.windowButtons.layout.split(':')[0].includes('maximize');
        const fromSide = onLeft ? x - frame.x : frame.x + frame.width - x;
        const fromTop = y - frame.y;
        return (
            fromSide >= 0 && fromSide <= BUTTONS_WIDTH && fromTop >= 0 && fromTop <= BUTTONS_HEIGHT
        );
    }
}
