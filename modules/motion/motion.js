// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Mtk from 'gi://Mtk';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {
    MonitorGroup,
    WorkspaceAnimationController,
} from 'resource:///org/gnome/shell/ui/workspaceAnimation.js';
import { WorkspaceSwitcherPopup } from 'resource:///org/gnome/shell/ui/workspaceSwitcherPopup.js';

import { manager } from '@modules/core/workspaces.js';

const STIFFNESS = 12;
const PULL_LIMIT = 0.35;
const PULL_EASE = 0.55;
const NEARLY_THERE = 0.1;
const FADE_MS = 250;

export const reducedMotion = () => St.Settings.get().reducedMotion === St.ReducedMotion.REDUCE;

// The further you pull past the last space, the less it moves
const rubberBand = overshoot => {
    const distance = Math.abs(overshoot);
    const moved = PULL_LIMIT * (1 - 1 / (1 + (distance * PULL_EASE) / PULL_LIMIT));

    return Math.sign(overshoot) * moved;
};

// Critically damped, times are in ms
export class Spring {
    constructor({ from, to, velocity = 0 }) {
        this.to = to;
        this._distance = from - to;

        // Quick flicks need a stiffer spring or it overshoots
        const towards = -Math.sign(this._distance) * velocity;

        this._rate = STIFFNESS / 1000;

        if (this._distance !== 0 && towards > 0) {
            this._rate = Math.max(this._rate, towards / Math.abs(this._distance));
        }

        this._slope = velocity + this._rate * this._distance;
    }

    at(time) {
        const decay = Math.exp(-this._rate * time);
        const distance = (this._distance + this._slope * time) * decay;

        return {
            position: this.to + distance,
            velocity: this._slope * decay - this._rate * distance,
        };
    }
}

export class Motion {
    constructor(injections, onBegin) {
        this._onBegin = onBegin;
        this._controller = Main.wm._workspaceAnimation;
        this._tracker = this._controller._swipeTracker;
        this._timeline = null;
        this._interrupting = false;
        this._overrideController(injections);
        this._overrideTracker(injections);

        // Gnome waits for the popup to destroy itself
        injections.overrideMethod(
            WorkspaceSwitcherPopup.prototype,
            'display',
            () =>
                function () {
                    this.destroy();
                },
        );
        Main.overview.connectObject('showing', () => this.finish(), this);
        Main.layoutManager.connectObject('monitors-changed', () => this.finish(), this);
    }

    destroy() {
        this.finish();
        Main.overview.disconnectObject(this);
        Main.layoutManager.disconnectObject(this);
    }

    get active() {
        return !!this._controller._switchData;
    }

    finish() {
        this._stop();

        const data = this._controller._switchData;

        if (data) {
            this._controller._finishWorkspaceSwitch(data);
        }
    }

    _overrideController(injections) {
        const motion = this;
        const { prototype } = WorkspaceAnimationController;

        // Not using gnome's grab here, it holds the keyboard until the animation's done
        injections.overrideMethod(
            prototype,
            '_prepareWorkspaceSwitch',
            () =>
                function () {
                    if (!this._switchData) {
                        motion._prepare(this, false);
                    }
                },
        );
        injections.overrideMethod(
            prototype,
            'animateSwitch',
            () =>
                function (from, to, _direction, onComplete) {
                    onComplete();
                    motion._animateSwitch(
                        manager.get_workspace_by_index(from),
                        manager.get_workspace_by_index(to),
                    );
                },
        );
        injections.overrideMethod(prototype, 'cancelSwitchAnimation', () => () => {});
    }

    // Gnome binds its handlers early, so have to override the tracker itself
    _overrideTracker(injections) {
        const motion = this;

        injections.overrideMethod(
            this._tracker,
            '_beginGesture',
            () =>
                function (x, y) {
                    if (this._state) {
                        return;
                    }

                    const monitor = global.display.get_monitor_index_for_rect(
                        new Mtk.Rectangle({ x, y, width: 1, height: 1 }),
                    );

                    const hasSpaces =
                        !Meta.prefs_get_workspaces_only_on_primary() ||
                        monitor === Main.layoutManager.primaryIndex;

                    if (hasSpaces) {
                        motion._beginSwipe(monitor);
                    }
                },
        );
        injections.overrideMethod(
            this._tracker,
            '_updateGesture',
            () =>
                function (delta, distance) {
                    // A window can go fullscreen halfway through a swipe, and that ends it
                    if (!this._state || !motion.active) {
                        return;
                    }

                    const first = this._snapPoints[0];
                    const last = this._snapPoints.at(-1);
                    const wanted = this._progress + motion._overshoot + delta / distance;

                    this._progress = Math.clamp(wanted, ...this._getBounds(this._initialProgress));
                    motion._overshoot = wanted - Math.clamp(wanted, first, last);
                    motion._place(this._progress + rubberBand(motion._overshoot));
                },
        );
        injections.overrideMethod(
            this._tracker,
            '_endGesture',
            () =>
                function (velocity, distance, isTouchpad) {
                    if (!this._state) {
                        return;
                    }

                    const target = this._getEndProgress(velocity, distance, isTouchpad);

                    this._reset();
                    motion._endSwipe(target, motion._overshoot ? 0 : velocity / distance);
                },
        );
        injections.overrideMethod(
            this._tracker,
            '_interrupt',
            () =>
                function () {
                    const target = this._cancelProgress;

                    this._reset();
                    this._panGesture.cancel();

                    if (!motion._interrupting) {
                        motion._endSwipe(target, 0);
                    }
                },
        );
    }

