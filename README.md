<p align="center">بِسْمِ ٱللهِ ٱلرَّحْمَٰنِ ٱلرَّحِيْمِ</p>

# Prayer Time Gnome Extension

Highly customizable and efficient prayer time and athan reminder extension for Gnome.

![Image of the prayer panel](./.github/panel.png)

> [!IMPORTANT]  
> The displayed prayer times are approximate and not accurate down to the second in favour of performance, please allow for a small margin of error.

## :sparkles: Features:

- Sources:
    - Manual location (latitude and longitude)
    - Automatic location (with fallback to manual location)
    - Mawaqit to display local mosque times (with a toggle for fallback to auto or otherwise manual location)
- Location Calculations:
    - Preset and custom Fajr & Isha angles
    - Asr shadow lengths
    - High latitude Fajr and Isha correction (1/2 of night, 1/7th of night, and angle based)
    - Optionally include sunnah prayers (Duha)
- Notifications:
    - Send notifications for prayers
    - Play a shorter version of an athan for prayers
    - Reminders before prayer time
- Indicator types:
    - Countdown to next prayer
    - Time of the next prayer
- Translations: Arabic

### :hammer: TODO:

- Add icons to notifications
- Add support for custom times (jamaaha) (manual preset and potentially json)
- Add current hijri date
- Add option to force language to Arabic
- Add dialog as a notification option
- Move to TypeScript
- Enforce Eslint
- Add the current source in menu with mosque icon (if using mawaqit)
- Add option to use iqamah for mawaqit
- Add a time period option to display "time for x prayer"

## :handshake: Contribution:

As always any contributions are very welcome, this project is liLah and will in sha Allah be counted as a charity. Before making any major changes or adding big features please create a pull request detailing everything. Furthermore, any major use of AI must be declared and the code from this repo must not be used for training.

### :hammer: Building:

| Command        | Description                                                  |
| :------------- | :----------------------------------------------------------- |
| `make pack`    | Packages the extension into a `.zip` archive.                |
| `make install` | Builds the archive and installs it locally.                  |
| `make nested`  | Starts a nested GNOME Shell instance for testing.            |
| `make dev`     | Builds, installs, and launches a nested session in one step. |
| `make clean`   | Removes the generated `.zip` archive.                        |

### :package: Older GNOME versions (Ubuntu 22.04 / GNOME 42):

GNOME 45 changed how extensions load code (ES modules), so `src/` cannot run on GNOME 42. A port for GNOME 42 lives in `src-gnome42/` and is built from the same makefile:

```sh
make install SRC=src-gnome42
```

It keeps the same features and settings, with these differences:

- Web requests (Mawaqit) go through `curl`, since the shell and the preferences app load different libsoup versions on GNOME 42.
- The preferences window uses plain GTK rows where libadwaita 1.1 has no switch, spin or entry rows.
- Automatic location uses GeoClue 2.5, which has no accuracy thresholds.

### :trophy: Credits:

A special thanks to:

- [praytimes.org](https://praytimes.org/) for documenting and providing the core time calculations.
- [Mawaqit](https://mawaqit.net/) for the mosque search API and online prayer times.
- All contributors who added to this project.

May God reward you all greatly for it.
