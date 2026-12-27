// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {manager} from './workspaces.js';

// Long enough that you can still let go and tile it
const DWELL_MS = 700;
const POLL_MS = 50;

export class EdgeDrag {
    constructor(isSpace, canCarry) {
        this._isSpace = isSpace;
        this._canCarry = canCarry;
        this._pollId = 0;
        global.display.connectObject(
            'grab-op-begin',
            (_display, window, op) => this._begin(window, op),
            'grab-op-end',
            () => this._end(),
            this,
        );
    }

    destroy() {
        this._end();
        global.display.disconnectObject(this);
    }

    _begin(window, op) {
        this._end();
        if (
            ![Meta.GrabOp.MOVING, Meta.GrabOp.MOVING_UNCONSTRAINED].includes(op) ||
            window.on_all_workspaces ||
            !this._canCarry(window)
        )
            return;
        let held = 0,
            side = 0;
        this._pollId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, POLL_MS, () => {
            const at = this._edgeAt(...global.get_pointer());
            held = at !== 0 && at === side ? held + POLL_MS : 0;
            side = at;
            if (held >= DWELL_MS) {
                held = 0;
                this._carry(window, side);
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _end() {
        if (this._pollId) GLib.source_remove(this._pollId);
        this._pollId = 0;
    }

    _edgeAt(x, y) {
        const {
            monitors,
            primaryMonitor: {x: left, y: top, width, height},
        } = Main.layoutManager;
        if (y < top || y >= top + height) return 0;
        const side = x === left ? -1 : x === left + width - 1 ? 1 : 0;
        const beyond = x + side;
        const goesOn = monitors.some(
            other =>
                beyond >= other.x &&
                beyond < other.x + other.width &&
                y >= other.y &&
                y < other.y + other.height,
        );
        return goesOn ? 0 : side;
    }

    _carry(window, side) {
        const step =
            Clutter.get_default_text_direction() === Clutter.TextDirection.RTL ? -side : side;
        let index = manager.get_active_workspace_index() + step;
        while (index >= 0 && index < manager.n_workspaces) {
            const workspace = manager.get_workspace_by_index(index);
            if (!this._isSpace(workspace)) {
                Main.wm.actionMoveWindow(window, workspace);
                return;
            }
            index += step;
        }
    }
}
