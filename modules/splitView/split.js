// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { manager } from '@modules/core/workspaces.js';

const DIVIDER_WIDTH = 10;
const MIN_RATIO = 0.2;
const DOUBLE_CLICK_MS = 400;
const SETTLE_MS = 300;
const MOVING = [Meta.GrabOp.MOVING, Meta.GrabOp.MOVING_UNCONSTRAINED, Meta.GrabOp.KEYBOARD_MOVING];

const Divider = GObject.registerClass(
    class FullscreenSpacesDivider extends St.Bin {
        constructor(split) {
            super({
                style_class: 'fullscreen-spaces-divider',
                reactive: true,
                child: new St.Widget({
                    style_class: 'fullscreen-spaces-handle',
                    x_align: Clutter.ActorAlign.CENTER,
                    y_align: Clutter.ActorAlign.CENTER,
                }),
            });
            this._split = split;
            this.set_cursor_type(Clutter.CursorType.COL_RESIZE);
            this._grab = null;
            this._pressedAt = 0;
            this.connect('destroy', () => this._release());
        }

        vfunc_button_press_event(event) {
            if (event.get_button() !== Clutter.BUTTON_PRIMARY) {
                return Clutter.EVENT_PROPAGATE;
            }

            const time = event.get_time();

            if (time - this._pressedAt < DOUBLE_CLICK_MS) {
                this._split.moveTo(0.5);
            }

            this._pressedAt = time;
            this._offset = event.get_coords()[0] - this.x;
            this._grab ??= global.stage.grab(this);

            return Clutter.EVENT_STOP;
        }

        vfunc_motion_event(event) {
            if (!this._grab) {
                return Clutter.EVENT_PROPAGATE;
            }

            this._pressedAt = 0;
            this._split.dragTo(event.get_coords()[0] - this._offset);

            return Clutter.EVENT_STOP;
        }

        vfunc_button_release_event() {
            this._release();
            return Clutter.EVENT_STOP;
        }

        _release() {
            this._grab?.dismiss();
            this._grab = null;
        }
    },
);

// Without this gnome moves windows on hidden workspaces away from the bar and dock
export const FixedRect = GObject.registerClass(
    {
        Implements: [Meta.ExternalConstraint],
    },
    class FullscreenSpacesFixedRect extends GObject.Object {
        rect = null;

        vfunc_constrain(_window, info) {
            if (this.rect) {
                info.set_rect(this.rect);
            }

            return true;
        }
    },
);

