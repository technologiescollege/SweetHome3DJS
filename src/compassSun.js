/*
 * compassSun.js
 *
 * Copyright 2026 ASTUCE (Sébastien Canet) / SweetHome3DJS
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

const TIME_ZONE_SYNONYMS = new Set(["GMT", "GMT0", "Etc/GMT0", "Etc/GMT-0", "Etc/GMT+0"]);
const FORMATTERS = new Map();

/**
 * Returns the browser time zone, matching the JVM default used by Sweet Home 3D.
 * @returns {string}
 */
export function defaultTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch (ex) {
    return "UTC";
  }
}

/**
 * Returns midday today as milliseconds since the Epoch, with the clock stored in UTC.
 * Sweet Home 3D keeps the photo clock in the UTC fields of this instant.
 * @returns {number}
 */
export function utcMidday() {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12, 0, 0, 0);
}

/**
 * Reinterprets the UTC clock fields of <code>utcTime</code> as a clock in <code>timeZone</code>.
 * Same contract as <code>Camera.convertTimeToTimeZone</code>.
 * @param {number} utcTime
 * @param {string} timeZone
 * @returns {number}
 */
export function convertTimeToTimeZone(utcTime, timeZone) {
  const source = new Date(utcTime);
  return wallTimeToUtc(
    source.getUTCFullYear(),
    source.getUTCMonth() + 1,
    source.getUTCDate(),
    source.getUTCHours(),
    source.getUTCMinutes(),
    source.getUTCSeconds(),
    source.getUTCMilliseconds(),
    safeTimeZone(timeZone),
  );
}

/**
 * Returns the photo clock shown for a stored camera time, in the browser time zone.
 * @param {number} storedTime
 * @returns {Date}
 */
export function photoClockDate(storedTime) {
  return new Date(convertTimeToTimeZone(storedTime, defaultTimeZone()));
}

/**
 * Stores a photo clock the way Sweet Home 3D does: the chosen fields become UTC fields.
 * @param {number} year
 * @param {number} month 1-based month
 * @param {number} day
 * @param {number} hour
 * @param {number} minute
 * @param {number} second
 * @returns {number}
 */
export function photoClockToStoredTime(year, month, day, hour, minute, second) {
  return Date.UTC(year, month - 1, day, hour, minute, second || 0, 0);
}

/**
 * Returns sorted time zone identifiers for the compass city list.
 * @param {string} currentTimeZone
 * @returns {string[]}
 */
export function listTimeZoneIds(currentTimeZone) {
  let ids = [];
  if (typeof Intl.supportedValuesOf === "function") {
    ids = Intl.supportedValuesOf("timeZone");
  }
  const unique = new Set();
  for (let i = 0; i < ids.length; i++) {
    if (!TIME_ZONE_SYNONYMS.has(ids[i])) {
      unique.add(ids[i]);
    }
  }
  if (currentTimeZone) {
    unique.add(currentTimeZone);
  }
  if (unique.size === 0) {
    unique.add("UTC");
  }
  return Array.from(unique).sort();
}

/**
 * Computes sun elevation and azimuth with the Sweet Home 3D compass formulas.
 * <code>date</code> is already converted into the compass time zone.
 * @param {number} latitude radians
 * @param {number} longitude radians
 * @param {string} timeZone
 * @param {number} date
 * @returns {{elevation: number, azimuth: number}}
 */
