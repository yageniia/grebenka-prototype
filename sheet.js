(() => {
  const phone = document.querySelector('.phone');
  const sheet = document.getElementById('overview');
  const handle = document.getElementById('sheet-handle');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const fullHeight = 362.5;
  const footerHeight = 82;
  const elasticRange = 34;
  let upper, lower, height;
  let planning = false;
  let detail = false;
  let tripAction = false;
  let plannerExpanded = true;
  let homeExpanded = true;
  let expanded = true;
  let pointSheet = null;
  let expandedBeforePoint = true;
  let frame = 0;
  let pointer = null;

  function draw(value) {
    height = value;
    phone.style.setProperty('--sheet-height', value.toFixed(2) + 'px');
  }

  function labelHandle() {
    const name = pointSheet ? 'Проводник' : detail ? 'информацию о зоне' : planning ? 'шторку планирования' : 'картину дня';
    handle.setAttribute('aria-expanded', String(expanded));
    handle.setAttribute('aria-label', (expanded ? 'Свернуть ' : 'Развернуть ') + name);
  }

  window.setSheetPlanning = (open, showDetail, showTripAction = false) => {
    if (open === planning && detail === showDetail && tripAction === showTripAction) return;
    if (open && !planning) homeExpanded = expanded;
    if (showDetail && !detail) plannerExpanded = planning ? expanded : true;
    expanded = !open ? homeExpanded : showDetail || !detail || plannerExpanded;
    planning = open;
    detail = showDetail;
    tripAction = showTripAction;
    labelHandle();
    measure();
  };

  window.setHomeSheetExpanded = open => {
    homeExpanded = open;
    if (!planning) { expanded = open; labelHandle(); measure(); }
  };

  const pointContent = new ResizeObserver(() => {
    if (!pointSheet) return;
    measure();
    phone.dispatchEvent(new Event('sheetsettled'));
  });
  window.setPointSheet = element => {
    if (element && !pointSheet) expandedBeforePoint = expanded;
    pointSheet = element;
    pointContent.disconnect();
    if (element) pointContent.observe(element.querySelector('.point-content'));
    expanded = element ? true : expandedBeforePoint;
    phone.classList.toggle('point-preview', Boolean(element));
    handle.setAttribute('aria-controls', element ? element.id : sheet.id);
    labelHandle();
    measure();
  };

  function measure() {
    cancelAnimationFrame(frame);
    frame = 0;
    clearPointer();
    if (pointSheet) {
      // 56px header and 34px safe area stay fixed while the fare details scroll.
      upper = Math.min(90 + pointSheet.querySelector('.point-content').offsetHeight, phone.clientHeight * .64);
      lower = Math.min(90, upper);
    } else {
      // Leave both summary rows visible above the fixed trip button.
      upper = detail ? Math.min(tripAction ? 474 : 426, phone.clientHeight * .64) : planning ? Math.min(436, phone.clientHeight * .64)
                       : Math.min(fullHeight, phone.clientHeight * .67);
      lower = Math.min(planning ? 88 : 170, upper);
    }
    window.daySheetContentScroll = !planning && upper < fullHeight;
    phone.style.setProperty('--map-inset', Math.max(0, lower - elasticRange) + 'px');
    draw(expanded ? upper : lower);
  }

  function snap(open, velocity = 0) {
    expanded = open;
    labelHandle();
    cancelAnimationFrame(frame);
    frame = 0;
    const target = open ? upper : lower;
    const offset = height - target;
    if (reducedMotion.matches || (Math.abs(offset) < .2 && Math.abs(velocity) < 5)) {
      draw(target);
      phone.dispatchEvent(new Event('sheetsettled'));
      return;
    }

    // Analytic damped spring, in seconds and CSS pixels. Release speed carries
    // into the first frame and elapsed time is independent of refresh rate.
    const decay = 18, frequency = 13;
    const amplitude = (velocity + decay * offset) / frequency;
    const start = performance.now();
    function advance(now) {
      const t = (now - start) / 1000;
      const envelope = Math.exp(-decay * t);
      if (envelope * (Math.abs(offset) + Math.abs(amplitude)) < .15 || reducedMotion.matches) {
        frame = 0;
        draw(target);
        phone.dispatchEvent(new Event('sheetsettled'));
        return;
      }
      const displacement = offset * Math.cos(frequency * t) + amplitude * Math.sin(frequency * t);
      draw(Math.min(upper + elasticRange, Math.max(lower - elasticRange, target + envelope * displacement)));
      frame = requestAnimationFrame(advance);
    }
    frame = requestAnimationFrame(advance);
  }

  function clearPointer() {
    const active = pointer;
    pointer = null;
    phone.classList.remove('is-dragging');
    if (active && active.surface.hasPointerCapture(active.id)) {
      active.surface.releasePointerCapture(active.id);
    }
  }

  function press(event) {
    if (!event.isPrimary || event.button !== 0 || pointer) return;
    const surface = event.currentTarget;
    let inDetails = false;
    if (surface === sheet) {
      const bounds = sheet.getBoundingClientRect();
      if (planning) {
        const localY = event.clientY - bounds.top;
        if (localY < 82) return; // The grip owns the title area. Leave the close button to Flutter.
        if (detail || window.plannerDetailsScrolled) return;
        inDetails = true;
      } else if (window.daySheetContentScroll || event.clientY >= bounds.bottom - footerHeight) return;
    }
    cancelAnimationFrame(frame);
    frame = 0;
    pointer = {
      id: event.pointerId, surface, startY: event.clientY, startX: event.clientX,
      startHeight: height, inDetails, dragging: false, samples: [[event.timeStamp, event.clientY]],
    };
    if (surface === handle) surface.setPointerCapture(event.pointerId);
  }

  function sample(event) {
    const samples = pointer.samples;
    samples.push([event.timeStamp, event.clientY]);
    while (samples.length > 1 && samples[0][0] < event.timeStamp - 100) samples.shift();
  }

  function move(event) {
    if (!pointer || event.pointerId !== pointer.id) return;
    const dy = event.clientY - pointer.startY;
    if (!pointer.dragging) {
      const dx = event.clientX - pointer.startX;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 4) return;
      if (Math.abs(dx) > Math.abs(dy) || (pointer.inDetails && dy < 0)) {
        clearPointer();
        snap(expanded);
        return;
      }
      pointer.dragging = true;
      pointer.surface.setPointerCapture(pointer.id);
      phone.classList.add('is-dragging');
    }
    sample(event);
    const raw = pointer.startHeight - dy;
    const limit = Math.max(lower, Math.min(upper, raw));
    const extra = raw - limit;
    const stretch = reducedMotion.matches ? 0 :
      Math.sign(extra) * elasticRange * (1 - Math.exp(-Math.abs(extra) / 85));
    draw(limit + stretch);
  }

  function release(event) {
    if (!pointer || event.pointerId !== pointer.id) return;
    const startedOnHandle = pointer.surface === handle;
    move(event);
    if (!pointer) return;
    const didDrag = pointer.dragging;
    const [time, y] = pointer.samples[0];
    const elapsed = event.timeStamp - time;
    const velocity = elapsed > 0 && elapsed <= 100
      ? Math.max(-1800, Math.min(1800, (y - event.clientY) * 1000 / elapsed)) : 0;
    clearPointer();
    if (!didDrag) {
      snap(startedOnHandle ? !expanded : expanded);
      return;
    }
    const midpoint = (upper + lower) / 2;
    const open = Math.abs(velocity) >= 600 ? velocity > 0 : height + velocity * .12 >= midpoint;
    snap(open, velocity);
  }

  function cancel(event) {
    if (!pointer || event.pointerId !== pointer.id) return;
    clearPointer();
    snap(expanded);
  }

  for (const surface of [handle, sheet]) surface.addEventListener('pointerdown', press, true);
  // Flutter can capture a touch on its own canvas. Observe the same pointer
  // above both surfaces, and leave taps and scrolling to their original target.
  window.addEventListener('pointermove', move, true);
  window.addEventListener('pointerup', release, true);
  window.addEventListener('pointercancel', cancel, true);
  phone.addEventListener('lostpointercapture', event => {
    if (pointer && event.target === pointer.surface) cancel(event);
  });
  // Mouse and touch taps are completed on pointerup. Keyboard and assistive
  // activation fire a click with no pointer gesture.
  handle.addEventListener('click', event => {
    if (event.detail === 0) snap(!expanded);
  });
  window.addEventListener('blur', () => {
    if (pointer) { clearPointer(); snap(expanded); }
  });

  measure();
  new ResizeObserver(measure).observe(phone);
})();
