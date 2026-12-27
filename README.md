# Fullscreen Spaces

Every fullscreen window gets a workspace of its own, right beside the desktop it came from. Swipe to it, swipe back, and it's
gone again when you leave fullscreen. If you've used Spaces on macOS, you already know how it works.

![Making a window fullscreen, swiping to the desktop and back, and picking a space in the overview](media/hero.gif)

## Install

You need GNOME 51. It's not on extensions.gnome.org yet, so for now:

    git clone https://github.com/your-ikigai-ltd/fullscreen-spaces.git
    cd fullscreen-spaces
    ./pack.sh
    gnome-extensions install --force dist/*.zip

Log out and in again, then turn it on in the Extensions app.

GNOME has no fullscreen shortcut by default. Open the extension's settings to pick one, <kbd>Super</kbd>+<kbd>F</kbd> is a good
choice.

## How to use it

| To                               | Do this                                                                                       |
| -------------------------------- | --------------------------------------------------------------------------------------------- |
| Go fullscreen, or leave it       | Click maximize, or press your shortcut                                                        |
| Maximize as usual                | <kbd>Alt</kbd>+click maximize, or double-click the title bar                                  |
| Move between spaces              | Swipe with three fingers, or press <kbd>Super</kbd>+<kbd>Page Up</kbd> / <kbd>Page Down</kbd> |
| Get the top bar in fullscreen    | Push the pointer against the top of the screen                                                |
| See all your spaces              | Press <kbd>Super</kbd>, then move the pointer to the top                                      |
| Put two windows side by side     | In the overview, drag a window on to a fullscreen one                                         |
| Take a window to another desktop | Hold it at the left or right edge of the screen, or drag it there in the overview             |

### Fullscreen windows

Click maximize and the window slides into a space of its own. Leave fullscreen, minimize or close it and you're back on the
desktop it came from.

![Clicking maximize, then going back and forth with Super+F](media/fullscreen.gif)

### Swiping

Spaces follow your fingers and keep their speed when you let go. You can swipe again before they've come to rest.

![Swiping through three spaces and flicking back](media/swipe.gif)

### The top bar

Push the pointer against the top of the screen and the bar comes down, with the window moving out of its way. It has buttons to
leave fullscreen and to close the window.

![The top bar coming down over a fullscreen window](media/topbar.gif)

### Split View

In the overview, drag a window on to the left or right half of a fullscreen one. Drag the divider to resize, double-click it for
equal halves, or drag a title bar to the other side to swap them.

![Dragging a window on to a fullscreen one and moving the divider](media/split.gif)

### All your spaces

The bar at the top of the overview has all your desktops and fullscreen windows. Click one to go there, drag to reorder, and use
**+** to add a desktop. Desktops stay until you remove them, also after logging in again.

![Adding, moving and removing a desktop in the overview](media/overview.gif)

## Settings

- **Fullscreen Shortcut** is the same one as in GNOME's own keyboard settings.
- **Keep Desktops** is on by default. Turn it off to have GNOME add and remove desktops as needed.
- **New Windows Go Fullscreen** gives new windows of a fullscreen app a space too. Turn it off to have them open on the desktop.

## Good to know

- **No maximize button?** GNOME only shows the close button on some systems. You can turn the others on in Tweaks, under Windows.
- **Chrome** keeps its tabs and address bar in fullscreen, and so do Chromium, Brave, Edge and Vivaldi. Press
  <kbd>F11</kbd> to hide them.
- **Second monitors** stay as they are, unless you've set workspaces to span all displays. GNOME only has one row of workspaces
  for all monitors.
- **Logging out** closes your fullscreen spaces, but the lock screen doesn't.
- **On Ubuntu**, this lets the Dock come out over fullscreen windows:

      gsettings set org.gnome.shell.extensions.dash-to-dock autohide-in-fullscreen true

Curious how it works, or want to change something? Have a look at [HOW-IT-WORKS.md](HOW-IT-WORKS.md).

## Licence

GPL-2.0-or-later, same as GNOME Shell. Not affiliated with GNOME or Apple.
