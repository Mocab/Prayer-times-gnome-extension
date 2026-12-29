import Gio from "gi://Gio";
import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import { gettext as _, ngettext } from "resource:///org/gnome/shell/extensions/extension.js";

function getTimeFormat(clockFormat) {
    return clockFormat === "12h" ? _("%-I:%M %p") : _("%R");
}

export class Menu extends PopupMenu.PopupMenu {
    #timeFormat;

    constructor(sourceActor, settings, extensionPath) {
        super(sourceActor, 0.5, St.Side.TOP);
        this._settings = settings;
        this._extensionPath = extensionPath;
        this._currentActiveIndex = null;
    }

    set clockFormat(clockFormat) {
        this.#timeFormat = getTimeFormat(clockFormat);
    }

    populate(schedule) {
        for (const prayer of schedule.prayers) {
            const menuItem = new PopupMenu.PopupBaseMenuItem({ reactive: false, activate: false, hover: false });

            menuItem.add_child(
                new St.Icon({
                    gicon: Gio.icon_new_for_string(`${this._extensionPath}/assets/icons/${prayer.id}.svg`),
                    icon_size: 20,
                }),
            );
            menuItem.add_child(
                new St.Label({
                    text: prayer.name,
                    style_class: "prayer-name",
                }),
            );
            menuItem.add_child(new St.Widget({ x_expand: true }));
            menuItem.add_child(
                new St.Label({
                    text: prayer.time.format(this.#timeFormat),
                }),
            );

            this.addMenuItem(menuItem);
        }
        this.highlightItem(schedule.nextPrayerI);
    }

    highlightItem(i) {
        const items = this._getMenuItems();
        if (!items[i]) return;

        items[this._currentActiveIndex]?.remove_style_class_name("prayer-next");

        items[i].add_style_class_name("prayer-next");
        this._currentActiveIndex = i;
    }

    update(schedule) {
        const rows = this._getMenuItems();

        for (let i = 0; i < rows.length; i++) {
            const children = rows[i].get_children();
            const prayer = schedule.prayers[i];

            const nameLabel = children[1];
            if (nameLabel.text !== prayer.name) nameLabel.set_text(prayer.name);

            const timeLabel = children[children.length - 1];
            const formattedTime = prayer.time.format(this.#timeFormat);
            if (timeLabel.text !== formattedTime) timeLabel.set_text(formattedTime);
        }

        this.highlightItem(schedule.nextPrayerI);
    }

    destroy() {
        this.removeAll();
        this._currentActiveIndex = null;
    }
}

class IndicatorClass extends PanelMenu.Button {
    _init(extensionName) {
        super._init(0.5, extensionName, true);
        this._label = new St.Label({
            text: "...",
            y_align: Clutter.ActorAlign.CENTER,
            style: "padding: 0px 12px;",
        });
        this.add_child(this._label);
    }

    set text(value) {
        if (this._label.text !== value) this._label.set_text(value);
    }

    set clockFormat(clockFormat) {
        this._timeFormat = getTimeFormat(clockFormat);
    }

    setUpcomingCountdown(prayerName, uSecLeft) {
        const totalMinutes = Math.floor(uSecLeft / 6e7);
        const minutes = totalMinutes % 60;
        this.text = _("%s %s").format(prayerName, `${Math.floor(totalMinutes / 60)}h ${minutes < 10 ? "0" + minutes : minutes}m`);
    }
    setUpcomingTime(prayer) {
        this.text = _("%s %s").format(prayer.name, prayer.time.format(this._timeFormat));
    }

    setReminder(prayerName, reminderDuration) {
        this.text = _("%s in %d minutes").format(prayerName, reminderDuration);
    }

    setArrival(prayerName) {
        this.text = _("Time for %s").format(prayerName);
    }
}
export const Indicator = GObject.registerClass(IndicatorClass);
