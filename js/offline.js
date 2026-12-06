// Areas saved for use with no signal: the map tiles of a web chart or of the satellite map,
// fetched once at a gentle pace and kept in the app's database.

import * as db from './db.js';
import { tilesIn, countTiles, tileWithin } from './tiles.js';

/** The most tiles one saved area may hold. */
export const MAX_TILES = 15000;
/** A polite pace for other people's map servers. */
const PER_SECOND = 20;
const AT_ONCE = 6;
const BATCH = 24;
/** Slow-downs (429, 503) or refusals (401, 403) in a row before a save stops. */
const GIVE_UP_AFTER = 3;
/** Tiles in a row that failed every try (no signal, server down) before a save stops. */
const FAILS_IN_A_ROW = 20;
const MIN_PAUSE_MS = 5000;
const MAX_PAUSE_MS = 120000;

/** Why a save stopped part-way: the server stopped serving, or the signal went. */
const STOPS = {
  busy: "The map's server asked SeaBathy to slow down, so the save stopped.",
  refused: "The map's server refused the save, so it stopped.",
  lost: 'The connection was lost, so the save stopped.'
};

const packs = [];
const saved = new Set();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const list = () => packs;
/** True when [source] has at least one saved area, so its tiles are worth looking up. */
export const hasSaved = (source) => saved.has(source);
export const count = countTiles;

function refresh() {
  saved.clear();
  for (const pack of packs) saved.add(pack.source);
}

export async function start() {
  packs.push(...(await db.all('packs')).sort((a, b) => a.created - b.created));
  refresh();
}

/** The usual size of one tile, from a few fetched across the area: for the size shown before saving. */
export async function sampleSize(fetchTile, bounds, minZoom, maxZoom, signal) {
  const sizes = [];
  const midLng = (bounds[0] + bounds[2]) / 2;
  const midLat = (bounds[1] + bounds[3]) / 2;
  const point = [midLng, midLat, midLng, midLat];
  for (let z = maxZoom; z >= minZoom && sizes.length < 4; z--) {
    const [tile] = [...tilesIn(point, z, z)];
    if (!tile) continue;
    try {
      const data = await fetchTile(tile[0], tile[1], tile[2], signal);
      if (data?.byteLength) sizes.push(data.byteLength);
    } catch { /* this one is left out of the average */ }
  }
  return sizes.length ? sizes.reduce((a, b) => a + b, 0) / sizes.length : null;
}

/**
 * Saves every tile of [bounds] between the zooms. [fetchTile](z, x, y, signal) answers with the
 * tile's bytes or null, or throws (with the HTTP status as error.status, and error.retryAfter in
 * seconds when the server gave one). Tiles an earlier save of the same map already holds are not
 * fetched again. [perSecond] and [atOnce] set the pace, [maxTiles] the most this save may hold.
 *
 * Resolves with the saved area's record, with how many tiles failed. When the server keeps
 * asking to slow down or refuses, or the connection is lost, the save stops and what it got is
 * kept: the record then has [stopped], the reason to show. Cancelled or out of space, what this
 * save wrote is taken out again and it rejects.
 */
