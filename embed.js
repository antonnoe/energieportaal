/**
 * embed.js — hoogte-melding aan de ouderpagina (Infofrankrijk.com)
 * Alleen actief als de tool in een iframe draait. De tool gaat pas zonder
 * eigen scroll draaien (html.ep-embed) nadat de ouderpagina de hoogte heeft
 * bevestigd; zonder luisterende ouder blijft alles zoals het was.
 *
 * Berichten naar de ouder:   {type:'if-iframe-height', height:N, tool:'energieportaal'}
 *                            {type:'if-iframe-scroll', y:N, align:'top'|'bottom'}
 * Bericht van de ouder:      {type:'if-iframe-ack'} (bevestiging) of {type:'if-iframe-query'}
 */
(function () {
  'use strict';
  if (window.parent === window) return;

  var root = document.documentElement;
  var acked = false, acted = false, last = -1, raf = 0;

  function content() {
    var nav = document.querySelector('.wizard-nav');
    var slide = document.querySelector('.slide.active');
    var h = nav ? nav.offsetHeight : 0;
    if (slide) {
      var max = 0;
      Array.prototype.forEach.call(slide.children, function (c) {
        max = Math.max(max, c.offsetTop + c.offsetHeight);
      });
      h += max;
    }
    return Math.ceil(h);
  }

  function send(force) {
    var h = content();
    if (!h || (h === last && !force)) return;
    last = h;
    try { window.parent.postMessage({ type: 'if-iframe-height', height: h, tool: 'energieportaal' }, '*'); } catch (e) {}
  }

  function schedule() {
    if (raf) return;
    raf = requestAnimationFrame(function () { raf = 0; send(false); });
  }

  window.addEventListener('message', function (e) {
    if (e.source !== window.parent || !e.data || typeof e.data !== 'object') return;
    if (e.data.type === 'if-iframe-ack') {
      if (!acked) { acked = true; root.classList.add('ep-embed'); }
      schedule();
    } else if (e.data.type === 'if-iframe-query') {
      send(true);
    }
  });

  ['pointerdown', 'keydown'].forEach(function (ev) {
    window.addEventListener(ev, function () { acted = true; }, { capture: true, passive: true });
  });

  window.epEmbed = {
    scroll: function (y, align) {
      if (!acked || !acted) return;
      try { window.parent.postMessage({ type: 'if-iframe-scroll', y: y, align: align || 'top' }, '*'); } catch (e) {}
    },
    scrollEnd: function (el) {
      if (!el) return;
      var r = el.getBoundingClientRect();
      this.scroll(Math.ceil(r.bottom + (window.pageYOffset || 0)), 'bottom');
    }
  };

  function start() {
    send(true);
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(schedule);
      var nav = document.querySelector('.wizard-nav');
      if (nav) ro.observe(nav);
      Array.prototype.forEach.call(document.querySelectorAll('.slide-content'), function (n) { ro.observe(n); });
    }
    window.addEventListener('resize', schedule);
    window.addEventListener('load', function () { send(true); });
    // De ouder kan later klaar zijn dan de tool: een paar keer opnieuw aanmelden.
    [300, 1000, 2500, 5000, 10000].forEach(function (t) {
      setTimeout(function () { if (!acked) send(true); }, t);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
})();
