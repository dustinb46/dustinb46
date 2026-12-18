// Federal milk marketing order areas as a map overlay, shared by the home
// map and /map. Off until someone ticks "Federal order areas" in the
// layers menu; the shapes load on first use.
//
// window.FMMO.attach(map, layersControl, noteEl) adds the overlay.
// window.FMMO.popupLine(group) gives the line for a plant popup.
(function () {
  'use strict';
  var NAMES = { 1: 'Northeast', 5: 'Appalachian', 6: 'Florida', 7: 'Southeast', 30: 'Upper Midwest',
    32: 'Central', 33: 'Mideast', 51: 'California', 124: 'Pacific Northwest', 126: 'Southwest', 131: 'Arizona' };

  function esc(s) {
    return String(s == null ? '' : s).replace(/[<>&"]/g, function (c) {
      return ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' })[c];
    });
  }

  function orderName(n) { return NAMES[n] ? NAMES[n] + ' (Order ' + n + ')' : ''; }

  function popupLine(g) {
    if (g.fmmo == null) return '';
    var txt = g.fmmo ? orderName(g.fmmo) + ' marketing area' : 'Outside all federal order areas';
    if (g.fmmoSplit) txt = 'Partly ' + txt + ' (' + g.fmmoSplit + ' is split by township)';
    var near = g.fmmoNear ? ' <span class="muted">Pin marks the town and sits near an area line, so check.</span>' : '';
    return '<p class="popup-fmmo">' + esc(txt) + '.' + near + '</p>';
  }

  function attach(map, control, noteEl) {
    if (typeof L === 'undefined' || !map || !control) return;
    var group = L.layerGroup();
    var loaded = false;
    var legend = L.control({ position: 'bottomleft' });
    legend.onAdd = function () {
      var div = L.DomUtil.create('div', 'fmmo-legend');
      div.innerHTML = '<strong>Federal order marketing areas</strong>' +
        Object.keys(NAMES).map(function (k) {
          return '<span class="fmmo-key" data-o="' + k + '"><i></i>' + k + ' ' + esc(NAMES[k]) + '</span>';
        }).join('') + '<span class="fmmo-key fmmo-none"><i></i>No order</span>';
      L.DomEvent.disableClickPropagation(div);
      return div;
    };

    function load() {
      if (loaded) return;
      loaded = true;
      fetch('/fmmo-areas.json?v=1').then(function (r) { return r.json(); }).then(function (fc) {
        var colors = {};
        L.geoJSON(fc, {
          interactive: true,
          style: function (f) {
            var p = f.properties;
            colors[p.order] = p.color;
            return p.kind === 'split'
              ? { color: p.color, weight: 1.5, dashArray: '4 4', fillColor: p.color, fillOpacity: 0.12 }
              : { color: p.color, weight: 1.2, fillColor: p.color, fillOpacity: 0.28 };
          },
          onEachFeature: function (f, layer) {
            var p = f.properties;
            var html = '<strong>Order ' + p.order + ': ' + esc(p.name) + '</strong><br>' +
              (p.kind === 'split'
                ? esc(p.county) + ' is split. Only ' + esc(p.part) + ' are in this marketing area.'
                : 'Federal milk marketing area') +
              '<br><span class="muted">Where a plant\'s milk pools is a separate question.</span>';
            layer.bindTooltip(html, { sticky: true });
          },
        }).addTo(group);
        // Colour the legend keys from the data so the two never disagree.
        var keys = document.querySelectorAll('.fmmo-key[data-o] i');
        Array.prototype.forEach.call(keys, function (i) {
          var o = i.parentNode.getAttribute('data-o');
          if (colors[o]) i.style.background = colors[o];
        });
        group.eachLayer(function (l) { if (l.bringToBack) l.bringToBack(); });
      }).catch(function () { loaded = false; });
    }

    control.addOverlay(group, 'Federal order areas');
    map.on('overlayadd', function (e) {
      if (e.layer !== group) return;
      load();
      legend.addTo(map);
      if (noteEl) noteEl.hidden = false;
    });
    map.on('overlayremove', function (e) {
      if (e.layer !== group) return;
      legend.remove();
      if (noteEl) noteEl.hidden = true;
    });
  }

  window.FMMO = { attach: attach, popupLine: popupLine, orderName: orderName };
})();
