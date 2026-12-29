// Core calculations from:
//   - Prayer Times Calculator (v3.2) (MIT license) by Hamid Zarrabi-Zadeh
//   - https://praytimes.org

import GLib from "gi://GLib";

export class PrayerTimesCalculator {
    #degToRad = Math.PI / 180;
    #radToHours = 12 / Math.PI;
    #timezone = GLib.TimeZone.new_local();
    #longitudeOffsetMins;
    #julianLonOffset;
    #latRad;
    #sinLat;
    #cosLat;
    #negSinHorizon;
    #asrShadowFactor;
    #calcMethodAngles;
    #highLatFactorFor;

    constructor(location, asrMethod, presetMethod, fajrAngle, ishaAngle, highLatAdjustment) {
        this.#longitudeOffsetMins = location.longitude * 4;
        this.#julianLonOffset = 730120.5 + location.longitude / 360;
        this.#latRad = location.latitude * this.#degToRad;
        this.#sinLat = Math.sin(this.#latRad);
        this.#cosLat = Math.cos(this.#latRad);
        this.#negSinHorizon = -Math.sin(0.833 * this.#degToRad);

        this.#asrShadowFactor = asrMethod === "hanafi" ? 2 : 1;

        switch (presetMethod) {
            case "mwl":
            case "turkey":
                this.#calcMethodAngles = { fajr: 18, isha: 17 };
                break;
            case "egypt":
                this.#calcMethodAngles = { fajr: 19.5, isha: 17.5 };
                break;
            case "france":
                this.#calcMethodAngles = { fajr: 12, isha: 12 };
                break;
            case "isna":
                this.#calcMethodAngles = { fajr: 15, isha: 15 };
                break;
            case "karachi":
            case "malaysia":
                this.#calcMethodAngles = { fajr: 18, isha: 18 };
                break;
            case "makkah":
                this.#calcMethodAngles = { fajr: 18.5, isha: null }; // isha 1.5hr after maghrib
                break;
            case "russia":
                this.#calcMethodAngles = { fajr: 16, isha: 15 };
                break;
            default:
                this.#calcMethodAngles = { fajr: fajrAngle, isha: ishaAngle };
        }

        switch (highLatAdjustment) {
            case "night-middle":
                this.#highLatFactorFor = () => 0.5;
                break;
            case "night-seventh":
                this.#highLatFactorFor = () => 1 / 7;
                break;
            case "angle":
                this.#highLatFactorFor = (angleDeg) => angleDeg / 60;
                break;
            default:
                this.#highLatFactorFor = () => null;
        }
    }

