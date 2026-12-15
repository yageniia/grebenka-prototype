function scenarioFromUrl() {
  const value = new URLSearchParams(location.search).get('scenario');
  return value === '2' || value === '3' ? value : '1';
}
let scenario = scenarioFromUrl();
let afterOrders = scenario !== '1';
const reviewStorage = 'grebenka-chosen-district-demand';
let demandChange = JSON.parse(sessionStorage.getItem(reviewStorage) || '{}');
const saveDemandChange = () => sessionStorage.setItem(reviewStorage, JSON.stringify(demandChange));
const shiftStart = {road: districtTrips['Марьина Роща'], index: 244}; // У Савёловского вокзала.
const lastDropOff = {road: districtTrips['Щукино'], index: 233};
const driverStart = () => scenario === '3' && demandChange.stoppedAt ? demandChange.stoppedAt :
  afterOrders ? lastDropOff : shiftStart;
const driverOrigin = () => {
  const {road, district, index, position} = driverStart();
  return position ?? (road ?? districtTrips[district]).path[index];
};
const camera = {
  center: driverOrigin(),
  zoom: 12,
  bearing: -105,
};
let homeFraming = camera;
let cityPeriod = {districts: [], strength: 0};

// Keep the tiles compressed on disk even on static servers without gzip headers.
// MapLibre requests only visible tiles and cancels abandoned requests during a pan.
maplibregl.addProtocol('moscow', async ({url}, {signal}) => {
  const tile = url.slice('moscow://tiles/'.length);
  const response = await fetch(`map/moscow/${tile}.pbf.gz`, {signal});
  if (!response.ok) throw new Error(`Карта Москвы: ${tile} (HTTP ${response.status})`);
  const bytes = await response.arrayBuffer();
  // Some servers already return the decoded protobuf.
  if (new Uint8Array(bytes)[0] !== 0x1f) return {data: bytes};
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return {data: await new Response(stream).arrayBuffer()};
});

const map = new maplibregl.Map({
  container: 'map',
  ...camera,
  center: driverOrigin(),
  // Leave a margin of map data beyond these limits for rotated and tilted views.
  maxBounds: [[36.805, 55.196], [37.988, 56.026]],
  minZoom: 8,
  maxZoom: 19,
  maxPitch: 30,
  attributionControl: false,
  locale: {'Map.Title': 'Карта', 'Marker.Title': 'Позиция водителя', 'AttributionControl.ToggleAttribution': 'Об источнике карты'},
  style: 'map/streets-style.json?v=moscow-20261214',
});
map.addControl(new maplibregl.AttributionControl({compact: true}), 'top-left');

const cursor = document.createElement('div');
cursor.className = 'driver';
cursor.innerHTML = '<img src="map/map-cursor-shadow.svg" alt=""><img src="map/map-cursor-arrow.svg" alt="">';
const driverMarker = new maplibregl.Marker({element: cursor, rotationAlignment: 'map', rotation: afterOrders ? 155 : camera.bearing})
  .setLngLat(driverOrigin()).addTo(map);

function frameHomeMap() {
  map.stop();
  driverMarker.setLngLat(driverOrigin()).setRotation(afterOrders ? 155 : camera.bearing);
  map.setPadding({top: 0, bottom: 0, left: 0, right: 0});
  homeFraming = {...camera, center: driverOrigin()};
  if (cityPeriod.districts.length) {
    const canvas = map.getContainer().getBoundingClientRect();
    const bounds = new maplibregl.LngLatBounds().extend(driverOrigin());
    for (const name of cityPeriod.districts) bounds.extend(forecastAreas[name].center);
    const top = document.querySelector('.app-bar').getBoundingClientRect().bottom - canvas.top + 48;
    const bottom = canvas.bottom - document.querySelector('.map-tools').getBoundingClientRect().top + 22;
    homeFraming = map.cameraForBounds(bounds, {bearing: afterOrders ? 0 : camera.bearing, maxZoom: afterOrders ? 12.35 : 11.85,
      padding: {left: 58, right: 52, top: Math.min(top, canvas.height * .47),
        bottom: Math.min(bottom, canvas.height * .43)}});
  } else if (afterOrders) {
    homeFraming = {center: driverOrigin(), zoom: 11.6, bearing: 0};
  }
  map.jumpTo({...homeFraming, pitch: 0});
  // On short displays maxBounds can shift the fitted camera slightly.
  homeFraming = {center: map.getCenter(), zoom: map.getZoom(), bearing: map.getBearing()};
  updateControls();
}

const recenter = document.getElementById('recenter');
function updateControls() {
  const phone = document.querySelector('.phone');
  if (phone.classList.contains('planning')) {
    const canvas = map.getContainer().getBoundingClientRect();
    const {x, y} = map.project(driverMarker.getLngLat());
    const sheet = document.getElementById(phone.classList.contains('district-trip') ? 'trip-summary' : 'overview');
    const top = phone.getBoundingClientRect().top + 50;
    const bottom = sheet.getBoundingClientRect().top;
    const pin = (phone.querySelector('.forecast-pin:disabled') ??
      phone.querySelector('.reposition-pin:disabled'))?.getBoundingClientRect();
    const pinInView = !pin || (pin.left >= canvas.left && pin.right <= canvas.right &&
      pin.top >= top && pin.bottom <= bottom);
    recenter.hidden = pinInView && x >= 20 && x <= canvas.width - 20 &&
      canvas.top + y >= top + 18 && canvas.top + y <= bottom - 22;
    return;
  }
  const away = map.getCenter().distanceTo(maplibregl.LngLat.convert(homeFraming.center)) > 4
    || Math.abs(map.getZoom() - homeFraming.zoom) > .02 || Math.abs(map.getBearing() - homeFraming.bearing) > .1;
  recenter.hidden = !away;
  document.getElementById('map').classList.toggle('map-moved', away);
}
map.on('moveend', updateControls);
new ResizeObserver(() => map.resize()).observe(document.getElementById('map'));
