// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

// Fullscreen Spaces: a fullscreen window gets a workspace ("space") of its own, right beside the desktop it came from.
//
// Every change to a window only queues _sync(), which compares what is on screen with what should be and fixes the
// difference. It also runs on the lock screen ("unlock-dialog"), because GNOME would otherwise turn the extension off
// at each lock, and all spaces would be undone.

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {WindowManager} from 'resource:///org/gnome/shell/ui/windowManager.js';
import {Extension, InjectionManager} from 'resource:///org/gnome/shell/extensions/extension.js';

// How often to look whether a window has finished growing, and when to stop waiting for it.
const SETTLE_INTERVAL_MS = 40;
const SETTLE_LIMIT_MS = 1500;

// Apps draw their own maximize button, so its place is a guess: this close to the corner of the window.
const BUTTONS_WIDTH = 160;
const BUTTONS_HEIGHT = 60;

const manager = global.workspace_manager;
const now = () => global.get_current_time() || global.display.get_current_time_roundtrip();
const workspaces = () =>
    Array.from({length: manager.n_workspaces}, (_, i) => manager.get_workspace_by_index(i));

export default class FullscreenSpaces extends Extension {
    enable() {
        this._windows = new Map(); // window → {shown, desktop: the last ordinary workspace it was on, settleId}
        this._spaces = new Map(); // fullscreen window → {workspace, home: the desktop it returns to, opener}
        this._quiet = false;
        this._dragging = false;
        this._syncId = 0;
        this._wmSettings = new Gio.Settings({schema_id: 'org.gnome.desktop.wm.preferences'});

        this._overrideShell();
        global.display.connectObject(
            'window-created', (_display, window) => this._track(window, false),
            'grab-op-begin', () => (this._dragging = true),
            'grab-op-end', () => (this._dragging = false),
            this);
        global.display.list_all_windows().forEach(window => this._track(window, true));
        this._queueSync();
    }

    disable() {
        for (const [window, space] of [...this._spaces])
            this._closeSpace(window, space);
        for (const [window, record] of this._windows) {
            window.disconnectObject(this);
            if (record.settleId)
                GLib.source_remove(record.settleId);
        }
        global.display.disconnectObject(this);
        this._injections.clear();
        // Last, because closing the spaces has queued it again.
        if (this._syncId)
            global.compositor.get_laters().remove(this._syncId);
        this._injections = this._windows = this._spaces = this._wmSettings = null;
    }

    _overrideShell() {
        const extension = this;
        this._injections = new InjectionManager();

        // The window already covers the screen when it changes workspace, so there is nothing to slide.
        this._injections.overrideMethod(WindowManager.prototype, '_shouldAnimate', original => function () {
            return !extension._quiet && original.call(this);
        });

        // GNOME makes room by moving all windows one workspace along, which would mix up the spaces.
        // Moving the new workspace into place has the same result, and each window stays where it is.
        this._injections.overrideMethod(WindowManager.prototype, 'insertWorkspace', () => function (position) {
            if (Meta.prefs_get_dynamic_workspaces())
                extension._insertWorkspace(position);
        });

        // GNOME removes empty workspaces. A desktop has to stay while a fullscreen window may return to it.
        const tracker = Object.getPrototypeOf(Main.wm._workspaceTracker);
        this._injections.overrideMethod(tracker, '_checkWorkspaces', original => function () {
            // GNOME may have queued this before the extension was turned off, and still run it afterwards.
            const spaces = extension._spaces?.values() ?? [];
            const homes = new Set([...spaces].map(space => space.home));
            const held = [...homes].filter(home => !home._keepAliveId);
            held.forEach(home => (home._keepAliveId = -1));
            try {
                return original.call(this);
            } finally {
                held.forEach(home => (home._keepAliveId = 0));
            }
        });
    }

    _track(window, shown) {
        if (this._windows.has(window))
            return;
        const record = {shown, desktop: null, settleId: 0};
        const sync = () => this._queueSync();
        this._windows.set(window, record);
        window.connectObject(
            'notify::fullscreen', sync,
            'notify::minimized', sync,
            'notify::on-all-workspaces', sync,
            'workspace-changed', sync,
            'notify::maximized-horizontally', () => this._onMaximized(window, record),
            // Only now are its type and parent known.
            'shown', () => {
                record.shown = true;
                this._queueSync();
            },
            'unmanaged', () => {
                if (record.settleId)
                    GLib.source_remove(record.settleId);
                window.disconnectObject(this);
                this._windows.delete(window);
                this._queueSync();
            }, this);
    }