export class Split {
    constructor(workspace, windows) {
        this.workspace = workspace;
        this.windows = windows;
        this.ratio = 0.5;
        this._settleId = 0;
        // Mutter crashes if you move or resize a closed window
        this._closed = new Set();
        this.divider = new Divider(this);
        global.window_group.add_child(this.divider);
        // Gnome keeps setting these again, so block it
        workspace.set_builtin_struts([]);
        workspace.set_builtin_struts = () => {};

        this._constraints = new Map(windows.map(window => [window, new FixedRect()]));

        for (const [window, constraint] of this._constraints) {
            window.add_external_constraint(constraint);
            window.connectObject(
                'size-changed',
                () => this._queueSettle(),
                'unmanaging',
                () => this._closed.add(window),
                this,
            );
        }

        global.display.connectObject('restacked', () => this._stack(), this);
        manager.connectObject('active-workspace-changed', () => this._updateVisible(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this.place(), this);
        this._updateVisible();
        this.place();
        this._stack();
    }

    destroy() {
        if (this._settleId) {
            GLib.source_remove(this._settleId);
        }

        for (const object of [...this.windows, global.display, manager, Main.layoutManager]) {
            object.disconnectObject(this);
        }

        this.divider.destroy();
        delete this.workspace.set_builtin_struts;
        Main.layoutManager._queueUpdateRegions();

        const { NONE } = Meta.WindowConstraint;

        for (const [window, constraint] of this._constraints) {
            constraint.rect = null;

            if (!this._closed.has(window)) {
                window.remove_external_constraint(constraint);
                window.override_constraints(NONE, NONE, NONE, NONE);
            }
        }
    }

    place() {
        if (this._closed.size > 0) {
            return;
        }

        const [left, right] = this.windows;
        const [leftRect, rightRect] = this._rects();
        const { MONITOR, WINDOW } = Meta.WindowConstraint;

        this._placeWindow(left, leftRect, [MONITOR, MONITOR, WINDOW, MONITOR]);
        this._placeWindow(right, rightRect, [MONITOR, WINDOW, MONITOR, MONITOR]);
        this.divider.set({ x: leftRect.x + leftRect.width, y: leftRect.y });
        this.divider.set_size(this._gap, leftRect.height);
    }

    _placeWindow(window, { x, y, width, height }, edges) {
        if (window.fullscreen) {
            window.unmake_fullscreen();
        }

        if (window.is_maximized()) {
            window.unmaximize();
        }

        // Gets apps to draw square corners
        window.override_constraints(...edges);
        this._constraints.get(window).rect = new Mtk.Rectangle({ x, y, width, height });
        window.move_resize_frame(false, x, y, width, height);
    }

    moveTo(ratio) {
        this.ratio = this._clampRatio(ratio);
        this.place();
    }

    dragTo(x) {
        const { x: left, width } = Main.layoutManager.primaryMonitor;
        this.moveTo((x - left) / (width - this._gap));
    }

    onGrabBegin(window) {
        this._constraints.get(window).rect = null;
    }

    onGrabEnd(window, op) {
        const monitor = Main.layoutManager.primaryMonitor;
        const isLeft = window === this.windows[0];

        if (MOVING.includes(op)) {
            const [pointer] = global.get_pointer();
            const isOnLeft = pointer < monitor.x + monitor.width / 2;

            if (isOnLeft !== isLeft) {
                this.windows.reverse();
                this.ratio = 1 - this.ratio;
            }
        } else {
            const { x, width } = window.get_frame_rect();
            const dividerX = isLeft ? x + width : x;

            this.ratio = this._clampRatio((dividerX - monitor.x) / monitor.width);
        }

        this.place();
    }

    get _gap() {
        return DIVIDER_WIDTH * St.ThemeContext.get_for_stage(global.stage).scale_factor;
    }

    _clampRatio(ratio) {
        return Math.clamp(ratio, MIN_RATIO, 1 - MIN_RATIO);
    }

    _rects() {
        const { x, y, width, height } = Main.layoutManager.primaryMonitor;
        const room = width - this._gap;
        const first = Math.round(room * this.ratio);

        return [
            { x, y, width: first, height },
            { x: x + first + this._gap, y, width: room - first, height },
        ];
    }

    _queueSettle() {
        if (this._settleId) {
            GLib.source_remove(this._settleId);
        }

        this._settleId = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, SETTLE_MS, () => {
            this._settleId = 0;
            this._makeRoom();
        });
    }

    // Some apps can't go as small as their half, so give them more of the screen
    _makeRoom() {
        const isMoving = this.windows.some(window => !this._constraints.get(window).rect);

        if (this._closed.size > 0 || isMoving) {
            return;
        }

        const room = Main.layoutManager.primaryMonitor.width - this._gap;
        const [leftRect, rightRect] = this._rects();
        const [leftWidth, rightWidth] = this.windows.map(window => window.get_frame_rect().width);
        const leftIsTooWide = leftWidth > leftRect.width + 1;
        const rightIsTooWide = rightWidth > rightRect.width + 1;

        // Can't do anything if neither or both of them are
        if (leftIsTooWide === rightIsTooWide) {
            return;
        }

        this.ratio = leftIsTooWide ? leftWidth / room : 1 - rightWidth / room;
        this.place();
    }

    _updateVisible() {
        this.divider.visible = this.workspace.active;
    }

    _stack() {
        if (this._closed.size > 0) {
            return;
        }

        const actors = global.window_group.get_children();
        const [a, b] = this.windows.map(window => window.get_compositor_private());

        if (!a || !b) {
            return;
        }

        const upper = actors.indexOf(a) > actors.indexOf(b) ? a : b;

        if (upper.get_next_sibling() !== this.divider) {
            global.window_group.set_child_above_sibling(this.divider, upper);
        }
    }
}