export async function download({ source, label, bounds, minZoom, maxZoom, fetchTile, onProgress, signal, perSecond = PER_SECOND, atOnce = AT_ONCE, maxTiles = MAX_TILES }) {
  const total = countTiles(bounds, minZoom, maxZoom);
  if (total > maxTiles) throw new Error(`That is ${total.toLocaleString()} tiles: save a smaller area or less detail (the most for this map is ${maxTiles.toLocaleString()}).`);
  const tiles = tilesIn(bounds, minZoom, maxZoom);
  const check = saved.has(source);
  const written = [];
  let batch = [];
  let done = 0;
  let stored = 0;
  let bytes = 0;
  let failed = 0;
  let gap = 1000 / perSecond;
  let nextAt = performance.now();
  let pausedUntil = 0;
  let throttles = 0;
  let refusals = 0;
  let failsInARow = 0;
  let stop = null;
  let stopped = null;

  const flush = async () => {
    if (!batch.length) return;
    const out = batch;
    batch = [];
    await db.putTiles(out);
    for (const [key] of out) written.push(key);
  };

  /** Waits for this request's turn: the pace, and any pause the server asked for. */
  const turn = async () => {
    const now = performance.now();
    const start = Math.max(now, nextAt, pausedUntil);
    nextAt = start + gap;
    if (start > now) await sleep(start - now);
  };

  /** 429 or 503: everyone pauses as long as asked (or 5, 10, 20 … s) and the pace halves. */
  const slowDown = (retryAfter) => {
    // Answers to requests sent before an earlier pause began don't count again.
    if (performance.now() < pausedUntil) return;
    throttles++;
    const pause = Math.min(MAX_PAUSE_MS, Math.max(MIN_PAUSE_MS, retryAfter > 0 ? retryAfter * 1000 : MIN_PAUSE_MS * 2 ** (throttles - 1)));
    pausedUntil = Math.max(pausedUntil, performance.now() + pause);
    gap = Math.min(1000, gap * 2);
    if (throttles >= GIVE_UP_AFTER) stopped = stopped || 'busy';
  };

  const worker = async () => {
    while (!signal?.aborted && !stop && !stopped) {
      const next = tiles.next();
      if (next.done) return;
      const [z, x, y] = next.value;
      if (check && (await db.hasTile(source, z, x, y))) {
        // Already saved by an earlier save of this map: only the gaps are fetched.
        stored++;
        done++;
        onProgress?.(done, total, bytes);
        continue;
      }
      let data = null;
      let got = false;
      for (let attempt = 0; attempt < 3 && !signal?.aborted && !stopped; attempt++) {
        await turn();
        if (signal?.aborted || stopped) break;
        try {
          data = await fetchTile(z, x, y, signal);
          got = true;
          throttles = 0;
          refusals = 0;
          failsInARow = 0;
          break;
        } catch (error) {
          if (signal?.aborted) break;
          const status = error?.status;
          if (status === 429 || status === 503) {
            slowDown(error.retryAfter);
          } else if (status === 401 || status === 403) {
            if (++refusals >= GIVE_UP_AFTER) stopped = stopped || 'refused';
            break;
          } else if (attempt < 2) {
            await sleep(600 * (attempt + 1));
          }
        }
      }
      if (!got && !signal?.aborted) {
        failed++;
        if (!stopped && (++failsInARow >= FAILS_IN_A_ROW || !navigator.onLine)) stopped = 'lost';
      }
      if (data?.byteLength) {
        const buffer = data instanceof ArrayBuffer ? data : data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
        batch.push([db.tileKey(source, z, x, y), buffer]);
        bytes += buffer.byteLength;
        stored++;
      }
      done++;
      try {
        if (batch.length >= BATCH) await flush();
      } catch (error) {
        stop = error || new Error('The save failed');
        return;
      }
      onProgress?.(done, total, bytes);
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, atOnce) }, worker));
  if (!stop && !signal?.aborted) {
    try {
      await flush();
    } catch (error) {
      stop = error || new Error('The save failed');
    }
  }
  if (stop || signal?.aborted) {
    // Stopped or out of space: what this save wrote is taken out again, unless another saved area covers it.
    const others = packs.filter((p) => p.source === source);
    const prefix = `${source}/`;
    const drop = written.filter((key) => {
      const [z, x, y] = key.slice(prefix.length).split('/').map(Number);
      return !others.some((o) => tileWithin(o.bounds, o.minZoom, o.maxZoom, z, x, y));
    });
    for (let i = 0; i < drop.length; i += 500) await db.deleteTiles(drop.slice(i, i + 500));
    if (stop) throw stop;
    throw new Error('Cancelled');
  }
  // A save the server or the connection stopped keeps what it got; the tiles never asked for count as failed.
  if (stopped) failed += total - done;
  if (stopped && !stored) {
    const error = new Error(`${STOPS[stopped]} Nothing was saved. Try again later.`);
    error.stopped = true;
    throw error;
  }
  // Saving the same area again fills in its gaps: the new record takes the old one's place.
  const same = packs.filter((p) => p.source === source && p.minZoom === minZoom && p.maxZoom === maxZoom &&
    p.bounds.every((v, i) => Math.abs(v - bounds[i]) < 1e-9));
  for (const old of same) bytes += old.bytes || 0;
  const pack = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    source, label, bounds, minZoom, maxZoom, tiles: stored, bytes, failed, created: Date.now()
  };
  await db.put('packs', pack);
  for (const old of same) {
    await db.remove('packs', old.id);
    packs.splice(packs.indexOf(old), 1);
  }
  packs.push(pack);
  refresh();
  return stopped ? { ...pack, stopped: `${STOPS[stopped]} Save the area again later to fill in the rest.` } : pack;
}

/** Deletes a saved area. Tiles another saved area of the same map also covers are kept. */
export async function removePack(pack) {
  const others = packs.filter((p) => p !== pack && p.source === pack.source);
  let keys = [];
  for (const [z, x, y] of tilesIn(pack.bounds, pack.minZoom, pack.maxZoom)) {
    if (others.some((o) => tileWithin(o.bounds, o.minZoom, o.maxZoom, z, x, y))) continue;
    keys.push(db.tileKey(pack.source, z, x, y));
    if (keys.length >= 500) {
      await db.deleteTiles(keys);
      keys = [];
    }
  }
  if (keys.length) await db.deleteTiles(keys);
  await db.remove('packs', pack.id);
  packs.splice(packs.indexOf(pack), 1);
  refresh();
}

/** Deletes every saved area of one map (its chart was removed). */
export async function removeSource(source) {
  const mine = packs.filter((p) => p.source === source);
  if (!mine.length) return;
  await db.deleteTilesOf(source);
  for (const pack of mine) {
    await db.remove('packs', pack.id);
    packs.splice(packs.indexOf(pack), 1);
  }
  refresh();
}
