// A backup in one file: the waypoints with their photos, the saved routes and the settings. Depth layers and saved
// map areas are left out: they are big and can be downloaded again. The file is made and read
// here on the device and goes nowhere by itself: the person saves it or shares it.
//
// This is the web app's own file. Waypoints and routes move to and from the Android and Windows
// apps as GPX.

import * as db from './db.js';
import * as waypoints from './waypoints.js';
import * as routes from './routes.js';
import * as photos from './photos.js';
import { DEPTHS, SPEEDS, POSITIONS } from './units.js';
import { saveFile } from './ui.js';

export const FORMAT = 1;
const APP = 'SeaBathy web app';
/** The settings worth carrying to another device: choices, not this device's own state. */
const SETTINGS = ['units', 'places', 'basemap', 'customUrl', 'customCredit', 'savedMaps', 'satellite', 'waypointNames', 'updates', 'cruiseKnots', 'night', 'crosshairDepth', 'shallowMetres'];

export async function build(version) {
  const settings = {};
  for (const name of SETTINGS) {
    const value = await db.setting.get(name, undefined);
    if (value !== undefined && value !== null) settings[name] = value;
  }
  // The photos themselves, as text, by the id each waypoint lists them under.
  const kept = {};
  for (const waypoint of waypoints.list()) {
    for (const photo of waypoint.photos || []) {
      const text = await photos.toText(photo.id).catch(() => null);
      if (text) kept[photo.id] = text;
    }
  }
  return {
    app: APP, format: FORMAT, version, created: new Date().toISOString(),
    waypoints: waypoints.list().map(({ id, name, lat, lng, color, desc, icon, created, photos: taken }) => ({
      id, name, lat, lng, color, desc, icon, created,
      ...(taken?.length ? { photos: taken.filter((p) => kept[p.id]).map((p) => ({ id: p.id, taken: p.taken })) } : {})
    })),
    routes: routes.list().map(({ id, name, points, created }) => ({ id, name, points, created })),
    settings,
    photos: kept
  };
}

/** Makes the backup and hands it to the share sheet, or saves it as a download. */
export async function save(version) {
  const backup = await build(version);
  const stamp = backup.created.slice(0, 10);
  const file = new File([JSON.stringify(backup, null, 1)], `seabathy-backup-${stamp}.json`, { type: 'application/json' });
  await saveFile(file, {
    title: 'SeaBathy backup',
    done: `Saved ${backup.waypoints.length} waypoint${backup.waypoints.length === 1 ? '' : 's'} and ${backup.routes.length} route${backup.routes.length === 1 ? '' : 's'} as ${file.name}`
  });
  return backup;
}

/** What a backup file holds, or a thrown error with a plain message when it isn't one. */
export function read(text) {
  let backup;
  try {
    backup = JSON.parse(text);
  } catch {
    throw new Error("This file isn't a SeaBathy backup");
  }
  if (!backup || backup.app !== APP || !Array.isArray(backup.waypoints)) throw new Error("This file isn't a SeaBathy web app backup");
  if (backup.format > FORMAT) throw new Error('This backup was made by a newer version of SeaBathy. Update the app, then try again.');
  return backup;
}

const own = (table, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(table, key);
const isPlace = (p) => p && typeof p === 'object' && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 90 && Math.abs(p.lng) <= 180;

/** A backup's routes with anything that isn't a route left out: a damaged or hand-edited file can hold anything. */
function cleanRoutes(list) {
  return (Array.isArray(list) ? list : []).filter((r) => r && typeof r === 'object' && Array.isArray(r.points)).map((r) => ({
    name: typeof r.name === 'string' ? r.name.trim() : '',
    points: r.points.filter(isPlace).map((p) => ({ lat: p.lat, lng: p.lng, ...(typeof p.name === 'string' && p.name ? { name: p.name.slice(0, 60) } : {}) }))
  }));
}

/** A setting from a backup as the app can use it, or undefined to leave this device's as it is. */
function cleanSetting(name, value) {
  switch (name) {
    case 'units': {
      if (!value || typeof value !== 'object') return undefined;
      const out = {};
      if (own(DEPTHS, value.depth)) out.depth = value.depth;
      if (own(SPEEDS, value.speed)) out.speed = value.speed;
      if (own(POSITIONS, value.position)) out.position = value.position;
      return Object.keys(out).length ? out : undefined;
    }
    case 'cruiseKnots': {
      const knots = Number(value);
      return knots >= 1 && knots <= 80 ? knots : undefined;
    }
    case 'shallowMetres': return Number.isFinite(value) ? value : undefined;
    case 'basemap': case 'customUrl': case 'customCredit': return typeof value === 'string' ? value.slice(0, 2000) : undefined;
    case 'waypointNames': case 'night': case 'crosshairDepth': return typeof value === 'boolean' ? value : undefined;
    default: return value;
  }
}

/**
 * Adds what a backup holds to what is here: waypoints and routes that are not already here,
 * and, when [withSettings], its settings in place of this device's. Answers what was done.
 */
export async function restore(backup, { withSettings = false } = {}) {
  const marks = await waypoints.addAll(backup.waypoints, async (photo) => {
    const text = backup.photos?.[photo?.id];
    if (typeof text !== 'string') return null;
    try {
      const made = await photos.fromText(text);
      return { id: made.id, taken: Number(photo.taken) || Date.now(), bytes: made.bytes };
    } catch {
      return null;
    }
  });
  const kept = await routes.addAll(cleanRoutes(backup.routes));
  let settings = 0;
  if (withSettings && backup.settings && typeof backup.settings === 'object') {
    for (const name of SETTINGS) {
      if (!(name in backup.settings)) continue;
      const value = cleanSetting(name, backup.settings[name]);
      if (value === undefined) continue;
      await db.setting.set(name, value);
      settings++;
    }
  }
  return { waypoints: marks.added, already: marks.skipped, routes: kept, settings };
}
