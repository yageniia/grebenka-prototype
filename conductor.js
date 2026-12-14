function formatClockTime(minutes) {
  return Math.floor(minutes / 60) % 24 + ':' + String(minutes % 60).padStart(2, '0');
}

const conductor = (() => {
  const panel = document.getElementById('trip-summary');
  const guide = document.getElementById('guide-sheet');
  const activeTrip = document.getElementById('active-trip-sheet');
  const closeTrip = document.getElementById('active-trip-close');
  const notice = document.getElementById('trip-notice');
  const save = document.getElementById('guide-save');
  const bookmarks = new Set(JSON.parse(localStorage.getItem('guide-bookmarks') || '[]'));
  let area = null;
  let stage = null;
  let timer;
  let actions;

  function tick() {
    const remaining = Math.max(0, Math.ceil((area.endsAt - Date.now()) / 1000));
    const text = Math.floor(remaining / 3600) + ':' +
      String(Math.floor(remaining / 60) % 60).padStart(2, '0') + ':' + String(remaining % 60).padStart(2, '0');
    if (stage === 'route') document.getElementById('active-trip-timer').textContent = 'Осталось ' + text;
    if (stage === 'home') document.getElementById('trip-notice-timer').textContent = text;
    if (remaining === 0) actions.finish();
  }
  function show(nextStage, nextArea) {
    const changed = stage !== nextStage;
    stage = nextStage;
    area = nextArea;
    clearInterval(timer);
    guide.hidden = stage !== 'guide';
    activeTrip.hidden = stage !== 'route';
    panel.hidden = guide.hidden && activeTrip.hidden;
    notice.hidden = stage !== 'home';
    if (!stage) return;
    if (stage === 'guide') {
      document.getElementById('guide-address').textContent = area.name + ', Москва';
      save.setAttribute('aria-pressed', String(bookmarks.has(area.name)));
    } else if (stage === 'home') {
      const destination = afterOrders ? area.name : 'По делам';
      document.getElementById('trip-notice-title').textContent = destination + ' · до ' + area.arrivalTime;
    } else {
      const route = districtNavigation.routeTo(area.name, area.routeStart);
      const meters = route.meters * Math.max(0, 1 - (area.progress ?? 0) / route.length);
      document.getElementById('active-trip-destination').textContent = area.name;
      document.getElementById('active-trip-distance').textContent =
        (meters / 1000).toLocaleString('ru-RU', {maximumFractionDigits: 1}) + ' км';
    }
    if (stage === 'home' || stage === 'route') { timer = setInterval(tick, 1000); tick(); }
    if (changed && !panel.hidden) {
      const target = stage === 'guide' ? guide.querySelector('button') : closeTrip;
      target.focus({preventScroll: true});
    }
  }

  function toggleBookmark(button, key) {
    if (bookmarks.has(key)) bookmarks.delete(key); else bookmarks.add(key);
    localStorage.setItem('guide-bookmarks', JSON.stringify([...bookmarks]));
    button.setAttribute('aria-pressed', String(bookmarks.has(key)));
  }
  save.addEventListener('click', () => toggleBookmark(save, area.name));

  // A map tap previews a place independently of the current guide or trip.
  const pointSheet = document.createElement('section');
  pointSheet.id = 'point-sheet';
  pointSheet.hidden = true;
  pointSheet.setAttribute('aria-labelledby', 'point-title');
  pointSheet.innerHTML = `
    <span class="arrival-route-screen__pullbar" aria-hidden="true"></span>
    <header class="guide-header"><h2 id="point-title">Проводник</h2></header>
    <div class="point-scroll">
      <div class="point-content">
        <p id="point-address" aria-live="polite"></p>
        <div class="point-fares">
          <button type="button" aria-expanded="false" aria-controls="point-fare-details">
            <span>Эконом<strong id="point-price"></strong></span>
            <img src="conductor/info.svg" alt="Цены по тарифам">
          </button>
          <div id="point-fare-details" hidden></div>
        </div>
        <h3>Условия работы режима</h3>
        <div class="guide-conditions">
          <span class="control-tag"><img src="assets/assets/wallet.png" alt="">Стоимость услуги: 9,15%</span>
          <span class="control-tag"><svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 7h12v7H2zM1 4.5h14V7H1zM8 4.5V14M8 4.5C6 0 3 0 3 2.5q0 2 5 2c2-4.5 5-4.5 5-2q0 2-5 2"/>
          </svg>Открыта точка Б</span>
          <span class="control-tag"><svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="m2 8 4 4 8-8" stroke-width="1.7"/>
          </svg>Нет бонусов</span>
        </div>
      </div>
    </div>
    <div class="arrival-route-screen__home-indicator" aria-hidden="true"></div>`;
  const pointSave = save.cloneNode(true);
  pointSave.id = 'point-save';
  pointSheet.querySelector('header').append(pointSave);
  const pointBack = guide.querySelector('[data-guide-back]').cloneNode(true);
  pointBack.id = 'point-back';
  pointBack.hidden = true;
  document.getElementById('sheet-handle').before(pointSheet, pointBack);
  const fareButton = pointSheet.querySelector('.point-fares button');
  const fareDetails = pointSheet.querySelector('#point-fare-details');
  let pointKey;
  pointSave.addEventListener('click', () => toggleBookmark(pointSave, pointKey));
  pointBack.addEventListener('click', () => history.back());
  fareButton.addEventListener('click', () => {
    fareDetails.hidden = !fareDetails.hidden;
    fareButton.setAttribute('aria-expanded', String(!fareDetails.hidden));
  });

  function previewPoint(place) {
    const opening = pointSheet.hidden;
    pointSheet.hidden = pointBack.hidden = !place;
    if (place) {
      pointKey = place.point.map(value => value.toFixed(5)).join(',');
      pointSave.setAttribute('aria-pressed', String(bookmarks.has(pointKey)));
      pointSheet.querySelector('#point-address').textContent = place.address;
      pointSheet.querySelector('#point-price').textContent = tariffFareLabel(place.fare, 0);
      fareDetails.replaceChildren();
      fareTariffNames().slice(1).forEach((name, i) => {
        const row = document.createElement('div');
        const price = document.createElement('strong');
        price.textContent = tariffFareLabel(place.fare, i + 1);
        row.append(name, price);
        fareDetails.append(row);
      });
      fareDetails.hidden = true;
      fareButton.setAttribute('aria-expanded', 'false');
      pointSheet.querySelector('.point-scroll').scrollTop = 0;
    }
    window.setPointSheet(place ? pointSheet : null);
    if (place && opening) pointBack.focus({preventScroll: true});
  }
  document.getElementById('guide-start').addEventListener('click', () => actions.start());
  guide.querySelector('[data-guide-back]').addEventListener('click', () => actions.back());
  closeTrip.addEventListener('click', () => actions.close());
  document.getElementById('active-trip-finish').addEventListener('click', () => actions.finish());
  notice.addEventListener('click', () => actions.open());
  new ResizeObserver(() => panel.parentElement.style.setProperty('--guide-height', panel.offsetHeight + 'px')).observe(panel);
  return {show, previewPoint, connect(handlers) { actions = handlers; }};
})();
