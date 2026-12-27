// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import GObject from 'gi://GObject';
import Meta from 'gi://Meta';

const BROWSERS =
    /^(google-chrome|chromium|brave-browser|microsoft-edge|vivaldi|com\.google\.chrome|org\.chromium|com\.brave|com\.microsoft\.edge)/i;

// Chrome hides its address bar when it knows it's fullscreen, so just maximize it over the whole screen
export const hidesToolbar = window => BROWSERS.test(window.get_wm_class() ?? '');

const WholeMonitor = GObject.registerClass(
    {
        Implements: [Meta.ExternalConstraint],
    },
    class FullscreenSpacesWholeMonitor extends GObject.Object {
        held = false;

        vfunc_constrain(window, info) {
            if (this.held || window.is_maximized()) {
                info.set_rect(global.display.get_monitor_geometry(window.get_monitor()));
            }

            return true;
        }
    },
);

export class Fill {
    // No frame means it was already maximized
    constructor(window, frame) {
        this.frame = frame;
        this._window = window;
        this._frozen = null;
        this._constraint = new WholeMonitor();
        window.add_external_constraint(this._constraint);
    }

    destroy() {
        this._thaw();
        this._window.remove_external_constraint(this._constraint);
    }

    place() {
        if (!this._window.is_maximized()) {
            this._window.maximize();
            return;
        }

        const { x, y, width, height } = this._monitorRect;

        this._window.move_resize_frame(false, x, y, width, height);
    }

    // Dragging pulls a maximized window loose, but a fullscreen one shouldn't budge
    onGrabBegin() {
        this._constraint.held = true;

        if (this._window.fullscreen) {
            return;
        }

        // It still goes small for a split second, so don't show that
        this._thaw();
        this._frozen = this._window.get_compositor_private();
        this._frozen.freeze();
        this._window.connectObject(
            'size-changed',
            () => this._coversMonitor() && this._thaw(),
            'unmanaging',
            () => (this._frozen = null),
            this,
        );
    }

    onGrabEnd() {
        this._constraint.held = false;

        if (!this._window.is_maximized()) {
            this.place();
        }

        this._thaw();
    }

    get _monitorRect() {
        return global.display.get_monitor_geometry(this._window.get_monitor());
    }

    _coversMonitor() {
        return this._window.get_frame_rect().equal(this._monitorRect);
    }

    _thaw() {
        this._frozen?.thaw();
        this._frozen = null;
        this._window.disconnectObject(this);
    }
}
