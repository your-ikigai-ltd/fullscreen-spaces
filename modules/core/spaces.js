// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import { Desktops } from '@modules/core/desktops.js';
import { EdgeDrag } from '@modules/windows/edgeDrag.js';
import { Fill, hidesToolbar } from '@modules/windows/fill.js';
import { Fullscreen } from '@modules/windows/fullscreen.js';
import { Motion } from '@modules/motion/motion.js';
import { Overrides } from '@modules/core/overrides.js';
import { SpacesBar } from '@modules/ui/spacesBar.js';
import { SplitView } from '@modules/splitView/splitView.js';
import { TopBar, pressed } from '@modules/ui/topBar.js';
import { Transitions } from '@modules/motion/transitions.js';
import { WindowButtons } from '@modules/windows/windowButtons.js';
import { manager, moveWindows, now, workspaces } from '@modules/core/workspaces.js';

const SETTLE_INTERVAL_MS = 40;
const SETTLE_LIMIT_MS = 1500;

const MIN_DOCUMENT_PART = 1 / 6;

const BEFORE_RESTART = 'before-restart';
const RESTART_MS = 1000;

const plainFrame = frame =>
    frame ? { x: frame.x, y: frame.y, width: frame.width, height: frame.height } : null;

const isSameApp = (window, other) => {
    const tracker = Shell.WindowTracker.get_default();

    return tracker.get_window_app(window) === tracker.get_window_app(other);
};

export class Spaces {
    constructor(settings) {
        this.recordByWindow = new Map();
        this.spaceByWindow = new Map();
        this.skipAnimations = false;
        this.dragging = false;
        this._settings = settings;
        this._updateId = 0;

        this.transitions = new Transitions(this);
        this.splitView = new SplitView(this);
        this.fullscreen = new Fullscreen(this);
        this.topBar = new TopBar({
            window: () => this._windowInFront(),
            leave: window => this._leave(window),
            divider: () => this.splitView.active?.divider,
        });
        this.windowButtons = new WindowButtons(settings, () =>
            [...this.recordByWindow.keys()].filter(hidesToolbar),
        );
        this._overrides = new Overrides(this);
        this.motion = new Motion(this._overrides.injections, (data, fades) =>
            this.transitions.onSwitchBegin(data, fades),
        );
        this.desktops = new Desktops(settings, workspace => !!this.spaceOn(workspace));
        this._edgeDrag = new EdgeDrag(
            workspace => !!this.spaceOn(workspace),
            window => !this.splitView.of(window) && !this.recordByWindow.get(window)?.fill,
        );
        this._spacesBar = new SpacesBar({
            desktops: this.desktops,
            isSpace: workspace => !!this.spaceOn(workspace),
            nameOf: workspace => this._nameOf(workspace),
            leave: workspace => this._leaveAll(workspace),
            canJoin: (window, workspace) => this.splitView.canJoin(window, workspace),
            join: (window, workspace, isLeft) => this.splitView.join(window, workspace, isLeft),
        });

        this._connect();
        this.fullscreen.updateShortcut();
        global.display.list_all_windows().forEach(window => this._track(window, true));
        this._resume();
        this.queueUpdate();
    }

    destroy() {
        this.transitions.destroy();
        this.motion.destroy();
        this.topBar.destroy();
        this._spacesBar.destroy();
        this._edgeDrag.destroy();
        this.desktops.destroy();
        this._saveForRestart();

        for (const [, { split, workspace }] of [...this.spaceByWindow]) {
            if (split) {
                this._leaveAll(workspace);
            }
        }

        for (const [window, space] of [...this.spaceByWindow]) {
            this._closeSpace(window, space);
        }

        for (const [window, record] of this.recordByWindow) {
            window.disconnectObject(this);

            if (record.settleId) {
                GLib.source_remove(record.settleId);
            }

            this.fullscreen.dropFill(record);
        }

        this.fullscreen.destroy();
        global.display.disconnectObject(this);
        global.window_manager.disconnectObject(this);
        manager.disconnectObject(this);
        this.windowButtons.destroy();
        this._overrides.destroy();
        this.recordByWindow.clear();
        this.spaceByWindow.clear();
        this.desktops = null;
        Main.layoutManager._updateFullscreen();
        Main.wm._workspaceTracker?._queueCheckWorkspaces();

        // Keep this last - closing the spaces queues another update
        if (this._updateId) {
            global.compositor.get_laters().remove(this._updateId);
        }
    }

