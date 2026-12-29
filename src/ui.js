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
    #currentActiveIndex = -1;
    #rows = [];

    constructor(sourceActor) {
        super(sourceActor, 0.5, St.Side.TOP);
    }

    set clockFormat(clockFormat) {
        this.#timeFormat = getTimeFormat(clockFormat);
    }

    populate(schedule) {
        for (const prayer of schedule.prayers) {
            const item = new PopupMenu.PopupBaseMenuItem({ reactive: false, activate: false, hover: false });
            const nameLabel = new St.Label({ text: prayer.name, style_class: "menu-prayer-name" });
            const timeLabel = new St.Label({ text: prayer.time.format(this.#timeFormat) });

            item.add_child(new St.Icon({ gicon: prayer.icon, style_class: "menu-prayer-icon" }));
            item.add_child(nameLabel);
            item.add_child(new St.Widget({ x_expand: true }));
            item.add_child(timeLabel);

            this.#rows.push({ item, nameLabel, timeLabel });
            this.addMenuItem(item);
        }
        this.setActivePrayer(schedule.nextPrayerIndex);
    }

    setActivePrayer(i) {
        if (i === this.#currentActiveIndex) return;

        this.#rows[this.#currentActiveIndex]?.item.remove_style_class_name("menu-prayer-next");

        this.#rows[i].item.add_style_class_name("menu-prayer-next");
        this.#currentActiveIndex = i;
    }

    update(schedule) {
        if (this.#rows.length !== schedule.prayers.length) {
            this.clear();
            this.populate(schedule);
            return;
        }

        for (let i = 0; i < this.#rows.length; i++) {
            const { nameLabel, timeLabel } = this.#rows[i];
            const prayer = schedule.prayers[i];

            if (nameLabel.text !== prayer.name) nameLabel.text = prayer.name;
            const formattedTime = prayer.time.format(this.#timeFormat);
            if (timeLabel.text !== formattedTime) timeLabel.text = formattedTime;
        }
        this.setActivePrayer(schedule.nextPrayerIndex);
    }

    clear() {
        this.removeAll();
        this.#rows = [];
        this.#currentActiveIndex = -1;
    }
}

class IndicatorClass extends PanelMenu.Button {
    constructor(extensionName, indicatorStyle) {
        super(0.5, extensionName, true);

        this._box = new St.BoxLayout({ style_class: "indicator-box" });

        this._icon = new St.Icon({ style_class: "indicator-icon", y_align: Clutter.ActorAlign.CENTER });
        this._box.add_child(this._icon);

        this._prayer = new St.Label({ text: "...", y_align: Clutter.ActorAlign.CENTER });
        this._box.add_child(this._prayer);

        this._detail = new St.Label({ text: "...", y_align: Clutter.ActorAlign.CENTER });
        this._box.add_child(this._detail);

        this.add_child(this._box);
        this.updateStyle(indicatorStyle);
    }

    set clockFormat(clockFormat) {
        this._timeFormat = getTimeFormat(clockFormat);
    }

    updateStyle(indicatorStyle) {
        this._icon.visible = indicatorStyle !== "name";
        this._prayer.visible = indicatorStyle !== "icon";
    }

    setPrayer(prayer) {
        this._icon.gicon = prayer.icon;
        this._prayer.text = prayer.name;
    }

    setCountdown(minsLeft) {
        this._detail.text = _("%dh %02dm").format((minsLeft / 60) | 0, minsLeft % 60);
    }
    setTime(prayerTime) {
        this._detail.text = prayerTime.format(this._timeFormat);
    }

    setReminder(reminderMins) {
        this._detail.text = ngettext("in %d minute", "in %d minutes", reminderMins).format(reminderMins);
    }
    setArrival() {
        this._detail.text = _("now");
    }
}
export const Indicator = GObject.registerClass(IndicatorClass);