    _prepare(controller, fades) {
        const { monitors, primaryMonitor } = Main.layoutManager;
        const switching = Meta.prefs_get_workspaces_only_on_primary() ? [primaryMonitor] : monitors;
        const indices = [...Array(manager.n_workspaces).keys()];
        const data = { monitors: [], gestureActivated: false, inProgress: false };

        controller._switchData = data;

        for (const monitor of switching) {
            const group = new MonitorGroup(monitor, indices, controller.movingWindow);

            group.reactive = true;
            Main.uiGroup.insert_child_above(group, global.window_group);

            for (const { windowActor, clone } of group.get_child_at_index(1)._windowRecords) {
                windowActor.connectObject(
                    'notify::position',
                    () => clone.set_position(windowActor.x - monitor.x, windowActor.y - monitor.y),
                    clone,
                );
            }

            data.monitors.push(group);
        }

        this._position = manager.get_active_workspace_index();
        Main.wm.blockWorkspaceUpdates();
        global.compositor.disable_unredirect();
        this._onBegin(data, fades);
    }

    _isCurrent({ monitors }) {
        const shown = monitors[0]._workspaceGroups.map(group => group.workspace);

        return (
            shown.length === manager.n_workspaces &&
            shown.every((workspace, i) => workspace === manager.get_workspace_by_index(i))
        );
    }

    _animateSwitch(from, to) {
        const controller = this._controller;

        this._interruptSwipe();

        if (!St.Settings.get().enableAnimations) {
            this.finish();
            return;
        }

        const { movingWindow } = controller;
        const fades = reducedMotion();
        const canContinue =
            controller._switchData &&
            this._isCurrent(controller._switchData) &&
            !movingWindow &&
            !fades;
        let velocity = 0;

        if (canContinue) {
            velocity = this._stop();
        } else {
            this.finish();
        }

        if (!controller._switchData) {
            controller.movingWindow = movingWindow;
            this._prepare(controller, fades);
            this._place(from.index());
        }

        if (fades) {
            this._fade();
        } else {
            this._spring(to.index(), velocity);
        }
    }

    _beginSwipe(monitor) {
        const controller = this._controller;

        if (controller._switchData && !this._isCurrent(controller._switchData)) {
            this.finish();
        }

        this._stop();
        controller._prepareWorkspaceSwitch();

        const data = controller._switchData;

        data.monitors.forEach(group => (group.reactive = true));

        const group = data.monitors.find(({ index }) => index === monitor);
        const points = group.getSnapPoints();
        const position = Math.clamp(this._position, 0, points.length - 1);

        this._overshoot = 0;
        this._tracker.orientation =
            manager.layout_rows === -1
                ? Clutter.Orientation.VERTICAL
                : Clutter.Orientation.HORIZONTAL;
        this._tracker.confirmSwipe(group.baseDistance, points, position, Math.round(position));
    }

    _endSwipe(target, velocity) {
        const workspace = manager.get_workspace_by_index(Math.round(target));
        const data = this._controller._switchData;

        if (!data) {
            return;
        }

        if (workspace && !workspace.active) {
            // Stops gnome animating it too
            data.gestureActivated = true;
            workspace.activate(
                Clutter.get_current_event_time() || global.display.get_current_time_roundtrip(),
            );
            data.gestureActivated = false;
        }

        if (this._controller._switchData === data) {
            this._spring(Math.round(target), velocity);
        }
    }

    _interruptSwipe() {
        this._interrupting = true;
        this._tracker.enabled = false;
        this._tracker.enabled = true;
        this._interrupting = false;
    }

    _place(position) {
        const { monitors } = this._controller._switchData;

        this._position = position;

        for (const group of monitors) {
            const within = Math.clamp(position, 0, group._workspaceGroups.length - 1);
            const beyond = Math.round((within - position) * group.baseDistance);
            const isRtl = Clutter.get_default_text_direction() === Clutter.TextDirection.RTL;

            group.progress = within;

            if (manager.layout_rows === -1) {
                group._container.translation_y = beyond;
            } else {
                group._container.translation_x = isRtl ? -beyond : beyond;
            }
        }
    }

    _spring(to, velocity) {
        this._stop();

        const { monitors } = this._controller._switchData;
        const [group] = monitors;
        const spring = new Spring({ from: this._position, to, velocity });
        const timeline = new Clutter.Timeline({ actor: group, duration: GLib.MAXINT32 });

        this._timeline = timeline;

        const speed = 1 / St.Settings.get().slowDownFactor;

        this._velocityNow = () => spring.at(timeline.get_elapsed_time() * speed).velocity;
        timeline.connect('new-frame', (_timeline, elapsed) => {
            const { position } = spring.at(elapsed * speed);
            const left = Math.abs(position - to);

            if (elapsed > 0 && left * group.baseDistance < 0.5) {
                this.finish();
                return;
            }

            if (left < NEARLY_THERE) {
                monitors.forEach(other => (other.reactive = false));
            }

            this._place(position);
        });
        timeline.start();
    }

    _fade() {
        const data = this._controller._switchData;

        for (const group of data.monitors) {
            group.reactive = false;
            group.ease({
                opacity: 0,
                duration: FADE_MS,
                mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => {
                    if (this._controller._switchData === data) {
                        this.finish();
                    }
                },
            });
        }
    }

    _stop() {
        if (!this._timeline) {
            return 0;
        }

        const velocity = this._velocityNow();

        this._timeline.stop();
        this._timeline = null;

        return velocity;
    }
}
