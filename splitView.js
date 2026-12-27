// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {Split} from './split.js';
import {manager, now, workspaces} from './workspaces.js';

export class SplitView {
    constructor(spaces) {
        this._spaces = spaces;
        // Splits from before a restart, until their windows are back in a space
        this.pending = [];
    }

    get active() {
        return this._spaces.spaceOn(manager.get_active_workspace())?.split;
    }

    of(window) {
        return [...this._spaces.byWindow.values()]
            .map(({split}) => split)
            .find(split => split?.windows.includes(window));
    }

    canJoin(window, workspace) {
        const {_spaces: spaces} = this;
        const owner = spaces.ownerOf(workspace);
        return (
            !!owner &&
            !spaces.byWindow.get(owner).split &&
            window !== owner &&
            !spaces.byWindow.has(window) &&
            !this.of(window) &&
            window.resizeable &&
            spaces.windows.get(owner).resizeable &&
            !window.on_all_workspaces &&
            window.get_window_type() === Meta.WindowType.NORMAL &&
            !window.get_transient_for() &&
            owner.get_monitor() === Main.layoutManager.primaryIndex
        );
    }

    join(window, workspace, isLeft) {
        const {_spaces: spaces} = this;
        const owner = spaces.ownerOf(workspace);
        const space = spaces.byWindow.get(owner);
        const ownerRecord = spaces.windows.get(owner);
        const record = spaces.windows.get(window);
        ownerRecord.splitFrame = ownerRecord.frame ?? spaces.usualFrame();
        record.splitFrame = window.get_frame_rect();
        spaces.fullscreen.dropFill(ownerRecord);
        spaces.fullscreen.dropFill(record);
        if (window.get_monitor() !== Main.layoutManager.primaryIndex)
            window.move_to_monitor(Main.layoutManager.primaryIndex);
        window.change_workspace(workspace);
        space.split = new Split(workspace, isLeft ? [window, owner] : [owner, window]);
        spaces.fullscreen.update(true);
    }

    restore() {
        const {_spaces: spaces} = this;
        this.pending = this.pending.filter(({owner, windows, ratio, frames}) => {
            if (!windows.every(window => spaces.windows.has(window))) return false;
            const space = spaces.byWindow.get(owner);
            if (!space) return true;
            const [left] = windows;
            const other = windows.find(window => window !== owner);
            if (this.canJoin(other, space.workspace)) {
                this.join(other, space.workspace, other === left);
                space.split.moveTo(ratio);
                windows.forEach((window, i) => (spaces.windows.get(window).splitFrame = frames[i]));
            }
            return false;
        });
    }

    sync(owner, space) {
        const {_spaces: spaces} = this;
        const {split, workspace} = space;
        const staying = split.windows.filter(
            window =>
                spaces.windows.get(window)?.shown &&
                !window.minimized &&
                !window.on_all_workspaces &&
                window.get_workspace() === workspace,
        );
        const grown = staying.find(window => window.fullscreen || window.is_maximized());
        if (staying.length === 2 && !grown) return;
        this._end(space);
        for (const window of split.windows) {
            if (spaces.windows.has(window) && !staying.includes(window)) {
                if (window.get_workspace() === workspace)
                    window.change_workspace(this._desktopOf(window, space));
                spaces.restoreFrame(window, spaces.windows.get(window));
            }
        }
        const kept = grown ?? staying[0];
        if (!kept) return;
        spaces.byWindow.delete(owner);
        spaces.byWindow.set(kept, space);
        for (const window of [kept, ...staying.filter(other => other !== kept)]) {
            if (window.is_maximized()) window.unmaximize();
            spaces.fullscreen.make(window);
        }
    }

    leave(window) {
        const {workspace} = this.of(window);
        const space = this._spaces.spaceOn(workspace);
        const desktop = this._desktopOf(window, space);
        window.change_workspace(desktop);
        this.sync(this._spaces.ownerOf(workspace), space);
        desktop.activate_with_focus(window, now());
    }

    leaveAll(owner, space) {
        const {_spaces: spaces} = this;
        const {windows} = space.split;
        this._end(space);
        for (const window of windows) {
            if (window !== owner) window.change_workspace(this._desktopOf(window, space));
            spaces.restoreFrame(window, spaces.windows.get(window));
        }
        spaces.queueSync();
    }

    _end(space) {
        space.split.destroy();
        space.split = null;
        this._spaces.fullscreen.update(true);
    }

    _desktopOf(window, space) {
        const {desktop} = this._spaces.windows.get(window);
        return workspaces().includes(desktop) && !this._spaces.spaceOn(desktop)
            ? desktop
            : this._spaces.homeOf(space);
    }
}