    getTimes([year, month, day]) {
        // glib julian baseline (+1721425) - J2000 epoch (2451545.0) - noon offset (0.5)
        const daysSinceJ2000 = GLib.Date.new_dmy(day, month, year).get_julian() - this.#julianLonOffset;

        const noon = this.#solarPosition(daysSinceJ2000, 12);
        const context = {
            daysSinceJ2000,
            noonMidDay: noon.midDay,
            noonSinLatSinDecl: this.#sinLat * noon.sinDecl,
            noonCosLatCosDecl: this.#cosLat * noon.cosDecl,
        };

        const horizonOffset = this.#hourAngleOffset(this.#negSinHorizon, context.noonSinLatSinDecl, context.noonCosLatCosDecl);
        const sunriseHour = this.#refinedHour(daysSinceJ2000, context.noonMidDay - horizonOffset, this.#negSinHorizon, -1);
        const sunsetHour = this.#refinedHour(daysSinceJ2000, context.noonMidDay + horizonOffset, this.#negSinHorizon, 1);
        const nightDurationHours = sunriseHour + 24 - sunsetHour;

        const utcMidnight = GLib.DateTime.new_utc(year, month, day, 0, 0, 0.0);
        const toDateTime = (solarHours) => utcMidnight.add_minutes(Math.round(solarHours * 60 - this.#longitudeOffsetMins)).to_timezone(this.#timezone);

        const maghribHour = sunsetHour + 0.017; // ~1 minute after sunset
        return {
            fajr: toDateTime(this.#applyHighLatRule(this.#solveTimeForAngle(context, this.#calcMethodAngles.fajr, -1), this.#calcMethodAngles.fajr, sunriseHour, nightDurationHours, -1)),
            duha: toDateTime(sunriseHour + 0.25), // 15 minutes after sunrise
            dhuhr: toDateTime(context.noonMidDay),
            asr: toDateTime(this.#computeAsrHour(context, noon.sinDecl)),
            maghrib: toDateTime(maghribHour),
            isha: toDateTime(this.#calcMethodAngles.isha === null ? maghribHour + 1.5 : this.#applyHighLatRule(this.#solveTimeForAngle(context, this.#calcMethodAngles.isha, 1), this.#calcMethodAngles.isha, sunsetHour, nightDurationHours, 1)),
        };
    }

    #solarPosition(daysSinceJ2000, approxHour) {
        const d = daysSinceJ2000 + approxHour / 24;
        const g = (357.529 + 0.98560028 * d) * this.#degToRad;
        const q = 280.459 + 0.98564736 * d;
        const l = (q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * this.#degToRad;
        const e = (23.439 - 0.00000036 * d) * this.#degToRad;

        const sinL = Math.sin(l);
        const sinDecl = Math.sin(e) * sinL;

        return {
            sinDecl,
            cosDecl: Math.sqrt(1 - sinDecl ** 2),
            midDay: (((12 - q / 15 + Math.atan2(Math.cos(e) * sinL, Math.cos(l)) * this.#radToHours) % 24) + 24) % 24,
        };
    }

    #solveTimeForAngle(context, angleDeg, direction) {
        const negSinAngle = -Math.sin(angleDeg * this.#degToRad);
        const approxOffset = this.#hourAngleOffset(negSinAngle, context.noonSinLatSinDecl, context.noonCosLatCosDecl);
        return this.#refinedHour(context.daysSinceJ2000, context.noonMidDay + approxOffset * direction, negSinAngle, direction);
    }

    #refinedHour(daysSinceJ2000, approxHour, negSinAngle, direction) {
        const pos = this.#solarPosition(daysSinceJ2000, approxHour);
        const offset = this.#hourAngleOffset(negSinAngle, this.#sinLat * pos.sinDecl, this.#cosLat * pos.cosDecl);
        return pos.midDay + offset * direction;
    }

    #computeAsrHour(context, noonSinDecl) {
        const approxOffset = this.#hourAngleOffset(this.#sinAsrAngle(noonSinDecl), context.noonSinLatSinDecl, context.noonCosLatCosDecl);
        const refined = this.#solarPosition(context.daysSinceJ2000, context.noonMidDay + approxOffset);
        return refined.midDay + this.#hourAngleOffset(this.#sinAsrAngle(refined.sinDecl), this.#sinLat * refined.sinDecl, this.#cosLat * refined.cosDecl);
    }
    #sinAsrAngle(sinDecl) {
        return 1 / Math.sqrt(1 + (this.#asrShadowFactor + Math.tan(Math.abs(this.#latRad - Math.asin(sinDecl)))) ** 2);
    }

    #hourAngleOffset(negSinAngle, sinLatSinDecl, cosLatCosDecl) {
        return Math.acos((negSinAngle - sinLatSinDecl) / cosLatCosDecl) * this.#radToHours;
    }

    #applyHighLatRule(time, angleDeg, baseHour, nightDurationHours, direction) {
        const factor = this.#highLatFactorFor(angleDeg);
        if (factor !== null) {
            const maxOffsetHours = nightDurationHours * factor;
            if (Number.isNaN(time) || (time - baseHour) * direction > maxOffsetHours) return baseHour + maxOffsetHours * direction;
        }
        return time;
    }
}
