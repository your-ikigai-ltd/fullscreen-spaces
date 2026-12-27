// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Mtk from 'gi://Mtk';

import { FixedRect } from '@modules/splitView/split.js';

const LAYOUT = 'button-layout';
const SAVED = 'saved-button-layout';
const BUTTONS = ['minimize', 'maximize', 'close'];

const NOTICE_MS = 200;
const NUDGE_MS = 80;

const withoutButtons = layout =>
    layout
        .split(':')
        .map(side =>
            side
                .split(',')
                .filter(name => !BUTTONS.includes(name))
                .join(','),
        )
        .join(':');

// There's no way to do this for just one window, so it changes the setting for all of them
export class WindowButtons {
    constructor(settings, browsers) {
        this._settings = settings;
        this._browsers = browsers;
        this._nudged = new Map();
        this._timeoutId = 0;
        this._wmSettings = new Gio.Settings({ schema_id: 'org.gnome.desktop.wm.preferences' });
        // Logging out or crashing in fullscreen would leave them hidden
        this.show();
    }

    destroy() {
        this.show();

        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
        }

        this._endNudge();
    }

    get layout() {
        return this._settings.get_string(SAVED) || this._wmSettings.get_string(LAYOUT);
    }

    hide() {
        if (this._settings.get_string(SAVED)) {
            return;
        }

        const layout = this._wmSettings.get_string(LAYOUT);
        const hidden = withoutButtons(layout);

        if (hidden === layout) {
            return;
        }

        this._settings.set_string(SAVED, layout);
        this._wmSettings.set_string(LAYOUT, hidden);
        this._queueNudge();
    }

    show() {
        const saved = this._settings.get_string(SAVED);
        if (!saved) {
            return;
        }

        // If it's been changed in the meantime then leave it alone
        if (this._wmSettings.get_string(LAYOUT) === withoutButtons(saved)) {
            if (this._wmSettings.get_default_value(LAYOUT).unpack() === saved) {
                this._wmSettings.reset(LAYOUT);
            } else {
                this._wmSettings.set_string(LAYOUT, saved);
            }
        }

        this._settings.reset(SAVED);
        this._queueNudge();
    }

    // Chrome won't pick up the new layout until it's resized, so shrink it by a pixel for a moment
    _queueNudge() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
        }

        this._endNudge();
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, NOTICE_MS, () => {
            if (global.display.is_grabbed()) {
                return GLib.SOURCE_CONTINUE;
            }

            const workspace = global.workspace_manager.get_active_workspace();

            this._browsers()
                .filter(
                    window =>
                        window.located_on_workspace(workspace) &&
                        window.showing_on_its_workspace() &&
                        !window.fullscreen,
                )
                .forEach(window => this._nudge(window));
            this._timeoutId = GLib.timeout_add_once(GLib.PRIORITY_DEFAULT, NUDGE_MS, () => {
                this._timeoutId = 0;
                this._endNudge();
            });

            return GLib.SOURCE_REMOVE;
        });
    }

    _nudge(window) {
        const { x, y, width, height } = window.get_frame_rect();
        const constraint = new FixedRect();

        constraint.rect = new Mtk.Rectangle({ x, y, width, height: height - 1 });
        window.add_external_constraint(constraint);
        window.move_resize_frame(false, x, y, width, height);
        window.connectObject('unmanaging', () => this._nudged.delete(window), this);
        this._nudged.set(window, { constraint, frame: { x, y, width, height } });
    }

    _endNudge() {
        for (const [window, { constraint, frame }] of this._nudged) {
            window.disconnectObject(this);
            window.remove_external_constraint(constraint);
            window.move_resize_frame(false, frame.x, frame.y, frame.width, frame.height);
        }

        this._nudged.clear();
    }
}
