(() => {
  const phone = document.querySelector('.phone');
  const overview = document.getElementById('overview');
  const scenarioButtons = document.querySelectorAll('.scenario-bar [data-scenario]');
  const collection = (features = []) => ({type: 'FeatureCollection', features});
  const markers = new Map();
  const bonusOverlays = new Set();
  const detailRoutes = {time: '#planning/area', surge: '#planning/surge', bonus: '#planning/bonus'};
  // The Flutter base href points to the site root. Preserve the scenario query on hash navigation.
  const routeUrl = hash => location.pathname + location.search + hash;
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const overviewMinZoom = 10; // Existing city view, about 17 km across the phone.
  const defaultMinZoom = map.getMinZoom();
  let active = null;
  let routeListener;
  let forecast;
  let waitNames = [];
  let homeCamera;
  let cameraTimer;
  let manuallyMoved = false;
  let framedKind;
  let shapeKey;
  let selectedArea = null;
  let planningCamera;
  let tripName = null;
  const tripKeys = {1: 'grebenka-conductor-trip', 2: 'grebenka-after-orders-trip', 3: 'grebenka-changed-trip'};
  const afterOrdersClock = 10 * 60;
  const homeClockMinutes = () => scenario === '3' ? demandChange.clockMinutes ?? 612 :
    afterOrders ? afterOrdersClock : 581;

  function readTrip(stage) {
    let stored = sessionStorage.getItem(tripKeys[stage]);
    // Earlier builds shared the first two scenarios' trip key.
    if (stored === null && stage === '2') stored = sessionStorage.getItem(tripKeys[1]);
    const trip = stored === null && stage !== '3' ? history.state?.ongoingTrip : JSON.parse(stored);
    return trip && Object.hasOwn(districtTrips, trip.name) &&
      Boolean(trip.afterOrders) === (stage !== '1') ? trip : null;
  }

  function changeCityDemand(trip) {
    const route = districtNavigation.routeTo(trip.name, trip.routeStart);
    // Jump partway along the chosen road while leaving time to reconsider.
    const elapsed = Math.min(12, Math.max(1, Math.floor(route.seconds * .45 / 60)));
    const previous = Math.min(1, (trip.progress ?? 0) / route.length);
    const fraction = Math.min(1, Math.max(previous, elapsed * 60 / route.seconds));
    const secondsSkipped = Math.round((fraction - previous) * route.seconds);
    const clockMinutes = afterOrdersClock + Math.round(fraction * route.seconds / 60);
    demandChange = {district: trip.name, clockMinutes};
    saveDemandChange();
    const continued = {...trip, progress: fraction * route.length,
      endsAt: (trip.endsAt ?? Date.now() + 90 * 60000) - secondsSkipped * 1000};
    sessionStorage.setItem(tripKeys[3], JSON.stringify(continued));
    return continued;
  }

  function surgePeriod(data, faded) {
    const start = afterOrders ? lastDropOff : shiftStart;
    return moscowSurge.period(data, start.road.path[start.index], faded);
  }

  const amountAt = (period, name, index) => period.offers?.[name] ?? period.multiplier - index;
  const isDestination = () => ongoingTrip && selectedArea?.name === ongoingTrip.name &&
    selectedArea.kind === ongoingTrip.kind;

  function restoreScenario() {
    if (scenario === '3' && !Object.hasOwn(forecastAreas, demandChange.district)) {
      const chosen = readTrip('2');
      if (chosen && chosen.endsAt > Date.now()) {
        return changeCityDemand(chosen);
      } else {
        const url = new URL(location.href);
        url.searchParams.set('scenario', '2');
        url.hash = '';
        history.replaceState(null, '', url);
        scenario = '2';
      }
    }
    const trip = readTrip(scenario);
    if (scenario === '3' && trip && demandChange.clockMinutes == null &&
        demandChange.district === trip.name) return changeCityDemand(trip);
    return trip;
  }
  let ongoingTrip = restoreScenario();
  if (ongoingTrip && !ongoingTrip.endsAt) {
    const mins = ongoingTrip.slot * 30 + Math.ceil(districtNavigation.routeTo(ongoingTrip.name).seconds / 60);
    ongoingTrip = {...ongoingTrip, endsAt: Date.now() + 90 * 60000,
      arrivalTime: formatClockTime(mins)};
    sessionStorage.setItem(tripKeys[scenario], JSON.stringify(ongoingTrip));
  }
  let tripView = null;
  let detailCamera;

  const cameraPosition = () => ({center: map.getCenter(), zoom: map.getZoom(),
    bearing: map.getBearing(), pitch: map.getPitch()});

  let pointPreview = null;
  const pointPin = document.createElement('div');
  pointPin.className = 'point-price-pin';
  pointPin.append(document.createElement('span'));
  const pointMarker = new maplibregl.Marker({element: pointPin, anchor: 'bottom', offset: [0, 7]});
  // A reload starts with the normal screen. Keep a transient preview out of
  // any new pin or route history entries created after that reload.
  if (history.state?.pointPreview) {
    const {pointPreview: previousPreview, ...rest} = history.state;
    history.replaceState(rest, '');
  }

  // Use the nearest named road in the loaded map tiles. At city scale the
  // tiles can lack street names, so fall back to a district rather than inventing a house.
  function pointAddress(point) {
    let street, house, district;
    let roadDistance = .45 ** 2, houseDistance = .045 ** 2, districtDistance = 8 ** 2;
    const features = sourceLayer => map.getSource('openmaptiles')
      ? map.querySourceFeatures('openmaptiles', {sourceLayer}) : [];
    for (const feature of features('transportation_name')) {
      const name = feature.properties['name:ru'] || feature.properties.name;
      if (!name || !feature.geometry.type.endsWith('LineString')) continue;
      const paths = feature.geometry.type === 'LineString' ? [feature.geometry.coordinates] : feature.geometry.coordinates;
      for (const path of paths) {
        for (let i = 1; i < path.length; i++) {
          const a = path[i - 1], b = path[i];
          const dx = (b[0] - a[0]) * 62.6, dy = (b[1] - a[1]) * 111.2;
          const x = (point[0] - a[0]) * 62.6, y = (point[1] - a[1]) * 111.2;
          const t = Math.max(0, Math.min(1, (x * dx + y * dy) / (dx * dx + dy * dy || 1)));
          const distance = (x - dx * t) ** 2 + (y - dy * t) ** 2;
          if (distance < roadDistance) { street = name; roadDistance = distance; }
        }
      }
    }
    if (street) {
      if (roadDistance < .075 ** 2 && map.getZoom() >= 14) {
        for (const feature of features('housenumber')) {
          if (feature.geometry.type !== 'Point' || !feature.properties.housenumber) continue;
          const distance = waitDistanceSq(point, feature.geometry.coordinates);
          if (distance < houseDistance) { house = feature.properties.housenumber; houseDistance = distance; }
        }
      }
      return street + (house ? ', ' + house : '') + ' · Москва';
    }
    for (const [name, center] of Object.entries(waitCenters)) {
      const distance = waitDistanceSq(point, center);
      if (distance < districtDistance) { district = name; districtDistance = distance; }
    }
    return district ? district + ' · Москва' : point.slice().reverse().map(v => v.toFixed(5)).join(', ');
  }

  function positionPointPrice() {
    const pin = map.project(pointPreview.point);
    const driver = map.project(driverMarker.getLngLat());
    const below = Math.abs(driver.x - pin.x) < 70 && driver.y >= pin.y - 85 && driver.y <= pin.y + 8;
    pointPin.classList.toggle('below-driver', below);
    if (markedDistrict) {
      const end = map.project(tripMarker.getLngLat());
      const priceY = pin.y + (below ? 39 : -39);
      tripPoint.classList.toggle('near-price', Math.abs(pin.x - end.x) < 70 &&
        (Math.abs(priceY - (end.y - 40)) < 48 || Math.abs(pin.y - (end.y - 40)) < 34));
    }
    return below;
  }

  function framePoint() {
    const labelBelow = positionPointPrice();
    const canvas = map.getContainer().getBoundingClientRect();
    const top = phone.getBoundingClientRect().top - canvas.top;
    const bottom = document.getElementById('point-sheet').getBoundingClientRect().top - canvas.top;
    const points = [pointPreview.point, driverMarker.getLngLat()];
    const above = Math.min(111, (bottom - top) * .46);
    const below = Math.min(labelBelow ? 113 : 70, (bottom - top) * .39);
    if (points.every(point => {
      const {x, y} = map.project(point);
      return x >= 54 && x <= canvas.width - 54 && y >= top + above && y <= bottom - below;
    })) return;
    const bounds = new maplibregl.LngLatBounds().extend(points[0]).extend(points[1]);
    const next = map.cameraForBounds(bounds, {bearing: map.getBearing(), maxZoom: map.getZoom(),
      padding: {left: 54, right: 54, top: top + above, bottom: canvas.height - bottom + below}});
    if (next) map.easeTo({...next, duration: reducedMotion.matches ? 0 : 280});
  }

  function showPoint(place) {
    clearTimeout(cameraTimer);
    map.stop();
    if (!pointPreview) {
      pointPreview = {point: place.point, camera: cameraPosition(), moved: manuallyMoved, minZoom: map.getMinZoom()};
      map.setMinZoom(defaultMinZoom);
      pointMarker.setLngLat(place.point).addTo(map);
    } else {
      pointPreview.point = place.point;
      pointMarker.setLngLat(place.point);
    }
    pointPin.firstElementChild.textContent = tariffFareLabel(place.fare, 0);
    tripPoint.disabled = true;
    conductor.previewPoint(place);
    map.resize();
    framePoint();
  }

  function closePoint() {
    const previous = pointPreview;
    if (!previous) return;
    pointPreview = null;
    map.stop();
    pointMarker.remove();
    tripPoint.disabled = Boolean(selectedArea);
    tripPoint.classList.remove('near-price');
    conductor.previewPoint(null);
    manuallyMoved = previous.moved;
    map.setMinZoom(previous.minZoom);
    map.resize();
    map.jumpTo(previous.camera);
    avoidOverlaps();
    updateControls();
  }

  function inspectMapPoint(point, period) {
    const district = period.kind === 'surge' && coloredAreaAt(point, period);
    const fare = district ? surgeMinimumFare(period.offers[district])
      : period.kind === 'surge' ? surgeMinimumFare(10) : 150 + Math.round(10 * period.strength) * 10;
    const place = {point, address: pointAddress(point), fare};
    // Repeated taps move one pin and create just one step in browser history.
    const state = {...history.state, pointPreview: place};
    if (pointPreview) history.replaceState(state, '');
    else history.pushState(state, '');
    showPoint(place);
  }

  function installLayers() {
    if (map.getSource('forecast-zones')) return;
    map.addSource('forecast-zones', {type: 'geojson', data: collection()});
    const labels = map.getStyle().layers.find(layer => layer.type === 'symbol')?.id;
    moscowSurge.install(map, labels);
    map.addLayer({id: 'forecast-area', type: 'fill', source: 'forecast-zones',
      paint: {'fill-color': ['coalesce', ['get', 'fill'], '#4164ea'], 'fill-opacity': .24}}, labels);
    map.addLayer({id: 'forecast-edge', type: 'line', source: 'forecast-zones',
      layout: {'line-join': 'round'}, paint: {'line-color': ['coalesce', ['get', 'edge'], '#4060e3'], 'line-width': 1.6}}, labels);
    districtNavigation.installLayers();
    paintForecast();
  }

  function pin(key, kind, name, center, amount) {
    const timePin = kind === 'time';
    const label = timePin ? '~' + amount + ' мин' : kind === 'surge' ? tariffFareLabel(surgeMinimumFare(amount), 0) : coefficient(amount);
    let entry = markers.get(key);
    if (!entry) {
      const element = document.createElement('button');
      element.className = 'forecast-pin ' + kind;
      const value = document.createElement('span');
      element.append(value);
      const marker = new maplibregl.Marker({element}).setLngLat(center).addTo(map);
      element.type = 'button';
      element.addEventListener('click', event => {
        event.stopPropagation();
        const period = active ? forecast : cityPeriod;
        if (selectedArea || !period) return;
        openArea(name, kind, entry.amount, period);
      });
      entry = {element, value, marker, center, kind};
      markers.set(key, entry);
    }
    entry.amount = amount;
    entry.element.disabled = Boolean(selectedArea);
    entry.value.textContent = label;
    const meaning = {bonus: 'Геобонус', surge: 'Повышенный спрос', time: 'Ожидание заказа'};
    const spokenLabel = timePin ? 'примерно ' + amount + ' мин' : label;
    entry.element.setAttribute('aria-label', name + '. ' + meaning[kind] + ' ' + spokenLabel);
  }

  const coefficient = tenths => '×' + (tenths / 10).toFixed(1).replace('.', ',');
  function surgeRange(period) {
    const values = Object.values(period.offers);
    if (!values.length) return '';
    return coefficient(Math.min(...values)) + '–' + coefficient(Math.max(...values)).slice(1);
  }
  window.forecastSurgeRange = () => forecast?.offers ? surgeRange(forecast) : '';
  window.currentSurgePeak = () => Math.max(10, ...Object.values(cityPeriod.offers ?? {}));
  const isNearby = name => driverMarker.getLngLat().distanceTo(maplibregl.LngLat.convert(waitCenters[name])) <= 3000;
  function openArea(name, kind, amount, period) {
    const timePin = kind === 'time';
    const selection = {name, kind, slot: period.slot, strength: period.strength, nearby: isNearby(name),
      minutes: orderMinutes(kind, amount), multiplier: timePin ? 0 : amount};
    history.pushState({...history.state, selectedArea: selection}, '', routeUrl(detailRoutes[kind]));
    syncRoute();
  }

  function coloredAreaAt(point, period) {
    if (period.kind === 'surge') return moscowSurge.field(period).pick(point);
    let nearest, best = Infinity;
    for (const name of period.names) {
      const area = forecastAreas[name];
      const distance = waitDistanceSq(point, area.center);
      if (distance >= best) continue;
      if (period.kind === 'bonus') {
        const [nw, , se] = bonusCorners(area);
        const dx = Math.abs((point[0] - area.center[0]) / (se[0] - area.center[0]));
        const dy = Math.abs((point[1] - area.center[1]) / (nw[1] - area.center[1]));
        if (dx > 1 || dy > 1 || dx + .5 * dy > 1.22) continue;
      }
      nearest = name;
      best = distance;
    }
    return nearest;
  }

  // Only watch the map surface. Price pins keep their own zone and trip actions.
  const canvas = map.getCanvas();
  const mapPeriod = () => active && tripView !== 'route' ? forecast : cityPeriod;
  let tapTimer, press;
  function cancelPointGesture() {
    clearTimeout(tapTimer);
    press = null;
  }

  function previewPress(target) {
    cancelPointGesture();
    if (target.period === mapPeriod()) inspectMapPoint(target.point, target.period);
  }

  function movedAway(event) {
    return event.pointerId !== press.id || Math.hypot(event.clientX - press.x, event.clientY - press.y) > 7;
  }

  canvas.addEventListener('pointerdown', event => {
    cancelPointGesture();
    const period = mapPeriod();
    if (!period?.kind || !event.isPrimary || event.button !== 0) return;
    const rect = canvas.getBoundingClientRect();
    const point = map.unproject([event.clientX - rect.left, event.clientY - rect.top]).toArray();
    press = {id: event.pointerId, x: event.clientX, y: event.clientY, point, period};
    // A long press on the home map opens the same preview as a quick tap.
    if (!active) tapTimer = setTimeout(previewPress, 560, press);
  });
  canvas.addEventListener('pointermove', event => {
    if (press && movedAway(event)) cancelPointGesture();
  });
  canvas.addEventListener('pointerup', event => {
    if (!press || movedAway(event)) return cancelPointGesture();
    clearTimeout(tapTimer);
    // Keep the second tap available for map zoom. Lifting a finger can fire
    // pointerleave immediately, so the completed tap no longer tracks movement.
    tapTimer = setTimeout(previewPress, 300, press);
    press = null;
  });
  canvas.addEventListener('pointercancel', cancelPointGesture);
  canvas.addEventListener('pointerleave', () => { if (press) cancelPointGesture(); });
  canvas.addEventListener('contextmenu', event => event.preventDefault());
  map.on('dblclick', cancelPointGesture);
  map.on('movestart', event => {
    if (event.originalEvent) {
      manuallyMoved = true;
      clearTimeout(cameraTimer);
      if (!press) cancelPointGesture();
    }
  });

  window.setCityPeriod = (kind, names, strength, multiplier, wait, slot) => {
    const data = {kind, names, districts: names, strength, multiplier, wait, slot};
    cityPeriod = kind === 'surge' ? surgePeriod(data, scenario === '3' ? demandChange.district : null) : data;
    paintForecast();
    if (location.hash === detailRoutes.surge && scenario === '3' &&
        selectedArea?.name === demandChange.district && selectedArea?.slot === slot) queueMicrotask(syncRoute);
    if (!active && !ongoingTrip) frameHomeMap();
    return cityPeriod.offers ? surgeRange(cityPeriod) : '';
  };

  // Place the seven-cell zone from the design at its actual position and scale on the map.
  function bonusCorners({center: [lon, lat], outline}) {
    const dx = Math.max(...outline.map(point => Math.abs(point[0] - lon)));
    const dy = dx * Math.cos(lat * Math.PI / 180) * 354 / 326;
    return [[lon - dx, lat + dy], [lon + dx, lat + dy], [lon + dx, lat - dy], [lon - dx, lat - dy]];
  }

  function showBonusZones(names) {
    for (const name of bonusOverlays) {
      if (names.includes(name)) continue;
      const id = 'bonus-zone-' + name;
      map.removeLayer(id);
      map.removeSource(id);
      bonusOverlays.delete(name);
    }
    for (const name of names) {
      if (bonusOverlays.has(name)) continue;
      const id = 'bonus-zone-' + name;
      map.addSource(id, {type: 'image', url: 'map/bonus-zone.png', coordinates: bonusCorners(forecastAreas[name])});
      map.addLayer({id, type: 'raster', source: id, paint: {'raster-fade-duration': 0}}, 'forecast-area');
      bonusOverlays.add(name);
    }
  }

  // The navigation marker has a geographic anchor at its bottom dot, independent of forecast time.
  const tripPoint = document.createElement('button');
  tripPoint.type = 'button';
  tripPoint.className = 'reposition-pin';
  tripPoint.setAttribute('aria-current', 'location');
  const tripMarker = new maplibregl.Marker({element: tripPoint, anchor: 'bottom', offset: [0, 7]});
  let markedDistrict = null;

  function updateTripPoint() {
    const name = ongoingTrip?.name ?? null;
    if (name !== markedDistrict) {
      if (name) {
        tripMarker.setLngLat(forecastAreas[name].center).addTo(map);
        tripPoint.setAttribute('aria-label', 'Точка назначения: ' + name);
      } else {
        tripMarker.remove();
      }
      markedDistrict = name;
    }
    tripPoint.disabled = Boolean(selectedArea || pointPreview);
  }
  tripPoint.addEventListener('click', event => {
    event.stopPropagation();
    if (!ongoingTrip || selectedArea) return;
    if (!active && scenario !== '3') { openActiveTrip(); return; }
    const period = active ? forecast : cityPeriod;
    if (!period?.names) return;
    const name = ongoingTrip.name;
    const index = period.names.indexOf(name);
    if (Object.hasOwn(period.offers ?? {}, name) || (period.kind === 'bonus' && index >= 0)) {
      openArea(name, period.kind, amountAt(period, name, index), period);
    } else {
      openArea(name, 'time', waitMinutes(name, period), period);
    }
  });

  function paintForecast() {
    updateTripPoint();
    const drivingView = ongoingTrip && (!active || tripView === 'route');
    const area = drivingView ? null : selectedArea;
    const period = drivingView || !active ? cityPeriod : forecast;
    const kind = area?.kind ?? period?.kind ?? 'quiet';
    const slot = area?.slot ?? forecast?.slot;
    const demand = !active || slot === cityPeriod.slot || tripView === 'route' ? cityPeriod : forecast;
    moscowSurge.show(map, demand);
    const zones = [], wanted = new Set();
    function showPin(kind, name, amount) {
      if (name === markedDistrict) return;
      const key = kind + name;
      wanted.add(key);
      pin(key, kind, name, waitCenters[name], amount);
    }
    if (area) {
      const {name, minutes, multiplier} = area;
      if (kind === 'time') {
        const outline = waitOutline(name, waitNames);
        zones.push({type: 'Feature', properties: {fill: '#edb528', edge: '#dc9212'},
          geometry: {type: 'Polygon', coordinates: [[...outline, outline[0]]]}});
      }
      showPin(kind, name, multiplier || minutes);
    } else if (period && !drivingView) {
      const pinNames = period.offers ? Object.keys(period.offers) : period.names ?? [];
      pinNames.forEach((name, index) => {
        showPin(kind, name, amountAt(period, name, index));
      });
      if (active) {
        for (const name of waitNames) showPin('time', name, waitMinutes(name, period));
      }
    }
    for (const [key, entry] of markers) {
      if (!wanted.has(key)) { entry.marker.remove(); markers.delete(key); }
    }
    avoidOverlaps();
    if (!map.getSource('forecast-zones')) return;
    const names = area ? [area.name] : period?.names ?? [];
    const bonusNames = kind === 'bonus' ? names : [];
    const shapes = [area?.name, kind, ...names, ...bonusNames, kind === 'time' ? forecast?.slot : ''].join('|');
    if (shapes !== shapeKey) {
      showBonusZones(bonusNames);
      map.getSource('forecast-zones').setData(collection(zones));
      for (const id of ['forecast-area', 'forecast-edge']) {
        map.setLayoutProperty(id, 'visibility', kind === 'time' ? 'visible' : 'none');
      }
      shapeKey = shapes;
    }
  }

  function avoidOverlaps() {
    if (pointPreview) { positionPointPrice(); return; }
    if (!markers.size) return;
    const occupied = [];
    if (markedDistrict) {
      const point = map.project(forecastAreas[markedDistrict].center);
      occupied.push({x: point.x, y: point.y - 29, width: 48, height: 72});
    }
    const canvas = map.getContainer();
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const driver = map.project(driverMarker.getLngLat());
    const mapTop = canvas.getBoundingClientRect().top;
    const top = phone.getBoundingClientRect().top - mapTop + 51;
    const bottom = overview.getBoundingClientRect().top - mapTop - 34;
    const showChoices = afterOrders && !selectedArea;
    const choiceBottom = active ? bottom : document.querySelector('.map-tools').getBoundingClientRect().top - mapTop - 6;
    const ordered = [...markers.values()].sort((a,b) =>
      (a.kind === 'time') - (b.kind === 'time') ||
      (a.kind === 'surge' ? b.amount - a.amount : 0));
    for (const entry of ordered) {
      const {x: anchorX, y: anchorY} = map.project(entry.center);
      const isTime = entry.kind === 'time';
      // Separate a compact badge from the arrow when they share the same street.
      const nearDriver = Math.abs(driver.x - anchorX) < 43 && Math.abs(driver.y - anchorY) < 27;
      let offset = 0;
      if (nearDriver) {
        const below = anchorY > driver.y ? driver.y + 38 <= bottom : driver.y - 38 < top;
        offset = (below ? driver.y + 38 : driver.y - 38) - anchorY;
      }
      let x = anchorX, y = anchorY + offset;
      const w = Math.max(isTime ? 82 : entry.kind === 'surge' ? 85 : 66, entry.element.offsetWidth);
      const h = isTime ? 42 : 28;
      const overlaps = (cx, cy) => occupied.some(other =>
        Math.abs(cx - other.x) * 2 < w + other.width && Math.abs(cy - other.y) * 2 < h + other.height);
      if (showChoices && !isTime && overlaps(x, y)) {
        const side = x < width / 2 ? -1 : 1;
        const positions = [[side*32, -28], [side*32, 28], [-side*32, -28], [-side*32, 28],
          [side*58, 0], [-side*58, 0]];
        for (const [dx, dy] of positions) {
          const cx = x + dx, cy = y + dy;
          if (cx < w/2 || cx > width - w/2 || cy < top || cy > choiceBottom ||
              (Math.abs(cx - driver.x) < 38 && Math.abs(cy - driver.y) < 26) || overlaps(cx, cy)) continue;
          x = cx;
          y = cy;
          break;
        }
      }
      const dx = x - anchorX, dy = y - anchorY;
      if (entry.offsetX !== dx || entry.offsetY !== dy) {
        entry.marker.setOffset([dx, dy]);
        entry.offsetX = dx;
        entry.offsetY = dy;
      }
      const clippedTime = isTime && !selectedArea && (x < w/2 || x > width - w/2 || y < top || y > bottom);
      const clippedFare = entry.kind === 'surge' && !selectedArea &&
        (x < w / 2 || x > width - w / 2);
      if (x < -82 || y < -42 || x > width + 82 || y > height + 42 || clippedTime || clippedFare) {
        entry.element.style.visibility = 'hidden';
        continue;
      }
      const hidden = overlaps(x, y) && (isTime || entry.kind === 'surge');
      entry.element.style.visibility = hidden ? 'hidden' : '';
      if (!hidden) occupied.push({x, y, width: w, height: h});
    }
  }
  map.on('move', avoidOverlaps);
  new ResizeObserver(avoidOverlaps).observe(overview);

  function followPeriod(initial = false) {
    cameraTimer = undefined;
    if (pointPreview || !active || tripView || (!selectedArea && !forecast)) return;

    const canvas = map.getContainer().getBoundingClientRect();
    const top = phone.getBoundingClientRect().top - canvas.top;
    const bottom = overview.getBoundingClientRect().top - canvas.top;
    const kind = selectedArea?.kind ?? forecast.kind;
    const names = selectedArea ? [selectedArea.name] : forecast.names;
    const points = kind === 'time' ? waitOutline(selectedArea.name, waitNames) :
      names.flatMap(name => kind === 'bonus' ? bonusCorners(forecastAreas[name]) : forecastAreas[name].outline);
    const position = driverMarker.getLngLat();
    points.push(position);
    const destination = !selectedArea && ongoingTrip ? forecastAreas[ongoingTrip.name].center : null;
    if (destination) points.push(destination);
    // Keep the current framing while the new areas still fit above the sheet.
    const maxZoom = selectedArea ? 15 : kind === 'surge' ? 10.1 : kind === 'quiet' ? map.getZoom() : 12.15;
    const widenView = !selectedArea && kind === 'surge' && framedKind !== kind && map.getZoom() > maxZoom;
    if (!selectedArea) framedKind = kind;
    const side = selectedArea ? 54 : 33;
    const visibleHeight = bottom - top;
    const headroom = Math.min(visibleHeight * .42, selectedArea && kind !== 'time' ? 118 : destination ? 108 : 76);
    const footroom = Math.min(visibleHeight * .30, 52);
    if (!initial && !widenView && points.every(point => {
      const {x,y} = map.project(point);
      return x >= side && x <= canvas.width - side && y >= top + headroom && y <= bottom - footroom;
    })) return;

    const options = {bearing: 0, maxZoom: initial ? maxZoom : Math.min(map.getZoom(), maxZoom),
      padding: {left: side, right: side, top: Math.max(0, top + headroom),
        bottom: Math.max(0, canvas.height - bottom + footroom)}};
    const bounds = new maplibregl.LngLatBounds();
    for (const point of points) bounds.extend(point);
    let next = map.cameraForBounds(bounds, options);
    // At the overview zoom limit, prioritise the badges over the outer halo.
    if (next && !selectedArea && next.zoom < overviewMinZoom && names.length) {
      const anchors = new maplibregl.LngLatBounds().extend(position);
      if (destination) anchors.extend(destination);
      for (const name of names) anchors.extend(waitCenters[name]);
      next = map.cameraForBounds(anchors, options);
      if (destination && next?.zoom < overviewMinZoom) {
        next = map.cameraForBounds(new maplibregl.LngLatBounds().extend(position).extend(destination), options);
      }
    }
    if (!next) return;
    manuallyMoved = false;
    if (initial || reducedMotion.matches) map.jumpTo(next);
    else map.easeTo({...next, duration: 540});
  }

  window.setPlannerPeriod = (kind, names, strength, multiplier, wait, slot) => {
    const initial = !forecast;
    if (kind === 'quiet' || initial) framedKind = undefined;
    const data = {kind, names, strength, multiplier, wait, slot};
    forecast = slot === cityPeriod.slot ? cityPeriod : kind === 'surge' ? surgePeriod(data) : data;
    // A detail restored from browser history can contain the previous bonus schedule.
    const restoredBonus = kind === 'bonus' && selectedArea?.kind === kind && selectedArea.slot === slot;
    const index = restoredBonus ? names.indexOf(selectedArea.name) : -1;
    if (index >= 0 && selectedArea.multiplier !== amountAt(forecast, selectedArea.name, index)) {
      const updated = {...selectedArea, multiplier: amountAt(forecast, selectedArea.name, index)};
      history.replaceState({...history.state, selectedArea: updated}, '', routeUrl(location.hash));
      queueMicrotask(syncRoute);
    }
    waitNames = Object.keys(waitCenters).filter(name => !Object.hasOwn(forecast.offers ?? {}, name) && !coloredAreaAt(waitCenters[name], forecast));
    paintForecast();
    clearTimeout(cameraTimer);
    if (!active || tripView) return;
    if (selectedArea) {
      if (initial && selectedArea.kind === 'time') followPeriod(true);
      return;
    }
    if (map.isEasing()) map.stop();
    if (initial) followPeriod(true);
    else if (kind !== 'quiet' || !manuallyMoved) cameraTimer = setTimeout(followPeriod, 230);
  };

  function syncRoute() {
    cancelPointGesture();
    closePoint();
    // Older builds placed an arrival screen directly after the guide in history.
    if (/^#planning\/(surge|bonus)\/arrival$/.test(location.hash)) {
      if (history.state?.selectedArea) {
        history.replaceState({...history.state, fromOldArrival: true}, '', routeUrl(location.hash.replace(/\/arrival$/, '/guide')));
      } else {
        history.replaceState(null, '', routeUrl('#planning'));
      }
    }
    const stage = location.hash.match(/\/(guide|route)$/)?.[1];
    const detailHash = stage ? location.hash.slice(0, -stage.length - 1) : location.hash;
    if (ongoingTrip && ongoingTrip.endsAt <= Date.now()) { finishTrip(); return; }
    const detailsKind = Object.keys(detailRoutes).find(kind => detailRoutes[kind] === detailHash);
    const data = history.state?.selectedArea ?? history.state?.waitArea;
    // A detail URL saved before the live update can now point to an ordinary area.
    if (!stage && scenario === '3' && detailsKind === 'surge' && data?.slot === cityPeriod.slot &&
        cityPeriod.offers && data.name === demandChange.district) {
      const area = {...data, kind: 'time', minutes: waitMinutes(data.name, cityPeriod), multiplier: 0};
      history.replaceState({...history.state, selectedArea: area}, '', routeUrl(detailRoutes.time));
      syncRoute();
      return;
    }
    const liveSelection = scenario === '3' && detailsKind === 'surge' && data?.slot === cityPeriod.slot &&
      cityPeriod.offers?.[data.name];
    const multiplier = liveSelection || (data?.multiplier ?? data?.surge ?? 0);
    const valid = detailsKind && data && (data.kind ?? 'time') === detailsKind &&
      Object.hasOwn(detailsKind === 'time' ? waitCenters : forecastAreas, data.name) && Number.isInteger(data.minutes) && data.minutes > 0 &&
      Number.isInteger(data.slot) && data.slot >= 0 && data.slot < 48 &&
      (detailsKind === 'time' || (Number.isInteger(multiplier) && multiplier > 10));
    const nextArea = valid ? {...data, kind: detailsKind, multiplier,
      minutes: orderMinutes(detailsKind, detailsKind === 'time' ? data.minutes : multiplier),
      nearby: data.nearby ?? isNearby(data.name)} : null;
    if (stage === 'route' && (!ongoingTrip || ongoingTrip.name !== nextArea?.name || ongoingTrip.kind !== nextArea?.kind)) {
      returnToDay();
      return;
    }
    const nextTrip = stage && nextArea && nextArea.kind !== 'time' &&
      Object.hasOwn(districtTrips, nextArea.name) ? nextArea.name : null;
    const tripChanged = nextTrip !== tripName;
    rememberProgress();
    if (tripChanged && nextTrip) detailCamera = selectedArea ? cameraPosition() : null;
    tripName = nextTrip;
    const open = location.hash === '#planning' || Boolean(detailsKind);
    const leavingPlanner = active && !open;
    if (open && active === false) homeCamera = cameraPosition();
    const minZoom = open && !nextArea ? overviewMinZoom : defaultMinZoom;
    if (map.getMinZoom() !== minZoom) map.setMinZoom(minZoom);
    const refocusArea = nextArea?.name !== selectedArea?.name || nextArea?.kind !== selectedArea?.kind;
    const detailChanged = refocusArea || nextArea?.nearby !== selectedArea?.nearby ||
      nextArea?.slot !== selectedArea?.slot || nextArea?.minutes !== selectedArea?.minutes || nextArea?.multiplier !== selectedArea?.multiplier;
    if (detailChanged) {
      clearTimeout(cameraTimer);
      map.stop();
      if (nextArea && active && !selectedArea) planningCamera = cameraPosition();
      selectedArea = nextArea;
      phone.classList.toggle('area-detail', Boolean(selectedArea));
    }
    if (open !== active) {
      map.stop();
      active = open;
      phone.classList.toggle('planning', open);
      phone.setAttribute('aria-label', open ? 'Планирование дня' : 'Главный экран Яндекс Про');
      map.resize();
      if (!open) {
        clearTimeout(cameraTimer);
        cameraTimer = undefined;
        forecast = null;
      }
      paintForecast();
    }
    window.setSheetPlanning(open, Boolean(selectedArea),
      Boolean(selectedArea && selectedArea.kind !== 'time' && !isDestination()));
    map.resize();
    const previousView = tripView;
    tripView = tripName ? stage : !open && ongoingTrip ? 'home' : null;
    const preview = tripView === 'guide';
    const sheetArea = preview ? selectedArea : ongoingTrip;
    const keepDriving = Boolean(ongoingTrip);
    const mapTrip = keepDriving ? ongoingTrip : sheetArea;
    conductor.show(tripView, sheetArea);
    districtNavigation.present(mapTrip?.name ?? null, tripView, mapTrip?.progress ?? 0, mapTrip?.routeStart,
      keepDriving || tripView === 'home' || tripView === 'route',
      keepDriving && preview ? selectedArea.name : null);
    if (leavingPlanner) {
      if (!ongoingTrip) {
        if (homeCamera) map.jumpTo(homeCamera);
        else frameHomeMap();
      }
      homeCamera = null;
    }
    const title = {surge: 'Повышенный спрос', bonus: 'Геобонус', time: 'О зоне'}[selectedArea?.kind];
    overview.setAttribute('aria-label', selectedArea ? title : open ? 'Планирование дня' : 'Картина дня');
    if (detailChanged || tripChanged || tripView !== previousView) {
      paintForecast();
      if (!tripView && open && (refocusArea || tripChanged || tripView !== previousView)) {
        if (tripChanged && !detailChanged && detailCamera) map.jumpTo(detailCamera);
        else if (!nextArea && planningCamera) map.jumpTo(planningCamera);
        else followPeriod(true);
      }
      if (!nextArea) planningCamera = null;
    }
    updateControls();
    const clock = homeClockMinutes();
    const currentSlot = Math.floor(clock / 30);
    document.querySelector('.device-time').textContent = formatClockTime(clock);
    for (const button of scenarioButtons) {
      if (button.dataset.scenario === '3') {
        button.disabled = scenario !== '3' && !(scenario === '2' && ongoingTrip);
        button.title = button.disabled ? 'Сначала начните маршрут в сценарии 2' : 'Обновить спрос во время поездки';
      }
      button.setAttribute('aria-current', String(button.dataset.scenario === scenario));
    }
    const estimate = selectedArea && selectedArea.kind !== 'bonus' ? waitAreaEstimate(selectedArea) : null;
    routeListener?.(open, selectedArea?.kind ?? '', selectedArea?.minutes ?? 0,
      selectedArea?.slot ?? currentSlot, selectedArea?.multiplier ?? 0, clock,
      selectedArea?.nearby ?? false, scenario === '3' ? 1 : 0,
      Boolean(isDestination()),
      Boolean(liveSelection && data.name === demandChange.district),
      detailsKind === 'surge' && nextArea ? surgeMinimumFare(multiplier) : 0,
      estimate?.hourlyRubles ?? 0, estimate?.pickupMinutes ?? 0);
  }

  window.initializePlannerRoute = listener => { routeListener = listener; syncRoute(); };
  function openStage(area, stage) {
    history.pushState({...history.state, selectedArea: area}, '', routeUrl(detailRoutes[area.kind] + '/' + stage));
    syncRoute();
  }
  function openActiveTrip() {
    if (ongoingTrip) openStage(ongoingTrip, 'route');
  }
  function rememberProgress() {
    if (ongoingTrip && districtNavigation.activeDestination === ongoingTrip.name) {
      ongoingTrip.progress = districtNavigation.progress;
      sessionStorage.setItem(tripKeys[scenario], JSON.stringify(ongoingTrip));
    }
  }
  function returnToDay() {
    history.replaceState(null, '', location.pathname + location.search);
    syncRoute();
  }
  function finishTrip() {
    if (scenario === '3' && ongoingTrip) {
      demandChange.stoppedAt = districtNavigation.currentStart();
      saveDemandChange();
    }
    ongoingTrip = null;
    sessionStorage.setItem(tripKeys[scenario], 'null');
    window.setHomeSheetExpanded(true);
    returnToDay();
    frameHomeMap();
  }
  function backFromGuide() {
    history.go(history.state?.fromOldArrival && history.length > 2 ? -2 : -1);
  }
  conductor.connect({
    back: backFromGuide,
    start() {
      if (tripView !== 'guide' || !selectedArea) return;
      const departure = homeClockMinutes();
      const routeStart = ongoingTrip ? districtNavigation.currentStart() : undefined;
      const travelMinutes = districtNavigation.routeTo(selectedArea.name, routeStart).seconds / 60;
      const arrivalTime = formatClockTime(Math.ceil((departure + travelMinutes) / 5) * 5);
      ongoingTrip = {...selectedArea, strength: selectedArea.strength ?? forecast?.strength,
        progress: 0, arrivalTime, endsAt: Date.now() + 90 * 60000, afterOrders, routeStart};
      sessionStorage.setItem(tripKeys[scenario], JSON.stringify(ongoingTrip));
      window.setHomeSheetExpanded(false);
      returnToDay();
    },
    open: openActiveTrip, close: returnToDay, finish: finishTrip,
  });
  window.addEventListener('pagehide', rememberProgress);
  window.startDistrictTrip = () => {
    if (!selectedArea || selectedArea.kind === 'time' || tripName ||
        !Object.hasOwn(districtTrips, selectedArea.name)) return;
    if (ongoingTrip?.name === selectedArea.name && ongoingTrip.kind === selectedArea.kind) openActiveTrip();
    else openStage(selectedArea, 'guide');
  };
  window.navigatePlanner = open => {
    if (!open && tripView === 'guide') { backFromGuide(); return; }
    if (!open && tripView === 'route') { returnToDay(); return; }
    if (!open && selectedArea) { history.back(); return; }
    if (open === active) return;
    if (open) history.pushState({...history.state, dayPlanner: true}, '', routeUrl('#planning'));
    else if (history.state?.dayPlanner) { history.back(); return; }
    else history.replaceState(null, '', location.pathname + location.search);
    syncRoute();
  };
  function enterScenario(reset = false) {
    rememberProgress();
    const previous = scenario;
    scenario = scenarioFromUrl();
    afterOrders = scenario !== '1';
    const continueTrip = reset && previous === '2' && scenario === '3' && ongoingTrip;
    if (continueTrip) {
      changeCityDemand(ongoingTrip);
    } else if (reset) {
      sessionStorage.setItem(tripKeys[scenario], 'null');
      if (scenario === '2') {
        demandChange = {};
        saveDemandChange();
        sessionStorage.removeItem(tripKeys[3]);
      }
    }
    if (!continueTrip) districtNavigation.present(null, null);
    ongoingTrip = restoreScenario();
    manuallyMoved = false;
    clearTimeout(cameraTimer);
    forecast = homeCamera = planningCamera = detailCamera = null;
    window.setHomeSheetExpanded(!ongoingTrip);
    syncRoute();
    paintForecast();
    if (!active && !ongoingTrip) frameHomeMap();
  }
  function selectScenario(next) {
    if (next === '3' && (scenario !== '2' || !ongoingTrip || ongoingTrip.endsAt <= Date.now())) return;
    closePoint();
    const url = new URL(location.href);
    if (next === '1') url.searchParams.delete('scenario');
    else url.searchParams.set('scenario', next);
    url.hash = '';
    if (url.href === location.href) history.replaceState(null, '', url);
    else history.pushState(null, '', url);
    enterScenario(true);
  }
  for (const button of scenarioButtons) {
    button.addEventListener('click', () => selectScenario(button.dataset.scenario));
  }
  function restoreHistory() {
    cancelPointGesture();
    if (scenario === scenarioFromUrl() && history.state?.pointPreview) {
      showPoint(history.state.pointPreview);
      return;
    }
    if (pointPreview && scenario === scenarioFromUrl()) { closePoint(); return; }
    if (scenario !== scenarioFromUrl()) enterScenario();
    else syncRoute();
  }
  window.addEventListener('popstate', restoreHistory);
  window.addEventListener('hashchange', restoreHistory);
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (pointPreview) history.back();
    else if (active) window.navigatePlanner(false);
  });
  recenter.addEventListener('click', () => {
    manuallyMoved = false;
    if (tripView) districtNavigation.fit(300);
    else if (!active) frameHomeMap();
    else if (selectedArea) followPeriod(true);
    else map.easeTo({center: driverMarker.getLngLat(), duration: reducedMotion.matches ? 0 : 300});
  });
  function refitLayout() {
    if (pointPreview) { framePoint(); return; }
    if (manuallyMoved) { updateControls(); return; }
    if (tripView) districtNavigation.fit(0);
    else if (active) followPeriod();
    else frameHomeMap();
    updateControls();
  }
  phone.addEventListener('sheetsettled', refitLayout);
  new ResizeObserver(() => requestAnimationFrame(refitLayout)).observe(phone);
  if (map.isStyleLoaded()) installLayers();
  else {
    map.once('style.load', installLayers);
    map.once('load', installLayers);
  }
  if (ongoingTrip) window.setHomeSheetExpanded(false);
  syncRoute();
})();