export function computeSunLocation(latitude, longitude, timeZone, date) {
  const zone = safeTimeZone(timeZone);
  const clock = zonedParts(date, zone);
  const offsets = zoneOffsets(date, zone, clock.year);
  const julianDay = computeJulianDay(
    clock.year,
    clock.month,
    clock.day,
    clock.hour,
    clock.minute,
    clock.second,
    offsets.timeZoneHours,
    offsets.savingHours,
  );
  const siderealTime = toSiderealTime(julianDay);
  const angleH = 360 * siderealTime / 23.9344;
  const angleT = (clock.hour - (offsets.timeZoneHours + offsets.savingHours) - 12
    + clock.minute / 60 + clock.second / 3600) * 360 / 23.9344;
  const angle = angleH + angleT;

  const g = 357.529 + 0.98560028 * julianDay;
  const q = 280.459 + 0.98564736 * julianDay;
  const l = q + 1.915 * Math.sin(toRadians(g)) + 0.020 * Math.sin(toRadians(2 * g));
  const e = 23.439 - 0.00000036 * julianDay;
  let rightAscension = Math.atan(Math.cos(toRadians(e)) * Math.sin(toRadians(l)) / Math.cos(toRadians(l)));
  rightAscension = toDegrees(rightAscension) / 15;
  if (Math.cos(toRadians(l)) < 0) {
    rightAscension += 12;
  }
  if (Math.cos(toRadians(l)) > 0 && Math.sin(toRadians(l)) < 0) {
    rightAscension += 24;
  }
  const declination = Math.asin(Math.sin(toRadians(e)) * Math.sin(toRadians(l)));
  const hourAngle = toRadians(angle - rightAscension * 15 + toDegrees(longitude));
  const elevation = Math.asin(
    Math.sin(declination) * Math.sin(latitude)
    - Math.cos(declination) * Math.cos(latitude) * Math.cos(hourAngle),
  );
  const azimuthCos = (Math.sin(declination) - Math.sin(latitude) * Math.sin(elevation))
    / (Math.cos(latitude) * Math.cos(elevation));
  let azimuth = Math.acos(Math.max(-1, Math.min(1, azimuthCos)));
  const sinAzimuth = (Math.cos(declination) * Math.sin(hourAngle)) / Math.cos(elevation);
  if (sinAzimuth < 0) {
    azimuth = Math.PI * 2 - azimuth;
  }
  return { elevation, azimuth };
}

function safeTimeZone(timeZone) {
  if (!timeZone) {
    return "UTC";
  }
  try {
    formatterFor(timeZone);
    return timeZone;
  } catch (ex) {
    return "UTC";
  }
}

function formatterFor(timeZone) {
  let formatter = FORMATTERS.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    FORMATTERS.set(timeZone, formatter);
  }
  return formatter;
}

function zonedParts(utcMs, timeZone) {
  const parts = formatterFor(timeZone).formatToParts(new Date(utcMs));
  const values = {};
  for (let i = 0; i < parts.length; i++) {
    values[parts[i].type] = parts[i].value;
  }
  let hour = Number(values.hour);
  if (hour === 24) {
    hour = 0;
  }
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour,
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function offsetMinutes(utcMs, timeZone) {
  const parts = zonedParts(utcMs, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return Math.round((asUtc - utcMs) / 60000);
}

function zoneOffsets(utcMs, timeZone, year) {
  let standard = Infinity;
  for (let month = 0; month < 12; month++) {
    standard = Math.min(standard, offsetMinutes(Date.UTC(year, month, 1, 12), timeZone));
  }
  const current = offsetMinutes(utcMs, timeZone);
  return {
    // Java divides the millisecond offset by 3 600 000, so half-hour zones lose the fraction.
    timeZoneHours: Math.trunc(standard / 60),
    savingHours: Math.trunc((current - standard) / 60),
  };
}

function wallTimeToUtc(year, month, day, hour, minute, second, millisecond, timeZone) {
  const guess = Date.UTC(year, month - 1, day, hour, minute, second, millisecond);
  let utc = guess - offsetMinutes(guess, timeZone) * 60000;
  const corrected = guess - offsetMinutes(utc, timeZone) * 60000;
  return corrected;
}

function computeJulianDay(year, month, day, hour, minute, second, timeZone, savingTime) {
  const dayPart = day + hour / 24 + minute / 1440 + second / 86400;
  if (month === 1 || month === 2) {
    year -= 1;
    month += 12;
  }
  const a = Math.trunc(year / 100);
  const b = 2 - a + Math.trunc(a / 4);
  let julianDay = Math.trunc(365.25 * (year + 4716)) + Math.trunc(30.6001 * (month + 1)) + dayPart + b - 1524.5;
  julianDay -= (timeZone + savingTime) / 24;
  julianDay -= 2451545;
  return julianDay;
}

function toSiderealTime(julianDay) {
  const centuries = julianDay / 36525;
  const siderealTime = (24110.54841 + (8640184.812866 * centuries)
    + (0.093104 * Math.pow(centuries, 2)) - (0.0000062 * Math.pow(centuries, 3))) / 3600;
  return ((siderealTime / 24) - Math.trunc(siderealTime / 24)) * 24;
}

function toRadians(degrees) {
  return degrees * Math.PI / 180;
}

function toDegrees(radians) {
  return radians * 180 / Math.PI;
}