    _connect() {
        global.display.connectObject(
            'window-created',
            (_display, window) => this._track(window, false),
            'grab-op-begin',
            (_display, window) => {
                this.dragging = true;
                this.splitView.of(window)?.onGrabBegin(window);
                this.recordByWindow.get(window)?.fill?.onGrabBegin();
            },
            'grab-op-end',
            (_display, window, op) => {
                this.dragging = false;

                if (!this.recordByWindow.has(window)) {
                    return;
                }

                this.splitView.of(window)?.onGrabEnd(window, op);
                this.withoutAnimations(true, () =>
                    this.recordByWindow.get(window).fill?.onGrabEnd(),
                );
            },
            'notify::focus-window',
            () => this.fullscreen.updateShortcut(),
            this,
        );
        // X11 windows never emit shown, so have to use map
        global.window_manager.connectObject(
            'map',
            (_manager, actor) => this._onShown(actor.meta_window),
            this,
        );
        manager.connectObject(
            'active-workspace-changed',
            () => {
                this.fullscreen.emitChanged();
                this._updateWindowButtons();
            },
            this,
        );
    }

    // Gnome restarts us when an earlier extension gets disabled, and that happens on every lock
    _saveForRestart() {
        const splits = this._splitsToSave();
        const fills = [...this.recordByWindow]
            .filter(([, { fill }]) => fill)
            .map(([window, { fill }]) => ({
                window: window.get_id(),
                frame: plainFrame(fill.frame),
            }));

        if (splits.length === 0 && fills.length === 0) {
            return;
        }

        const time = GLib.get_monotonic_time() / 1000;

        this._settings.set_string(BEFORE_RESTART, JSON.stringify({ time, splits, fills }));
    }

    _splitsToSave() {
        const ids = windows => windows.map(window => window.get_id());
        const splits = this.splitView.pending.map(({ owner, windows, ratio, frames }) => ({
            owner: owner.get_id(),
            windows: ids(windows),
            ratio,
            frames,
        }));

        for (const [owner, { split }] of this.spaceByWindow) {
            if (!split?.windows.every(window => this.recordByWindow.has(window))) {
                continue;
            }

            splits.push({
                owner: owner.get_id(),
                windows: ids(split.windows),
                ratio: split.ratio,
                frames: split.windows.map(window =>
                    plainFrame(this.recordByWindow.get(window).frameToRestore),
                ),
            });
        }

        return splits;
    }

    _resume() {
        const saved = this._settings.get_string(BEFORE_RESTART);
        if (!saved) {
            return;
        }

        this._settings.reset(BEFORE_RESTART);

        const { time, splits, fills } = JSON.parse(saved);
        const passed = GLib.get_monotonic_time() / 1000 - time;

        if (passed < 0 || passed > RESTART_MS) {
            return;
        }

        const byId = new Map(
            [...this.recordByWindow.keys()].map(window => [window.get_id(), window]),
        );

        for (const { window: id, frame } of fills) {
            const record = this.recordByWindow.get(byId.get(id));
            if (!record) {
                continue;
            }

            record.fill = new Fill(byId.get(id), frame);
            record.fill.place();
        }

        this.splitView.pending = splits
            .map(split => ({
                ...split,
                owner: byId.get(split.owner),
                windows: split.windows.map(id => byId.get(id)),
            }))
            .filter(({ windows }) => windows.every(window => window));

        for (const { owner } of this.splitView.pending) {
            this.fullscreen.make(owner);
        }
    }

    _track(window, shown) {
        if (this.recordByWindow.has(window)) {
            return;
        }

        const record = {
            // If it's been on screen yet
            shown,
            // The last desktop it was on
            desktop: null,
            // Timeout while waiting for it to settle
            settleId: 0,
            // Where it goes fullscreen from, only set while that's starting
            startFrame: null,
            // Its size on the desktop, from before it went fullscreen
            desktopFrame: null,
            // The size to give it when it's back on a desktop
            frameToRestore: null,
            // The fullscreen window it opened next to, so it can stay in that space
            guestOf: null,
            // From before it was fullscreen
            resizeable: true,
            // Only for browsers, see fill.js
            fill: null,
        };
        const update = () => this.queueUpdate();

        this.recordByWindow.set(window, record);
        window.connectObject(
            'notify::fullscreen',
            update,
            'notify::minimized',
            update,
            'notify::on-all-workspaces',
            update,
            'workspace-changed',
            update,
            'notify::maximized-horizontally',
            () => this.fullscreen.onMaximizedChanged(window, record),
            'shown',
            () => this._onShown(window),
            'unmanaging',
            () => {
                const space = this.spaceByWindow.get(window);

                if (space?.workspace.active) {
                    space.picture = this._pictureOf(window);
                }
            },
            'unmanaged',
            () => this._untrack(window, record),
            this,
        );
    }