    _queueSync() {
        this._syncId ||= global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            this._syncId = 0;
            this._sync();
            return GLib.SOURCE_REMOVE;
        });
    }

    _sync() {
        for (const [window, space] of [...this._spaces]) {
            if (!this._wantsSpace(window))
                this._closeSpace(window, space);
            else if (window.get_workspace() !== space.workspace)
                this._followMovedWindow(window, space);
        }
        for (const [window, record] of this._windows) {
            if (!this._spaces.has(window) && this._wantsSpace(window))
                this._openWhenSettled(window, record);
        }
        for (const [owner, space] of this._spaces)
            this._evictStrangers(owner, space);

        for (const [window, record] of this._windows) {
            const workspace = window.on_all_workspaces ? null : window.get_workspace();
            if (workspace && !this._spaceOn(workspace))
                record.desktop = workspace;
        }
    }

    // Windows on a second monitor count as being on all workspaces, so they stay as they are.
    _wantsSpace(window) {
        return !!this._windows.get(window)?.shown && window.fullscreen && !window.minimized &&
            !window.on_all_workspaces && window.get_window_type() === Meta.WindowType.NORMAL;
    }

    _spaceOn(workspace) {
        return [...this._spaces.values()].find(space => space.workspace === workspace);
    }

    // Lets the window grow over its desktop first, and changes the workspace behind it when it covers everything.
    _openWhenSettled(window, record) {
        if (record.settleId)
            return;
        let waited = 0, calm = 0;
        record.settleId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, SETTLE_INTERVAL_MS, () => {
            if (this._wantsSpace(window)) {
                const monitor = global.display.get_monitor_geometry(window.get_monitor());
                const actor = window.get_compositor_private();
                const moving = ['scale-x', 'opacity'].some(name => actor?.get_transition(name));
                calm = !moving && window.get_frame_rect().equal(monitor) ? calm + 1 : 0;
                waited += SETTLE_INTERVAL_MS;
                if (calm < 2 && waited < SETTLE_LIMIT_MS)
                    return GLib.SOURCE_CONTINUE;
                this._openSpace(window);
            }
            record.settleId = 0;
            this._queueSync();
            return GLib.SOURCE_REMOVE;
        });
    }

    _openSpace(window) {
        const from = window.get_workspace();
        const focus = global.display.focus_window;
        const follow = from.active &&
            (!focus || focus === window || window.is_ancestor_of_transient(focus));
        // Another space, if it was opened from there: a slide show from a fullscreen editor, for example.
        const opener = this._spaceOn(from);
        const home = opener?.home ?? from;
        const workspace = this._insertWorkspace(from.index() + 1);
        this._spaces.set(window, {workspace, home, opener});
        this._moveOwner(window, workspace, follow);
    }

    _closeSpace(window, space) {
        const {workspace} = space;
        const {active} = workspace;
        const home = this._homeOf(space);
        this._spaces.delete(window);

        const stillHere = this._windows.has(window) && window.located_on_workspace(workspace) &&
            !window.on_all_workspaces;
        if (stillHere)
            this._moveOwner(window, home, active && !window.minimized);
        workspace.list_windows()
            .filter(other => !other.on_all_workspaces)
            .forEach(other => other.change_workspace(home));
        if (workspace.active) {
            const openerIsOpen = [...this._spaces.values()].includes(space.opener);
            (openerIsOpen ? space.opener.workspace : home).activate(now());
        }
        if (!Meta.prefs_get_dynamic_workspaces())
            manager.remove_workspace(workspace, now());
    }

    // The user moved the fullscreen window itself to another workspace.
    _followMovedWindow(window, space) {
        const target = window.get_workspace();
        const occupied = this._spaceOn(target) ||
            target.list_windows().some(other => !this._belongs(window, other));
        const follow = space.workspace.active || target.active;
        if (!occupied) {
            space.workspace = target;
            if (follow)
                target.activate_with_focus(window, now());
            return;
        }
        space.home = this._spaceOn(target)?.home ?? target;
        space.workspace = this._insertWorkspace(target.index() + 1);
        this._moveOwner(window, space.workspace, follow);
    }

    // A space is for its own window, and for the dialogs and panels over it. Everything else goes to a desktop.
    _belongs(owner, window) {
        return window === owner || window.on_all_workspaces || window.is_override_redirect() ||
            window.is_skip_taskbar() || window.get_window_type() !== Meta.WindowType.NORMAL ||
            owner.is_ancestor_of_transient(window);
    }

    _evictStrangers(owner, space) {
        for (const window of space.workspace.list_windows()) {
            const record = this._windows.get(window);
            if (!record?.shown || record.settleId || this._belongs(owner, window))
                continue;
            const follow = space.workspace.active && global.display.focus_window === window;
            const target = this._desktopFor(space, record.desktop);
            window.change_workspace(target);
            if (follow)
                target.activate_with_focus(window, now());
        }
    }

    // New windows go to the space's home, and one that was dropped here in the overview goes back. The keys for moving
    // a window also show its new workspace: then it goes on to the next desktop, so that they can pass a space.
    _desktopFor(space, cameFrom) {
        const all = workspaces();
        const home = this._homeOf(space);
        if (!all.includes(cameFrom))
            return home;
        if (!space.workspace.active)
            return cameFrom;
        const at = space.workspace.index();
        const beyond = cameFrom.index() < at ? all.slice(at + 1) : all.slice(0, at).reverse();
        return beyond.find(workspace => !this._spaceOn(workspace)) ?? home;
    }

    _homeOf(space) {
        const all = workspaces();
        if (!all.includes(space.home) || this._spaceOn(space.home)) {
            const at = all.indexOf(space.workspace);
            space.home = [...all.slice(0, Math.max(at, 0)).reverse(), ...all.slice(at + 1)]
                .find(workspace => !this._spaceOn(workspace)) ?? this._insertWorkspace(0);
        }
        return space.home;
    }

    _insertWorkspace(position) {
        const workspace = manager.append_new_workspace(false, now());
        manager.reorder_workspace(workspace, position);
        return workspace;
    }

    // While it changes workspace the window is on all of them, so that it never loses the keyboard:
    // some games minimize themselves when that happens.
    _moveOwner(window, workspace, follow) {
        if (!follow) {
            window.change_workspace(workspace);
            return;
        }
        this._quiet = true;
        try {
            window.stick();
            workspace.activate_with_focus(window, now());
            window.unstick();
        } finally {
            this._quiet = false;
        }
    }

    // Maximizing with the button goes fullscreen instead, or leaves it in apps that still show the button then.
    // Alt+click, a double click on the title bar, the keyboard and dragging to an edge still maximize.
    _onMaximized(window, record) {
        if (!record.shown || !window.is_maximized() || this._dragging || !this._pointerOnButtons(window))
            return;
        const {fullscreen} = window;
        global.compositor.get_laters().add(Meta.LaterType.BEFORE_REDRAW, () => {
            if (this._windows?.has(window) && window.is_maximized() && window.fullscreen === fullscreen) {
                // So that it gets its old size back afterwards.
                window.unmaximize();
                if (fullscreen)
                    window.unmake_fullscreen();
                else
                    window.make_fullscreen();
            }
            return GLib.SOURCE_REMOVE;
        });
    }

    _pointerOnButtons(window) {
        const [x, y, state] = global.get_pointer();
        const {BUTTON1_MASK, MOD1_MASK, MOD4_MASK, SUPER_MASK} = Clutter.ModifierType;
        // A click is over when the app maximizes. The second press of a double click isn't.
        if (state & (BUTTON1_MASK | MOD1_MASK | MOD4_MASK | SUPER_MASK))
            return false;
        // The window has not changed size yet.
        const frame = window.get_frame_rect();
        const onLeft = this._wmSettings.get_string('button-layout').split(':')[0].includes('maximize');
        const fromSide = onLeft ? x - frame.x : frame.x + frame.width - x;
        const fromTop = y - frame.y;
        return fromSide >= 0 && fromSide <= BUTTONS_WIDTH && fromTop >= 0 && fromTop <= BUTTONS_HEIGHT;
    }
}
