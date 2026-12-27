// SPDX-FileCopyrightText: 2026 Your Ikigai Ltd
// SPDX-License-Identifier: GPL-2.0-or-later

export const manager = global.workspace_manager;
export const now = () => global.get_current_time() || global.display.get_current_time_roundtrip();
export const workspaces = () =>
    Array.from({ length: manager.n_workspaces }, (_, i) => manager.get_workspace_by_index(i));

export function moveWindows(from, to) {
    from.list_windows()
        .filter(window => !window.on_all_workspaces)
        .forEach(window => window.change_workspace(to));
}
