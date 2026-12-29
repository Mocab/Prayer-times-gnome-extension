import { gettext as _, ngettext } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";

export class NotificationManager {
    #settings;
    #extensionName;
    #notificationSource;

    constructor(extensionName, settings) {
        this.#settings = settings;
        this.#extensionName = extensionName;
    }

    notifyArrival(prayer) {
        if (!this.#settings.isNotify) return;
        this.#triggerNotification(_("Time for %s").format(prayer.name), _("It is time to pray."), prayer.icon);
    }
    notifyReminder(prayer, reminderMins) {
        if (!this.#settings.isNotify) return;
        this.#triggerNotification(_("%s Reminder").format(prayer.name), ngettext("Begins in %d minute.", "Begins in %d minutes.", reminderMins).format(reminderMins), prayer.icon);
    }

    notifyError(title, body) {
        this.#triggerNotification(title, body, null, MessageTray.Urgency.HIGH);
    }
    notifyAlert(title, body, actions = []) {
        const notification = this.#triggerNotification(title, body, null, MessageTray.Urgency.HIGH, false);
        for (const action of actions) notification.addAction(action.title, action.callback);
    }

    #triggerNotification(title, body, gicon = null, urgency = MessageTray.Urgency.NORMAL, isTransient = true) {
        if (!this.#notificationSource) {
            this.#notificationSource = new MessageTray.Source({
                title: this.#extensionName,
                iconName: "preferences-system-time-symbolic",
            });
            this.#notificationSource.connect("destroy", () => (this.#notificationSource = null));
            Main.messageTray.add(this.#notificationSource);
        }
        const notification = new MessageTray.Notification({
            source: this.#notificationSource,
            title,
            body,
            gicon,
            urgency,
            isTransient,
        });
        this.#notificationSource.addNotification(notification);
        return notification;
    }

    destroy() {
        this.#notificationSource?.destroy();
        this.#notificationSource = null;
    }
}
