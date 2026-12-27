// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { Split } from '@modules/splitView/split.js';
import { manager, now, workspaces } from '@modules/core/workspaces.js';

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
        return [...this._spaces.spaceByWindow.values()]
            .map(({ split }) => split)
            .find(split => split?.windows.includes(window));
    }

    canJoin(window, workspace) {
        const owner = this._spaces.ownerOf(workspace);

        return (
            !!owner &&
            !this._spaces.spaceByWindow.get(owner).split &&
            window !== owner &&
            !this._spaces.spaceByWindow.has(window) &&
            !this.of(window) &&
            window.resizeable &&
            this._spaces.recordByWindow.get(owner).resizeable &&
            !window.on_all_workspaces &&
            window.get_window_type() === Meta.WindowType.NORMAL &&
            !window.get_transient_for() &&
            owner.get_monitor() === Main.layoutManager.primaryIndex
        );
    }

    join(window, workspace, isLeft) {
        const owner = this._spaces.ownerOf(workspace);
        const space = this._spaces.spaceByWindow.get(owner);
        const ownerRecord = this._spaces.recordByWindow.get(owner);
        const record = this._spaces.recordByWindow.get(window);

        ownerRecord.frameToRestore = ownerRecord.desktopFrame ?? this._spaces.usualFrame();
        record.frameToRestore = window.get_frame_rect();
        this._spaces.fullscreen.dropFill(ownerRecord);
        this._spaces.fullscreen.dropFill(record);

        if (window.get_monitor() !== Main.layoutManager.primaryIndex) {
            window.move_to_monitor(Main.layoutManager.primaryIndex);
        }

        window.change_workspace(workspace);
        space.split = new Split(workspace, isLeft ? [window, owner] : [owner, window]);
        this._spaces.fullscreen.emitChanged(true);
    }

    restore() {
        this.pending = this.pending.filter(({ owner, windows, ratio, frames }) => {
            if (!windows.every(window => this._spaces.recordByWindow.has(window))) {
                return false;
            }

            const space = this._spaces.spaceByWindow.get(owner);
            if (!space) {
                return true;
            }

            const [left] = windows;
            const other = windows.find(window => window !== owner);

            if (this.canJoin(other, space.workspace)) {
                this.join(other, space.workspace, other === left);
                space.split.moveTo(ratio);
                windows.forEach(
                    (window, i) =>
                        (this._spaces.recordByWindow.get(window).frameToRestore = frames[i]),
                );
            }

            return false;
        });
    }

    // A split ends when one of its windows leaves, or gets maximized or fullscreen
    endIfBroken(owner, space) {
        const { split, workspace } = space;
        const staying = split.windows.filter(
            window =>
                this._spaces.recordByWindow.get(window)?.shown &&
                !window.minimized &&
                !window.on_all_workspaces &&
                window.get_workspace() === workspace,
        );
        const leaving = split.windows.filter(
            window => this._spaces.recordByWindow.has(window) && !staying.includes(window),
        );
        const enlarged = staying.find(window => window.fullscreen || window.is_maximized());

        if (staying.length === 2 && !enlarged) {
            return;
        }

        this._end(space);

        for (const window of leaving) {
            if (window.get_workspace() === workspace) {
                window.change_workspace(this._desktopOf(window, space));
            }

            this._spaces.restoreFrame(window, this._spaces.recordByWindow.get(window));
        }

        const kept = enlarged ?? staying[0];
        if (!kept) {
            return;
        }

        this._spaces.spaceByWindow.delete(owner);
        this._spaces.spaceByWindow.set(kept, space);

        for (const window of [kept, ...staying.filter(other => other !== kept)]) {
            if (window.is_maximized()) {
                window.unmaximize();
            }

            this._spaces.fullscreen.make(window);
        }
    }

    leave(window) {
        const { workspace } = this.of(window);
        const space = this._spaces.spaceOn(workspace);
        const desktop = this._desktopOf(window, space);

        window.change_workspace(desktop);
        this.endIfBroken(this._spaces.ownerOf(workspace), space);
        desktop.activate_with_focus(window, now());
    }

    leaveAll(owner, space) {
        const { windows } = space.split;

        this._end(space);

        for (const window of windows) {
            if (window !== owner) {
                window.change_workspace(this._desktopOf(window, space));
            }

            this._spaces.restoreFrame(window, this._spaces.recordByWindow.get(window));
        }

        this._spaces.queueUpdate();
    }

    _end(space) {
        space.split.destroy();
        space.split = null;
        this._spaces.fullscreen.emitChanged(true);
    }

    _desktopOf(window, space) {
        const { desktop } = this._spaces.recordByWindow.get(window);

        const isStillDesktop = workspaces().includes(desktop) && !this._spaces.spaceOn(desktop);

        return isStillDesktop ? desktop : this._spaces.homeOf(space);
    }
}
