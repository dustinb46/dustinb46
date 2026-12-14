// Home page map: every plant as a pin, with the search box built in.
//
// A search lights up the matching plants on the map (orange rings), zooms
// to them and lists them beside the map. Each pin's popup links to Google
// Maps: straight to satellite view when the pin came from a street address,
// or a Google search for the plant when we only know its town.
(function () {
  'use strict';
  var el = document.getElementById('plant-map');
  if (!el || typeof L === 'undefined') return;

  var US_VIEW = { center: [39.5, -98.35], zoom: 4 };
  var LIST_MAX = 25;
  var KIND_NAMES = { btu: 'bulk tank unit', receiving: 'receiving station', transfer: 'transfer station' };

  var form = document.getElementById('map-search');
  var input = document.getElementById('map-search-q');
  var clearBtn = document.getElementById('map-search-clear');
  var resultsEl = document.getElementById('map-results');

  var map = L.map(el, { scrollWheelZoom: false }).setView(US_VIEW.center, US_VIEW.zoom);
  // Scroll-wheel zoom only once someone clicks into the map, so the page
  // still scrolls past it.
  map.once('focus', function () { map.scrollWheelZoom.enable(); });
  map.on('click', function () { map.scrollWheelZoom.enable(); });

  var street = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors', maxZoom: 19,
  });
  var satellite = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    { attribution: 'Imagery &copy; Esri, Maxar, Earthstar Geographics', maxZoom: 19 }
  );
  street.addTo(map);

  var plantsLayer = L.markerClusterGroup({ chunkedLoading: true, maxClusterRadius: 50 });
  var supplyLayer = L.markerClusterGroup({ chunkedLoading: true, maxClusterRadius: 50 });
  var hitsLayer = L.featureGroup();
  var groups = [];
  var byCode = Object.create(null);
  var loaded = false;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[<>&"]/g, function (c) {
      return ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c];
    });
  }

  function placeLine(g) { return [g.city, g.state].filter(Boolean).join(', '); }

  function mapsLinkHtml(g) {
    if (!g.gmaps) return '';
    if (g.addr) {
      return '<p class="popup-maps"><a href="' + esc(g.gmaps) + '" target="_blank" rel="noopener noreferrer">' +
        'Satellite view in Google Maps</a></p>';
    }
    return '<p class="popup-maps"><a href="' + esc(g.gmaps) + '" target="_blank" rel="noopener noreferrer">' +
      'Find it on Google Maps</a><br><span class="muted">This pin marks the town, not the building.</span></p>';
  }

  function popupHtml(g) {
    var codes = g.codes || [];
    var head = '<strong>' + esc(g.name) + '</strong><br><span class="muted">' + esc(placeLine(g)) + '</span>';
    var count = codes.length > 1 ? ' <em class="muted">(' + codes.length + ' codes)</em>' : '';
    var list = '<ul class="popup-list">' + codes.map(function (c) {
      var tag = c.category || KIND_NAMES[c.kind] || '';
      return '<li><a href="/plant/' + encodeURIComponent(c.plant_code) + '"><code>' +
        esc(c.plant_code) + '</code></a>' + (tag ? ' <em class="muted">· ' + esc(tag) + '</em>' : '') + '</li>';
    }).join('') + '</ul>';
    return head + count + list + mapsLinkHtml(g);
  }

  // ---------- search ----------

  function setUrl(q) {
    if (!window.history || !history.replaceState) return;
    var url = q ? '/?q=' + encodeURIComponent(q) + '#map' : '/';
    history.replaceState(null, '', url);
  }

  function clearHits() {
    hitsLayer.clearLayers();
    groups.forEach(function (g) { g.hit = null; });
  }

  function resetSearch() {
    clearHits();
    resultsEl.hidden = true;
    resultsEl.innerHTML = '';
    clearBtn.hidden = true;
    input.value = '';
    setUrl('');
    if (map.hasLayer(satellite)) { map.removeLayer(satellite); street.addTo(map); }
    map.setView(US_VIEW.center, US_VIEW.zoom);
  }

  function focusGroup(g) {
    if (!g || !g.hit) return;
    var zoom = g.addr ? 17 : 12;
    map.setView([g.lat, g.lon], Math.max(map.getZoom(), zoom));
    g.hit.openPopup();
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  // Fallback when the search endpoint can't be reached: match names, towns,
  // states, operators and codes in the pins already loaded.
  function localSearch(q) {
    var words = q.toLowerCase().split(/\s+/).filter(Boolean);
    var results = [];
    groups.forEach(function (g) {
      var hay = [g.name, g.city, g.state, g.parent].concat(
        (g.codes || []).map(function (c) { return c.plant_code; })).join(' ').toLowerCase();
      var ok = words.every(function (w) { return hay.indexOf(w) !== -1; });
      if (ok) {
        results.push({ plant_code: g.codes[0].plant_code, name: g.name, city: g.city,
                       state: g.state, has_pin: true });
      }
    });
    return { q: q, count: results.length, truncated: false, brands: [], results: results };
  }

  function show(data) {
    clearHits();
    var hitGroups = [];
    var noPin = [];
    (data.results || []).forEach(function (r) {
      var g = byCode[r.plant_code];
      if (!g) { noPin.push(r); return; }
      if (g.hit) return;
      g.hit = L.circleMarker([g.lat, g.lon], {
        radius: 11, weight: 3, color: '#c2541b', fillColor: '#e3b94e', fillOpacity: 0.85,
      }).bindPopup(popupHtml(g));
      hitsLayer.addLayer(g.hit);
      hitGroups.push(g);
    });

    var q = data.q;
    var html = '';
    var total = hitGroups.length + noPin.length;
    if (!total) {
      html = '<p class="map-results-head">No plants match <strong>' + esc(q) + '</strong>. ' +
        'Try a plant code, a town or an operator, or <a href="/search?q=' + encodeURIComponent(q) +
        '">run the full search</a>.</p>';
    } else {
      html = '<p class="map-results-head"><strong>' + total + (data.truncated ? '+' : '') + '</strong> ' +
        (total === 1 ? 'match' : 'matches') + ' for <strong>' + esc(q) + '</strong>' +
        (hitGroups.length && noPin.length ? ', ' + hitGroups.length + ' on the map' : '') + '.</p>';
      if (data.brands && data.brands.length) {
        html += '<p class="muted map-results-brands">Includes plants that make ' +
          data.brands.slice(0, 3).map(function (b) { return esc(b.name); }).join(', ') + '.</p>';
      }
      html += '<ol class="map-results-list">';
      hitGroups.slice(0, LIST_MAX).forEach(function (g, i) {
        html += '<li><button type="button" data-hit="' + i + '"><span class="r-name">' + esc(g.name) +
          '</span><span class="r-place">' + esc(placeLine(g)) + '</span></button>' +
          (g.gmaps ? '<a class="r-sat" href="' + esc(g.gmaps) + '" target="_blank" rel="noopener noreferrer">' +
            (g.addr ? 'Satellite' : 'Google Maps') + '</a>' : '') + '</li>';
      });
      noPin.slice(0, Math.max(0, LIST_MAX - hitGroups.length)).forEach(function (r) {
        html += '<li class="r-nopin"><a href="/plant/' + encodeURIComponent(r.plant_code) + '">' +
          '<span class="r-name">' + esc(r.name) + '</span><span class="r-place">' +
          esc([r.city, r.state].filter(Boolean).join(', ')) + ' · no map pin yet</span></a></li>';
      });
      html += '</ol>';
      if (total > LIST_MAX || data.truncated) {
        html += '<p class="muted">Showing the first ' + LIST_MAX + '. <a href="/search?q=' +
          encodeURIComponent(q) + '">See them all on the search page</a>.</p>';
      }
    }
    resultsEl.innerHTML = html;
    resultsEl.hidden = false;
    clearBtn.hidden = false;

    Array.prototype.forEach.call(resultsEl.querySelectorAll('button[data-hit]'), function (b) {
      b.addEventListener('click', function () { focusGroup(hitGroups[+b.getAttribute('data-hit')]); });
    });

    if (!hitGroups.length) return;
    if (hitGroups.length === 1) {
      var g = hitGroups[0];
      // One plant with a street-address pin: show it from above right here.
      if (g.addr && !map.hasLayer(satellite)) { map.removeLayer(street); satellite.addTo(map); }
      map.setView([g.lat, g.lon], g.addr ? 17 : 12);
      g.hit.openPopup();
    } else {
      map.fitBounds(hitsLayer.getBounds(), { padding: [30, 30], maxZoom: 12 });
    }
  }

  function runSearch(q) {
    q = (q || '').trim();
    if (!q) { resetSearch(); return; }
    setUrl(q);
    if (!loaded) {
      // Pins are still loading; the load handler runs the box's search.
      resultsEl.hidden = false;
      resultsEl.innerHTML = '<p class="muted">Loading the map…</p>';
      return;
    }
    resultsEl.hidden = false;
    resultsEl.innerHTML = '<p class="muted">Searching…</p>';
    fetch('/api/map-search.json?q=' + encodeURIComponent(q))
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(show)
      .catch(function () { show(localSearch(q)); });
  }

  // ---------- load ----------

  fetch('/api/plants/geo.json')
    .then(function (r) { return r.json(); })
    .then(function (data) {
      groups = data.plants || [];
      groups.forEach(function (g) {
        var m = L.marker([g.lat, g.lon], { title: g.name });
        m.bindPopup(popupHtml(g));
        (g.kind === 'supply' ? supplyLayer : plantsLayer).addLayer(m);
        (g.codes || []).forEach(function (c) { byCode[c.plant_code] = g; });
      });
      map.addLayer(plantsLayer);
      hitsLayer.addTo(map);
      L.control.layers({ 'Street': street, 'Satellite': satellite },
        { 'Plants': plantsLayer, 'Milk supply listings': supplyLayer },
        { collapsed: false, position: 'topright' }).addTo(map);
      loaded = true;
      if (!groups.length) {
        el.insertAdjacentHTML('beforeend', '<div class="map-empty">No plants geocoded yet.</div>');
      }
      if (input && input.value.trim()) runSearch(input.value);
    })
    .catch(function (e) {
      el.insertAdjacentHTML('beforeend',
        '<div class="map-empty">Map couldn\'t load: ' + esc(e && e.message || e) + '</div>');
    });

  if (form) {
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      input.blur();
      runSearch(input.value);
    });
  }
  if (clearBtn) clearBtn.addEventListener('click', resetSearch);
})();
