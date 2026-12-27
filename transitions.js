// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import Meta from 'gi://Meta';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {reducedMotion} from './motion.js';
import {Slide} from './slide.js';
import {manager} from './workspaces.js';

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
        const {_spaces: spaces} = this;
        const record = spaces.windows.get(window);
        const space = spaces.byWindow.get(window);
        const entering = change === Meta.SizeChange.FULLSCREEN;
        const leaving = change === Meta.SizeChange.UNFULLSCREEN && !record?.fill;
        if (spaces.splitView.of(window)) return false;
        if (entering && record && !space)
            record.frame = record.splitFrame ?? record.from ?? window.get_frame_rect();
        if (!St.Settings.get().enableAnimations || reducedMotion()) return false;
        if (
            !(
                entering &&
                !space &&
                record?.shown &&
                !window.on_all_workspaces &&
                spaces.hasAttention(window)
            ) &&
            !(leaving && space?.workspace.active)
        )
            return false;

        const desktop = entering ? window.get_workspace() : spaces.homeOf(space);
        const isLeft = entering || desktop.index() < space.workspace.index();
        const isRtl = Clutter.get_default_text_direction() === Clutter.TextDirection.RTL;
        let panel = null;
        if (window.get_monitor() === Main.layoutManager.primaryIndex && !spaces.spaceOn(desktop))
            panel = spaces.topBar.shown ? 'stays' : 'slides';
        const {x, y, width, height} = record.from ?? window.get_frame_rect();
        const from = {x, y: y + spaces.topBar.shift, width, height};
        spaces.topBar.drop();
        spaces.motion.finish();
        this.slide?.destroy();
        const slide = new Slide({
            window,
            desktop,
            entering,
            panel,
            from,
            side: isLeft === isRtl ? 1 : -1,
        });
        this.slide = slide;
        slide.connect('destroy', () => {
            if (this.slide === slide) this.slide = null;
        });
        return true;
    }

    // The space is already empty by now, so its picture stands in for the window
    whileClosing(space, action) {
        this._closing = space;
        action();
        this._closing = null;
    }

    onSwitchBegin({monitors}, fades) {
        this.slide?.destroy();
        const {_closing: closing, _spaces: spaces} = this;
        const {primaryIndex, primaryMonitor: monitor} = Main.layoutManager;
        const group = monitors.find(({index}) => index === primaryIndex);
        if (closing) {
            const space = group?._workspaceGroups.find(
                ({workspace}) => workspace === closing.workspace,
            );
            space?._background.hide();
            if (closing.picture)
                space?.add_child(
                    new St.Widget({
                        content: closing.picture,
                        width: monitor.width,
                        height: monitor.height,
                    }),
                );
        }
        if (
            group &&
            !fades &&
            (closing || spaces.byWindow.size > 0) &&
            manager.layout_rows !== -1
        ) {
            spaces.topBar.beginSwitch(
                group,
                workspace => !!spaces.spaceOn(workspace) || workspace === closing?.workspace,
            );
        }
    }
}