    _untrack(window, record) {
        if (record.settleId) {
            GLib.source_remove(record.settleId);
        }

        window.disconnectObject(this);
        this.recordByWindow.delete(window);
        this.queueUpdate();
    }

    _onShown(window) {
        const record = this.recordByWindow.get(window);
        if (!record || record.shown) {
            return;
        }

        record.shown = true;
        this._onOpenedInSpace(window, record);
        this.queueUpdate();
    }

    queueUpdate() {
        this._updateId ||= global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._updateId = 0;
            this._updateSpaces();

            return GLib.SOURCE_REMOVE;
        });
    }

    _updateSpaces() {
        this._updateSplits();
        this._updateOpenSpaces();
        this._openNewSpaces();
        this.splitView.restore();

        for (const [owner, space] of this.spaceByWindow) {
            this._evictStrangers(owner, space);
        }

        this._updateRecords();
        this._spacesBar.updateSpaces();
        this._updateWindowButtons();
    }

    _updateSplits() {
        for (const [window, space] of [...this.spaceByWindow]) {
            if (space.split) {
                this.splitView.endIfBroken(window, space);
            }
        }
    }

    _updateOpenSpaces() {
        for (const [window, space] of [...this.spaceByWindow]) {
            if (space.split) {
                continue;
            }

            if (!this._wantsSpace(window)) {
                this._closeSpace(window, space);
            } else if (window.get_workspace() !== space.workspace) {
                this._followMovedWindow(window, space);
            }
        }
    }

    _openNewSpaces() {
        for (const [window, record] of this.recordByWindow) {
            if (!this.spaceByWindow.has(window) && this._wantsSpace(window)) {
                this._openWhenSettled(window, record);
            }
        }
    }

    _updateRecords() {
        for (const [window, record] of this.recordByWindow) {
            if (!window.fullscreen && !record.fill) {
                record.resizeable = window.resizeable;
            }

            const workspace = window.on_all_workspaces ? null : window.get_workspace();

            if (workspace && !this.spaceOn(workspace)) {
                record.desktop = workspace;
            }
        }
    }

    _updateWindowButtons() {
        const workspace = manager.get_active_workspace();
        const owner = this.ownerOf(workspace);

        if (
            !this.recordByWindow.has(owner) ||
            owner.get_monitor() !== Main.layoutManager.primaryIndex
        ) {
            this.windowButtons.show();
            return;
        }

        // Dialogs and windows on other monitors still need theirs
        const { NORMAL, DIALOG, MODAL_DIALOG } = Meta.WindowType;
        const inSpace = this.splitView.active?.windows ?? [owner];
        const hasOthers = [...this.recordByWindow.keys()].some(
            window =>
                !inSpace.includes(window) &&
                !window.minimized &&
                window.located_on_workspace(workspace) &&
                [NORMAL, DIALOG, MODAL_DIALOG].includes(window.get_window_type()),
        );

        if (hasOthers) {
            this.windowButtons.show();
        } else {
            this.windowButtons.hide();
        }
    }

    _wantsSpace(window) {
        const record = this.recordByWindow.get(window);

        return (
            !!record?.shown &&
            (window.fullscreen || !!record.fill) &&
            !window.minimized &&
            !window.on_all_workspaces &&
            window.get_window_type() === Meta.WindowType.NORMAL
        );
    }

    _onOpenedInSpace(window, record) {
        const owner = this.ownerOf(window.get_workspace());
        if (
            !owner?.get_workspace().active ||
            window.fullscreen ||
            window.get_monitor() !== owner.get_monitor() ||
            this._belongs(owner, window) ||
            !isSameApp(owner, window)
        ) {
            return;
        }

        // Could be a tab that's still being dragged out
        if (pressed()) {
            this._waitForRelease(window, record);
            return;
        }

        if (!this._isDocument(window)) {
            record.guestOf = owner;
        } else if (this._settings.get_boolean('new-windows-fullscreen')) {
            this.fullscreen.make(
                window,
                window.is_maximized() ? this.usualFrame() : window.get_frame_rect(),
            );
        }
    }

    _waitForRelease(window, record) {
        record.settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_INTERVAL_MS, () => {
            if (pressed()) {
                return GLib.SOURCE_CONTINUE;
            }

            record.settleId = 0;
            this._onOpenedInSpace(window, record);
            this.queueUpdate();

            return GLib.SOURCE_REMOVE;
        });
    }

    // Small windows are usually settings or a popup, those can stay in the space
    _isDocument(window) {
        const { width, height } = window.get_frame_rect();
        const monitor = global.display.get_monitor_geometry(window.get_monitor());
        const part = (width * height) / (monitor.width * monitor.height);

        return window.can_maximize() && part >= MIN_DOCUMENT_PART;
    }

    spaceOn(workspace) {
        return [...this.spaceByWindow.values()].find(space => space.workspace === workspace);
    }

    ownerOf(workspace) {
        return [...this.spaceByWindow].find(([, space]) => space.workspace === workspace)?.[0];
    }

    _nameOf(workspace) {
        const owner = this.ownerOf(workspace);
        if (!owner) {
            return this.desktops.nameOf(workspace);
        }

        const windows = (this.spaceByWindow.get(owner).split?.windows ?? [owner]).filter(window =>
            this.recordByWindow.has(window),
        );
        const tracker = Shell.WindowTracker.get_default();

        return windows
            .map(window => tracker.get_window_app(window)?.get_name() ?? window.title)
            .join(' & ');
    }

    _openWhenSettled(window, record) {
        if (record.settleId) {
            return;
        }

        if (this.transitions.slide?.window === window) {
            this._openSpace(window);
            return;
        }

        let waited = 0;
        let settledChecks = 0;

        record.settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_INTERVAL_MS, () => {
            if (this._wantsSpace(window)) {
                const monitor = global.display.get_monitor_geometry(window.get_monitor());
                const actor = window.get_compositor_private();
                const isMoving = ['scale-x', 'opacity'].some(name => actor?.get_transition(name));
                const isSettled = !isMoving && window.get_frame_rect().equal(monitor);

                settledChecks = isSettled ? settledChecks + 1 : 0;
                waited += SETTLE_INTERVAL_MS;

                if (settledChecks < 2 && waited < SETTLE_LIMIT_MS) {
                    return GLib.SOURCE_CONTINUE;
                }

                this._openSpace(window);
            }

            record.settleId = 0;
            this.queueUpdate();

            return GLib.SOURCE_REMOVE;
        });
    }

    _openSpace(window) {
        const from = window.get_workspace();
        const follow = this.hasAttention(window);
        const opener = this.spaceOn(from);
        const home = opener?.home ?? from;
        const workspace = this.insertWorkspace(from.index() + 1);

        this.spaceByWindow.set(window, {
            workspace,
            // The desktop to go back to
            home,
            // The space it was opened from, if there is one
            opener,
            // Only while two windows share it
            split: null,
            // Stands in for the window once it's gone
            picture: null,
        });
        this._moveOwner(window, workspace, follow);
    }

    hasAttention(window) {
        const focus = global.display.focus_window;
        // Desktop icons get the focus when nothing else has it
        const isIdle = !focus || focus.get_window_type() === Meta.WindowType.DESKTOP;

        return (
            window.get_workspace().active &&
            (isIdle || focus === window || window.is_ancestor_of_transient(focus))
        );
    }

    _closeSpace(window, space) {
        const { workspace } = space;
        const { active } = workspace;
        const home = this.homeOf(space);
        const record = this.recordByWindow.get(window);

        if (active && window.minimized) {
            space.picture = this._pictureOf(window);
        }

        this.spaceByWindow.delete(window);

        const stillHere =
            this.recordByWindow.has(window) &&
            window.located_on_workspace(workspace) &&
            !window.on_all_workspaces;

        if (stillHere) {
            this._moveOwner(window, home, active && !window.minimized);
            this.restoreFrame(window, record);
        }

        moveWindows(workspace, home);

        if (workspace.active) {
            const openerIsOpen = [...this.spaceByWindow.values()].includes(space.opener);
            const target = openerIsOpen ? space.opener.workspace : home;

            this.transitions.whileClosing(space, () => target.activate(now()));
        }

        if (this.desktops.canChange) {
            manager.remove_workspace(workspace, now());
        }
    }

    _followMovedWindow(window, space) {
        const target = window.get_workspace();
        const occupied =
            this.spaceOn(target) ||
            target.list_windows().some(other => !this._belongs(window, other));
        const follow = space.workspace.active || target.active;

        if (!occupied) {
            space.workspace = target;

            if (follow) {
                target.activate_with_focus(window, now());
            }

            return;
        }

        const old = space.workspace;

        space.home = this.spaceOn(target)?.home ?? target;
        space.workspace = this.insertWorkspace(target.index() + 1);
        this._moveOwner(window, space.workspace, follow);
        moveWindows(old, space.workspace);

        if (this.desktops.canChange) {
            manager.remove_workspace(old, now());
        }
    }

    _belongs(owner, window) {
        return (
            window === owner ||
            window.on_all_workspaces ||
            window.is_override_redirect() ||
            window.is_skip_taskbar() ||
            window.get_window_type() !== Meta.WindowType.NORMAL ||
            owner.is_ancestor_of_transient(window) ||
            this.recordByWindow.get(window)?.guestOf === owner
        );
    }

    _evictStrangers(owner, space) {
        for (const window of space.workspace.list_windows()) {
            const record = this.recordByWindow.get(window);
            const owners = space.split?.windows ?? [owner];

            if (
                !record?.shown ||
                record.settleId ||
                owners.some(one => this._belongs(one, window))
            ) {
                continue;
            }

            const follow = space.workspace.active && global.display.focus_window === window;
            const target = this._desktopFor(space, record.desktop);

            window.change_workspace(target);

            if (follow) {
                target.activate_with_focus(window, now());
            }
        }
    }

    _windowInFront() {
        const { focus_window: focus } = global.display;
        const windows = this.splitView.active?.windows.filter(window =>
            this.recordByWindow.has(window),
        );

        return (
            windows?.find(
                window => window === focus || (focus && window.is_ancestor_of_transient(focus)),
            ) ??
            windows?.[0] ??
            this.ownerOf(manager.get_active_workspace())
        );
    }

    _leave(window) {
        if (this.splitView.of(window)) {
            this.splitView.leave(window);
        } else {
            this.fullscreen.unmake(window);
        }
    }

    _leaveAll(workspace) {
        const owner = this.ownerOf(workspace);
        const space = this.spaceByWindow.get(owner);

        if (space?.split) {
            this.splitView.leaveAll(owner, space);
        } else if (owner) {
            this.fullscreen.unmake(owner);
        }
    }

    usualFrame() {
        const { x, y, width, height } = Main.layoutManager.getWorkAreaForMonitor(
            Main.layoutManager.primaryIndex,
        );
        const [w, h] = [Math.round((width * 2) / 3), Math.round((height * 2) / 3)];

        return {
            x: x + Math.round((width - w) / 2),
            y: y + Math.round((height - h) / 2),
            width: w,
            height: h,
        };
    }

    restoreFrame(window, record) {
        const { frameToRestore: frame } = record;

        record.frameToRestore = null;

        if (frame) {
            window.move_resize_frame(false, frame.x, frame.y, frame.width, frame.height);
        }
    }

    withoutAnimations(skip, action) {
        this.skipAnimations = skip;

        try {
            action();
        } finally {
            this.skipAnimations = false;
        }
    }

    // If you're looking at the space, the window goes past it to the other side
    _desktopFor(space, cameFrom) {
        const all = workspaces();
        const home = this.homeOf(space);

        if (!all.includes(cameFrom)) {
            return home;
        }

        if (!space.workspace.active) {
            return cameFrom;
        }

        const index = space.workspace.index();
        const beyond =
            cameFrom.index() < index ? all.slice(index + 1) : all.slice(0, index).reverse();

        return beyond.find(workspace => !this.spaceOn(workspace)) ?? home;
    }

    homeOf(space) {
        const all = workspaces();

        if (all.includes(space.home) && !this.spaceOn(space.home)) {
            return space.home;
        }

        const index = all.indexOf(space.workspace);
        const before = all.slice(0, Math.max(index, 0)).reverse();
        const after = all.slice(index + 1);
        const nearest = [...before, ...after].find(workspace => !this.spaceOn(workspace));

        space.home = nearest ?? this.insertWorkspace(0);

        return space.home;
    }

    insertWorkspace(position) {
        const workspace = manager.append_new_workspace(false, now());

        manager.reorder_workspace(workspace, position);

        return workspace;
    }

    // Sticky while it moves so it never loses focus - some games minimise themselves if it does
    _moveOwner(window, workspace, follow) {
        if (!follow) {
            window.change_workspace(workspace);
            return;
        }

        this.motion.finish();
        this.withoutAnimations(true, () => {
            window.stick();
            workspace.activate_with_focus(window, now());
            window.unstick();
        });
    }

    _pictureOf(window) {
        try {
            return window.get_compositor_private().paint_to_content(window.get_frame_rect());
        } catch {
            return null;
        }
    }
}
