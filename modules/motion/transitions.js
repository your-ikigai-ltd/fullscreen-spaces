// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { reducedMotion } from '@modules/motion/motion.js';
import { Slide } from '@modules/motion/slide.js';
import { manager } from '@modules/core/workspaces.js';

export class Transitions {
    constructor(spaces) {
        this._spaces = spaces;
        this.slide = null;
        this._closing = null;
    }

    destroy() {
        this.slide?.destroy();
    }

    startSlide(window, change) {
        const record = this._spaces.recordByWindow.get(window);
        const space = this._spaces.spaceByWindow.get(window);
        const entering = change === Meta.SizeChange.FULLSCREEN;

        if (this._spaces.splitView.of(window)) {
            return false;
        }

        if (entering && record && !space) {
            record.desktopFrame =
                record.frameToRestore ?? record.startFrame ?? window.get_frame_rect();
        }

        if (!this._canSlide(window, change)) {
            return false;
        }

        const desktop = entering ? window.get_workspace() : this._spaces.homeOf(space);
        const isLeft = entering || desktop.index() < space.workspace.index();
        const isRtl = Clutter.get_default_text_direction() === Clutter.TextDirection.RTL;
        const panel = this._panelFor(window, desktop);
        const { x, y, width, height } = record.startFrame ?? window.get_frame_rect();
        const from = { x, y: y + this._spaces.topBar.shift, width, height };

        this._spaces.topBar.drop();
        this._spaces.motion.finish();
        this.slide?.destroy();
        this._show(
            new Slide({ window, desktop, entering, panel, from, side: isLeft === isRtl ? 1 : -1 }),
        );

        return true;
    }

    _canSlide(window, change) {
        if (!St.Settings.get().enableAnimations || reducedMotion()) {
            return false;
        }

        const record = this._spaces.recordByWindow.get(window);
        const space = this._spaces.spaceByWindow.get(window);

        if (change === Meta.SizeChange.FULLSCREEN) {
            return (
                !space &&
                !!record?.shown &&
                !window.on_all_workspaces &&
                this._spaces.hasAttention(window)
            );
        }

        return (
            change === Meta.SizeChange.UNFULLSCREEN && !record?.fill && !!space?.workspace.active
        );
    }

    // The bar slides along with the desktop, unless it's already down
    _panelFor(window, desktop) {
        const isOnPrimary = window.get_monitor() === Main.layoutManager.primaryIndex;

        if (!isOnPrimary || this._spaces.spaceOn(desktop)) {
            return null;
        }

        return this._spaces.topBar.shown ? 'stays' : 'slides';
    }

    _show(slide) {
        this.slide = slide;
        slide.connect('destroy', () => {
            if (this.slide === slide) {
                this.slide = null;
            }
        });
    }

    // The space is already empty by now, so its picture stands in for the window
    whileClosing(space, action) {
        this._closing = space;
        action();
        this._closing = null;
    }

    onSwitchBegin({ monitors }, fades) {
        this.slide?.destroy();

        const closing = this._closing;
        const { primaryIndex } = Main.layoutManager;
        const group = monitors.find(({ index }) => index === primaryIndex);

        if (closing && group) {
            this._showPicture(closing, group);
        }

        const hasSpaces = closing || this._spaces.spaceByWindow.size > 0;
        const isHorizontal = manager.layout_rows !== -1;

        if (group && hasSpaces && isHorizontal && !fades) {
            this._spaces.topBar.beginSwitch(
                group,
                workspace => !!this._spaces.spaceOn(workspace) || workspace === closing?.workspace,
            );
        }
    }

    _showPicture({ workspace, picture }, monitorGroup) {
        const group = monitorGroup._workspaceGroups.find(other => other.workspace === workspace);
        if (!group) {
            return;
        }

        group._background.hide();

        if (picture) {
            const { width, height } = Main.layoutManager.primaryMonitor;

            group.add_child(new St.Widget({ content: picture, width, height }));
        }
    }
}
