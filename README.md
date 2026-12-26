# Fullscreen Spaces

A GNOME Shell extension that makes fullscreen windows work as they do on macOS: each one gets a workspace (a "space") of its own,
right beside the desktop it came from.

- **Going fullscreen** puts the window in a new space. Leaving fullscreen, minimizing or closing it brings you back to its desktop,
  and the space goes away.
- **The maximize button** goes fullscreen, like the green button on macOS. Alt+click maximizes as usual, and so do a double click
  on the title bar, the keyboard, and dragging to an edge.
- **A space is exclusive** to its window, with its dialogs. Other windows that open there, or are dropped there, go to a desktop.
- It works with dynamic and with fixed workspaces, and spaces outlast the lock screen.

Windows on a second monitor stay as they are, unless workspaces span all displays.

## Install

It needs GNOME 51.

    git clone https://github.com/your-ikigai-ltd/fullscreen-spaces.git
    ln -s "$PWD/fullscreen-spaces" ~/.local/share/gnome-shell/extensions/fullscreen-spaces@local

Log out and in again, and then:

    gnome-extensions enable fullscreen-spaces@local

GNOME has no key for fullscreen by default. This makes it Super+F:

    gsettings set org.gnome.desktop.wm.keybindings toggle-fullscreen "['<Super>f']"

## Good to know

Apps draw their own maximize buttons, so the extension guesses from where the pointer is: a window that is maximized while the
pointer is near the corner with the buttons goes fullscreen.

It replaces private methods of GNOME Shell (`WindowManager._shouldAnimate`, `WindowManager.insertWorkspace` and
`WorkspaceTracker._checkWorkspaces`), so it has to be checked again for each new version of GNOME.

## Licence

GPL-2.0-or-later, as GNOME Shell itself. Not affiliated with GNOME or Apple.
