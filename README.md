# Fullscreen Spaces

I'm moving from macOS to Linux and the one thing I really missed was Spaces, so I made this. Make a window fullscreen and it gets
its own workspace right next to your desktop - swipe over to it, swipe back, and it's gone when you leave fullscreen.

![Making a window fullscreen, swiping to the desktop and back, and picking a space in the overview](media/hero.gif)

## Install

You'll need GNOME 51. It's not on extensions.gnome.org yet, so for now you have to install it yourself:

    git clone https://github.com/your-ikigai-ltd/fullscreen-spaces.git
    cd fullscreen-spaces
    ./pack.sh
    gnome-extensions install --force dist/*.zip

Then log out and back in, and turn it on in the Extensions app.

GNOME doesn't come with a fullscreen shortcut, so pick one in the extension's settings. I'd go with
<kbd>Super</kbd>+<kbd>F</kbd>.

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

Click maximize and the window slides off into its own space. Leave fullscreen, minimize it or close it and you're back on the
desktop you came from.

![Clicking maximize, then going back and forth with Super+F](media/fullscreen.gif)

### Swiping

It follows your fingers and keeps going at the same speed when you let go. You don't have to wait for it to stop either, just
swipe again.

![Swiping through three spaces and flicking back](media/swipe.gif)

### The top bar

Push the pointer against the top of the screen and the bar comes down. The window moves down with it, so it doesn't cover your
tabs. There's a button to leave fullscreen and one to close the window.

![The top bar coming down over a fullscreen window](media/topbar.gif)

### Split View

In the overview, drag a window on to the left or right half of a fullscreen one and they'll share the space. You can drag the
divider to resize them, or double-click it to make them equal again. To swap them round, just drag one over to the other side by
its title bar.

![Dragging a window on to a fullscreen one and moving the divider](media/split.gif)

### All your spaces

All your desktops and fullscreen windows are in the bar at the top of the overview. Click one to go to it, drag them around to
reorder them, or hit **+** for another desktop. Desktops stick around until you remove them, even after logging out.

![Adding, moving and removing a desktop in the overview](media/overview.gif)

## Settings

- **Fullscreen Shortcut** - it's the same one as in GNOME's keyboard settings, so change it in either place
- **Keep Desktops** - on by default, turn it off if you'd rather have GNOME add and remove desktops for you
- **New Windows Go Fullscreen** - if an app is fullscreen, its new windows get their own space too. Turn it off and they'll open on
  the desktop

## Good to know

- Can't see a maximize button? Some systems only show the close button, but you can turn the others on in Tweaks, under Windows
- Chrome keeps its tabs and address bar in fullscreen, and so do Chromium, Brave, Edge and Vivaldi. Press <kbd>F11</kbd> if you
  want them gone
- It only does your main monitor, unless you've set workspaces to span all displays. GNOME has one row of workspaces for all of
  your monitors, so I can't really give each one its own
- Logging out closes your fullscreen spaces, but locking the screen doesn't
- If you're on Ubuntu and want the Dock to come out over fullscreen windows, run this:

      gsettings set org.gnome.shell.extensions.dash-to-dock autohide-in-fullscreen true

If you want to change something, or you're just wondering how it works, it's all in [HOW-IT-WORKS.md](HOW-IT-WORKS.md).

## Licence

GPL-2.0-or-later, same as GNOME Shell. Not affiliated with GNOME or Apple.
