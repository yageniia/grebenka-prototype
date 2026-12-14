// Illustrative Moscow starting prices. All surfaces use the same local quotes.
function surgeMinimumFare(tenths) {
  const fares = [189, 209, 249, 309, 349, 389, 429, 469, 529, 589, 659, 709];
  return fares[Math.max(0, Math.min(fares.length - 1, tenths - 10))];
}

function fareTariffNames() { return ['Эконом', 'Комфорт', 'Комфорт+']; }

const rubles = new Intl.NumberFormat('ru-RU');
// Premiums over the preceding class, in successive 50-ruble Economy price bands.
const tierPremiums = [[190, 210], [200, 195], [215, 185], [205, 200], [195, 215], [185, 205]];
function tariffFareLabel(economy, tier) {
  const [comfort, comfortPlus] = tierPremiums[Math.floor(economy / 50) % tierPremiums.length];
  const price = economy + (tier >= 1 ? comfort : 0) + (tier === 2 ? comfortPlus : 0);
  return 'от ' + rubles.format(price) + ' ₽';
}

const moscowSurge = (() => {
  // A fixed geographic grid keeps the same streets under the colour when panning or zooming.
  const west = 37.23, east = 37.94, north = 55.93, south = 55.55;
  const width = 512, height = 488;
  const mercatorY = lat => Math.log(Math.tan(Math.PI / 4 + lat * Math.PI / 360));
  const top = mercatorY(north), bottom = mercatorY(south);
  const xAt = lon => (lon - west) / (east - west) * width;
  const yAt = lat => (mercatorY(lat) - top) / (bottom - top) * height;
  const kmX = (east - west) * 62.6 / width, kmY = (north - south) * 111.2 / height;
  const coordinates = [[west,north],[east,north],[east,south],[west,south]];
  // Broad shoulders connect adjacent districts; a smaller local maximum sits under the pin.
  // Cache the geography separately from the half-hour's changing demand.
  const footprints = new Map();
  function footprint(name) {
    if (footprints.has(name)) return footprints.get(name);
    const [lon,lat] = forecastAreas[name].center;
    const cx = xAt(lon), cy = yAt(lat);
    const phase = lon * 83 + lat * 46;
    const angle = phase % Math.PI;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    // The low-density part of a cluster extends out towards the ring road.
    // These shoulders remain visible at overview scale without adding fare badges.
    const bearing = Math.atan2((55.752 - lat) * 111.2, (lon - 37.617) * 62.6);
    const outwardX = Math.cos(bearing), outwardY = Math.sin(bearing);
    const left = Math.max(0, Math.floor(cx - 19 / kmX)), right = Math.min(width, Math.ceil(cx + 19 / kmX));
    const first = Math.max(0, Math.floor(cy - 19 / kmY)), last = Math.min(height, Math.ceil(cy + 19 / kmY));
    const stride = right - left, mask = new Uint8Array(stride * (last - first));
    for (let y = first; y < last; y++) {
      for (let x = left; x < right; x++) {
        const dx = (x + .5 - cx) * kmX, dy = (y + .5 - cy) * kmY;
        const u = dx * cos + dy * sin;
        const v = dy * cos - dx * sin + .72 * Math.sin(u * .88) + .22 * Math.sin(u * 2.2);
        const ridge = Math.max(0, 1 - (u / 8.6) ** 2 - (v / 4.4) ** 2);
        const core = Math.exp(-((u / 2.35) ** 2 + (v / 1.8) ** 2));
        const along = dx * outwardX + dy * outwardY;
        const across = dy * outwardX - dx * outwardY + 1.5 * Math.sin(along * .57 + phase);
        const outer = Math.max(0, 1 - ((along - 6) / 12) ** 2 - (across / 6.7) ** 2);
        const shoulder = outer * (.57 + .08 * Math.cos(along * .72 + Math.sin(across)));
        const texture = .94 + .06 * Math.cos(dx * 1.5 + Math.sin(dy)) * Math.cos(dy * 1.2);
        mask[(y - first) * stride + x - left] = Math.round(255 * Math.max(.54 * ridge ** 1.3 + .46 * core, shoulder) * texture);
      }
    }
    const result = {left, first, stride, mask};
    footprints.set(name, result);
    return result;
  }

  // Blue at the edge, then periwinkle, lilac and the approved pink-violet at the peaks.
  const stops = [[0, 109,169,242,0], [20, 109,169,242,0], [42, 119,172,244,51],
    [76, 126,155,240,74], [113, 141,134,236,96], [153, 163,115,239,119],
    [200, 185,94,241,147], [255, 190,69,238,172]];
  const rgba = new Uint8ClampedArray(256 * 4);
  for (let i = 1; i < stops.length; i++) {
    const a = stops[i - 1], b = stops[i];
    for (let value = a[0]; value <= b[0]; value++) {
      const t = (value - a[0]) / (b[0] - a[0]);
      for (let channel = 0; channel < 4; channel++)
        rgba[value * 4 + channel] = a[channel + 1] + t * (b[channel + 1] - a[channel + 1]);
    }
  }

  const secondary = ['Щукино', 'Сокольники', 'Автозаводская', 'Белорусская', 'Фили', 'Марьина Роща', 'Хорошёво'];
  function period(data, origin, fadedDistrict) {
    const names = data.names ?? data.districts;
    const offers = Object.fromEntries(names.map((name, i) => [name, data.amounts?.[name] ?? data.multiplier - i]));
    // At 10:00 the driver compares three cross-town trips after the last drop-off.
    const additional = data.slot === 20 ? [] : secondary;
    for (const [i, name] of additional.entries()) {
      const point = forecastAreas[name].center;
      if (waitDistanceSq(point, origin) < 6 || names.some(n => waitDistanceSq(point, forecastAreas[n].center) < 8)) continue;
      offers[name] = Math.max(12, Math.min(16, data.multiplier - 2) - i % 3);
    }
    // The update cools only the chosen neighbourhood. Other offers keep their original quotes.
    if (fadedDistrict) {
      const target = forecastAreas[fadedDistrict].center;
      for (const name of Object.keys(offers)) {
        if (waitDistanceSq(forecastAreas[name].center, target) < 16) delete offers[name];
      }
    }
    const districts = names.filter(name => Object.hasOwn(offers, name));
    return {...data, kind: 'surge', names: districts, districts, offers, origin, fadedDistrict};
  }

  // Fade the remaining heat along the district's block outline. The bends are
  // fixed in map coordinates so the same streets stay quiet at every zoom.
  function fadeDistrict(density, name) {
    const {center, outline} = forecastAreas[name];
    const cx = xAt(center[0]), cy = yAt(center[1]);
    const corners = outline.map(([lon, lat]) => [
      (xAt(lon) - cx) * kmX * 1.7, (yAt(lat) - cy) * kmY * 1.7,
    ]);
    const edges = corners.map(([x, y], i) => {
      const [nextX, nextY] = corners[(i + 1) % corners.length];
      const dx = nextX - x, dy = nextY - y;
      const length = Math.hypot(dx, dy);
      return {x, y, nx: dy / length, ny: -dx / length};
    });
    const reach = 4.5 + Math.max(...corners.map(([x, y]) => Math.hypot(x, y)));
    const phase = center[0] * 83 + center[1] * 46;
    for (let y = Math.max(0, Math.floor(cy - reach / kmY)); y < Math.min(height, cy + reach / kmY); y++) {
      for (let x = Math.max(0, Math.floor(cx - reach / kmX)); x < Math.min(width, cx + reach / kmX); x++) {
        const i = y * width + x;
        if (!density[i]) continue;
        const dx = (x + .5 - cx) * kmX, dy = (y + .5 - cy) * kmY;
        const u = dx + .52 * Math.sin(dy * 1.65 + phase) + .18 * Math.sin(dx * 2.4 + dy);
        const v = dy + .43 * Math.sin(dx * 1.3 - phase) + .21 * Math.sin(dy * 2.7 + dx);
        let outside = -Infinity;
        for (const edge of edges) {
          outside = Math.max(outside, (u - edge.x) * edge.nx + (v - edge.y) * edge.ny);
        }
        const t = Math.max(0, Math.min(1, outside / 2.1));
        density[i] = Math.round(density[i] * t * t * (3 - 2 * t));
      }
    }
  }

  function field(period) {
    if (period.field) return period.field;
    const density = new Uint8Array(width * height), owner = new Uint8Array(width * height);
    // At bonus times the heat is only a backdrop. Keep offers and taps on the blue zones.
    const backdrop = period.kind === 'bonus';
    const names = backdrop ? period.names : Object.keys(period.offers);
    for (const [index, name] of names.entries()) {
      const strength = backdrop
        ? .76 + .16 * period.strength - .03 * index
        : Math.min(1, .075 + (period.offers[name] - 10) / 11);
      const {mask, left, first, stride} = footprint(name);
      for (let row = 0; row * stride < mask.length; row++) {
        let p = (first + row) * width + left;
        for (let k = row * stride, end = k + stride; k < end; k++, p++) {
          const value = Math.round(mask[k] * strength);
          if (value > density[p]) { density[p] = value; owner[p] = index + 1; }
        }
      }
    }
    // Leave the starting street quiet.
    function clearAround(point, inner, outer) {
      const cx = xAt(point[0]), cy = yAt(point[1]);
      for (let y = Math.max(0, Math.floor(cy - outer / kmY)); y < Math.min(height, cy + outer / kmY); y++) {
        for (let x = Math.max(0, Math.floor(cx - outer / kmX)); x < Math.min(width, cx + outer / kmX); x++) {
          const d = Math.hypot((x + .5 - cx) * kmX, (y + .5 - cy) * kmY);
          if (d >= outer) continue;
          const i = y * width + x;
          const t = Math.max(0, (d - inner) / (outer - inner));
          density[i] = Math.min(density[i], 255 * t * t * (3 - 2 * t));
        }
      }
    }
    if (period.origin) {
      const nearest = Math.sqrt(Math.min(...names.map(n => waitDistanceSq(period.origin, forecastAreas[n].center))));
      const radius = Math.min(2.4, nearest * .8);
      if (radius > 0) clearAround(period.origin, radius * .4, radius);
    }
    if (period.fadedDistrict) fadeDistrict(density, period.fadedDistrict);
    period.field = {density, pick(point) {
      if (backdrop) return null;
      const x = Math.floor(xAt(point[0])), y = Math.floor(yAt(point[1]));
      if (x < 0 || y < 0 || x >= width || y >= height) return null;
      const i = y * width + x;
      return density[i] >= 34 ? names[owner[i] - 1] : null;
    }};
    return period.field;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  const pixels = ctx.createImageData(width, height);
  const palette = new Uint32Array(rgba.buffer), raster = new Uint32Array(pixels.data.buffer);
  const bonusRgba = rgba.slice();
  for (let i = 3; i < bonusRgba.length; i += 4) bonusRgba[i] *= .43;
  const bonusPalette = new Uint32Array(bonusRgba.buffer);
  let displayed;
  function show(map, demand) {
    const period = demand?.kind === 'bonus' || demand?.offers ? demand : null;
    if (!map.getSource('moscow-demand') || displayed === period) return;
    displayed = period;
    map.setLayoutProperty('city-surge', 'visibility', period ? 'visible' : 'none');
    if (!period) return;
    const {density} = field(period);
    const colors = period.kind === 'bonus' ? bonusPalette : palette;
    for (let i = 0; i < density.length; i++) raster[i] = colors[density[i]];
    ctx.putImageData(pixels, 0, 0);
    const source = map.getSource('moscow-demand');
    source.play();
    source.pause();
  }
  function install(map, before) {
    map.addSource('moscow-demand', {type: 'canvas', canvas, coordinates, animate: false});
    map.addLayer({id: 'city-surge', type: 'raster', source: 'moscow-demand',
      layout: {visibility: 'none'}, paint: {'raster-fade-duration': 0}}, before);
    displayed = undefined;
  }
  return {period, field, show, install};
})();
