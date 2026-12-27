// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { Fill, hidesToolbar } from '@modules/windows/fill.js';
import { manager } from '@modules/core/workspaces.js';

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

    make(window, startFrame = null) {
        const record = this._spaces.recordByWindow.get(window);

        record.startFrame = startFrame;

        if (hidesToolbar(window)) {
            this._fill(window, record);
        } else {
            window.make_fullscreen();
        }

        record.startFrame = null;
    }

    unmake(window) {
        if (this._spaces.recordByWindow.get(window)?.fill) {
            this.unfill(window);
        } else {
            window.unmake_fullscreen();
        }
    }

    _fill(window, record) {
        if (record.fill) {
            return;
        }

        Main.wm._sizeChangeWindowDone(global.window_manager, window.get_compositor_private());

        const slides = this._spaces.transitions.startSlide(window, Meta.SizeChange.FULLSCREEN);
        const frame = record.startFrame ?? (window.is_maximized() ? null : window.get_frame_rect());

        record.fill = new Fill(window, frame);
        this._spaces.withoutAnimations(slides, () => record.fill.place());
        this.emitChanged(true);
        this._spaces.queueUpdate();
    }

    unfill(window) {
        const record = this._spaces.recordByWindow.get(window);
        const { frame } = record.fill;

        if (window.fullscreen) {
            window.unmake_fullscreen();
        }

        Main.wm._sizeChangeWindowDone(global.window_manager, window.get_compositor_private());
        this.dropFill(record);

        const slides = this._spaces.transitions.startSlide(window, Meta.SizeChange.UNFULLSCREEN);

        if (frame) {
            this._spaces.withoutAnimations(slides, () => window.unmaximize());
            // Switching workspace makes it forget its old size, so this sets it again after
            record.frameToRestore ??= frame;

            if (!this._spaces.spaceByWindow.has(window)) {
                this._spaces.restoreFrame(window, record);
            }
        } else {
            const { x, y, width, height } = window.get_frame_rect();
            window.move_resize_frame(false, x, y, width, height);
        }

        this.emitChanged(true);
        this._spaces.queueUpdate();
    }

    dropFill(record) {
        record.fill?.destroy();
        record.fill = null;
    }

    coversMonitor(index) {
        if (index === Main.layoutManager.primaryIndex && this._spaces.splitView.active) {
            return true;
        }

        const workspace = manager.get_active_workspace();

        return [...this._spaces.recordByWindow].some(
            ([window, { fill }]) =>
                fill &&
                !window.minimized &&
                window.get_monitor() === index &&
                window.located_on_workspace(workspace),
        );
    }

    // Gnome only knows about real fullscreen, so tell it when a split or browser could've changed that
    emitChanged(force = false) {
        const hasSplit = [...this._spaces.spaceByWindow.values()].some(({ split }) => split);
        const hasFill = [...this._spaces.recordByWindow.values()].some(({ fill }) => fill);

        if (force || hasSplit || hasFill) {
            global.display.emit('in-fullscreen-changed');
        }
    }

    // Just for browsers, cause you can't call gnome's own handler from here
    updateShortcut() {
        const { focus_window: focus } = global.display;
        const isBrowser = focus && hidesToolbar(focus);

        Meta.keybindings_set_custom_handler(
            'toggle-fullscreen',
            isBrowser ? (_display, window) => this._toggle(window) : null,
        );
    }

    _toggle(window) {
        if (this._spaces.splitView.of(window)) {
            window.maximize();
            this._spaces.queueUpdate();
        } else if (window.fullscreen) {
            window.unmake_fullscreen();
        } else if (this._spaces.recordByWindow.get(window)?.fill) {
            this.unfill(window);
        } else if (this._spaces.recordByWindow.has(window)) {
            this.make(window);
        }
    }

    onMaximizedChanged(window, record) {
        const { dragging } = this._spaces;

        if (dragging) {
            return;
        }

        if (record.fill) {
            this._unfillIfUnmaximized(window, record);
        } else if (record.shown && window.is_maximized() && this._pointerOnButtons(window)) {
            this._toggleInstead(window);
        }
    }

    _unfillIfUnmaximized(window, record) {
        if (window.is_maximized()) {
            return;
        }

        this._later(window, () => {
            if (record.fill && !window.is_maximized()) {
                this.unfill(window);
            }
        });
    }

    // The maximize button was clicked, so undo that and go in or out of fullscreen
    _toggleInstead(window) {
        const wasFullscreen = window.fullscreen;
        const startFrame = window.get_frame_rect();

        this._later(window, () => {
            if (!window.is_maximized() || window.fullscreen !== wasFullscreen) {
                return;
            }

            if (wasFullscreen || !hidesToolbar(window)) {
                window.unmaximize();
            }

            if (wasFullscreen) {
                window.unmake_fullscreen();
            } else {
                this.make(window, startFrame);
            }
        });
    }

    _later(window, action) {
        const id = global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._laters.delete(id);

            if (this._spaces.recordByWindow.has(window)) {
                action();
            }

            return GLib.SOURCE_REMOVE;
        });

        this._laters.add(id);
    }

    _pointerOnButtons(window) {
        const [x, y, state] = global.get_pointer();
        const { BUTTON1_MASK, MOD1_MASK, MOD4_MASK, SUPER_MASK } = Clutter.ModifierType;

        // The button's already up after a click, but not on the 2nd press of a double click
        if (state & (BUTTON1_MASK | MOD1_MASK | MOD4_MASK | SUPER_MASK)) {
            return false;
        }

        const frame = window.get_frame_rect();
        const [leftButtons] = this._spaces.windowButtons.layout.split(':');
        const fromLeft = x - frame.x;
        const fromSide = leftButtons.includes('maximize') ? fromLeft : frame.width - fromLeft;
        const fromTop = y - frame.y;

        return (
            fromSide >= 0 && fromSide <= BUTTONS_WIDTH && fromTop >= 0 && fromTop <= BUTTONS_HEIGHT
        );
    }
}
