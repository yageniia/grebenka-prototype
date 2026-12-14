// The route geometry stays fixed while the prototype driver moves along the road.
const districtNavigation = (() => {
  const phone = document.querySelector('.phone');
  const summary = document.getElementById('trip-summary');
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const empty = {type: 'FeatureCollection', features: []};
  let trip = null;
  let view = null;
  let navigating = false;
  let inspectedDistrict = null;
  let frame = 0;
  let previousTime;
  let traveled = 0;
  let segment = 0;
  let distances = [];
  let geometry = empty;
  const cachedRoutes = new Map();

  function roadLength(path) {
    let length = 0;
    for (let i = 1; i < path.length; i++) {
      length += maplibregl.LngLat.convert(path[i - 1]).distanceTo(maplibregl.LngLat.convert(path[i]));
    }
    return length;
  }

  function routeTo(name, start = driverStart()) {
    const destination = districtTrips[name];
    const previous = start.road ?? districtTrips[start.district];
    const index = start.index;
    const origin = start.position ?? previous.path[index];
    const key = origin.join(',') + '/' + name;
    if (cachedRoutes.has(key)) return cachedRoutes.get(key);
    // Join the two recorded streets at their last shared junction.
    const driven = previous.path.slice(0, index + 1);
    const junctions = new Map(driven.map((point, index) => [point.join(','), index]));
    const turn = destination.path.findLastIndex(point => junctions.has(point.join(',')));
    const approach = driven.slice(junctions.get(destination.path[turn].join(','))).reverse();
    const remaining = destination.path.slice(turn);
    if (start.position && origin.join(',') !== approach[0].join(',')) {
      if (approach.length === 1 && remaining[1]?.join(',') === previous.path[index + 1]?.join(',')) {
        approach.length = 0;
      }
      approach.unshift(origin);
    }
    const backtrack = roadLength(approach) / roadLength(previous.path);
    const forward = roadLength([approach[approach.length - 1], ...remaining.slice(1)]) / roadLength(destination.path);
    const path = [...approach, ...remaining.slice(1)];
    const route = {path, length: roadLength(path),
      meters: Math.round(previous.meters * backtrack + destination.meters * forward),
      seconds: Math.round(previous.seconds * backtrack + destination.seconds * forward)};
    cachedRoutes.set(key, route);
    return route;
  }

  function installLayers() {
    map.addSource('district-trip', {type: 'geojson', data: view || navigating ? geometry : empty, lineMetrics: true});
    const layout = {'line-cap': 'round', 'line-join': 'round'};
    const road = ['==', ['get', 'part'], 'road'];
    map.addLayer({id: 'trip-outline', type: 'line', source: 'district-trip', layout, filter: road,
      paint: {'line-color': '#21201f', 'line-width': 8}});
    map.addLayer({id: 'trip-line', type: 'line', source: 'district-trip', layout, filter: road,
      paint: {'line-width': 5, 'line-gradient': ['step', ['line-progress'], '#00c853', .22, '#fcb900']}});
    map.addLayer({id: 'trip-last-meters', type: 'line', source: 'district-trip', layout,
      filter: ['==', ['get', 'part'], 'access'],
      paint: {'line-color': '#21201f', 'line-width': 2.5, 'line-dasharray': [1, 2]}});
    map.addLayer({id: 'trip-destination', type: 'circle', source: 'district-trip',
      layout: {visibility: navigating ? 'none' : 'visible'},
      filter: ['==', ['get', 'part'], 'destination'],
      paint: {'circle-radius': 4, 'circle-color': 'white', 'circle-stroke-width': 3, 'circle-stroke-color': '#21201f'}});
  }

  function line(part, coordinates) {
    return {type: 'Feature', properties: {part}, geometry: {type: 'LineString', coordinates}};
  }

  function placeDriver() {
    const path = trip.path;
    while (segment < path.length - 2 && distances[segment + 1] <= traveled) segment++;
    const a = path[segment], b = path[segment + 1];
    const fraction = (traveled - distances[segment]) / (distances[segment + 1] - distances[segment]);
    const lon = a[0] + (b[0] - a[0]) * fraction;
    const lat = a[1] + (b[1] - a[1]) * fraction;
    const heading = Math.atan2((b[0] - a[0]) * Math.cos(lat * Math.PI / 180), b[1] - a[1]);
    driverMarker.setLngLat([lon, lat]).setRotation(heading * 180 / Math.PI);
  }

  function advance(now) {
    // At overview scale the driver advances only a few pixels over several seconds.
    const seconds = previousTime === undefined ? 0 : Math.min((now - previousTime) / 1000, .1);
    previousTime = now;
    const length = distances[distances.length - 1];
    traveled = Math.min(length, traveled + seconds * Math.min(12, Math.max(4, length / 900)));
    placeDriver();
    if (traveled < length) frame = requestAnimationFrame(advance);
  }

  function updateMotion() {
    cancelAnimationFrame(frame);
    previousTime = undefined;
    if (trip && navigating && !motion.matches && !document.hidden) frame = requestAnimationFrame(advance);
  }

  function fit(duration) {
    if (!trip || !view) return;
    const bounds = new maplibregl.LngLatBounds();
    for (const point of navigating ? trip.path.slice(segment + 1) : trip.path) bounds.extend(point);
    if (navigating) bounds.extend(driverMarker.getLngLat());
    bounds.extend(trip.pin);
    if (inspectedDistrict) bounds.extend(forecastAreas[inspectedDistrict].center);
    const canvas = map.getContainer().getBoundingClientRect();
    const home = view === 'home';
    const top = home ? document.querySelector('.app-header').getBoundingClientRect().bottom - canvas.top + 72 : 120;
    const bottom = home ? canvas.bottom - document.querySelector('.map-tools').getBoundingClientRect().top + 24 : summary.offsetHeight + 40;
    map.fitBounds(bounds, {bearing: 0, maxZoom: 15, duration: motion.matches ? 0 : duration,
      padding: {top: Math.min(top, canvas.height * .44), bottom: Math.min(bottom, canvas.height * .45),
        left: 52, right: 52}});
  }

  function start(name, progress, origin) {
    const route = routeTo(name, origin);
    const pin = forecastAreas[name].center;
    trip = {...route, pin, name, origin, scenario};
    distances = [0];
    for (let i = 1; i < route.path.length; i++) {
      const meters = maplibregl.LngLat.convert(route.path[i - 1]).distanceTo(maplibregl.LngLat.convert(route.path[i]));
      distances.push(distances[i - 1] + meters);
    }
    traveled = Math.max(0, Math.min(progress, distances[distances.length - 1]));
    segment = 0;
    placeDriver();
    const remaining = [driverMarker.getLngLat().toArray(), ...route.path.slice(segment + 1)];
    const features = [line('road', remaining)];
    if (afterOrders) features.push({type: 'Feature', properties: {part: 'destination'},
      geometry: {type: 'Point', coordinates: pin}});
    const end = route.path[route.path.length - 1];
    if (maplibregl.LngLat.convert(end).distanceTo(maplibregl.LngLat.convert(pin)) > 2) {
      features.push(line('access', [end, pin]));
    }
    geometry = {type: 'FeatureCollection', features};
  }

  function present(name, nextView, progress = 0, origin, driving = false, inspecting = null) {
    const changed = name !== (trip?.name ?? null) || (name && (scenario !== trip.scenario ||
      JSON.stringify(origin) !== JSON.stringify(trip.origin)));
    if (!changed && view === nextView && navigating === driving && inspectedDistrict === inspecting) return;
    if (changed && name) start(name, progress, origin);
    else if (changed) {
      trip = null;
      traveled = 0;
      geometry = empty;
      driverMarker.setLngLat(driverOrigin()).setRotation(afterOrders ? 155 : camera.bearing);
    }
    view = nextView;
    navigating = driving;
    inspectedDistrict = inspecting;
    updateMotion();
    map.getSource('district-trip')?.setData(view || navigating ? geometry : empty);
    if (map.getLayer('trip-destination')) map.setLayoutProperty('trip-destination', 'visibility', navigating ? 'none' : 'visible');
    phone.classList.toggle('district-trip', Boolean(view && view !== 'home'));
    phone.classList.toggle('trip-on-home', view === 'home');
    map.resize();
    fit(500);
  }

  document.addEventListener('visibilitychange', updateMotion);
  motion.addEventListener('change', updateMotion);
  function currentStart() {
    if (!trip) return driverStart();
    const position = driverMarker.getLngLat().toArray();
    const a = trip.path[segment].join(','), b = trip.path[segment + 1].join(',');
    for (const [district, road] of Object.entries(districtTrips)) {
      const i = road.path.findIndex(point => point.join(',') === a);
      if (i < 0) continue;
      if (road.path[i + 1]?.join(',') === b) return {district, index: i, position};
      if (road.path[i - 1]?.join(',') === b) return {district, index: i - 1, position};
    }
    return {...trip.origin, position};
  }
  return {installLayers, present, routeTo, fit, currentStart,
    get activeDestination() { return navigating && trip?.scenario === scenario ? trip.name : null; },
    get progress() { return traveled; }};
})();
