// Stroke-order animation for the character pages (scripts/build-characters.mjs), no library.
// Without JavaScript the box shows the finished character, and the numbered steps below it stay.
// Chinese (Make Me a Hanzi): each stroke outline is revealed by a thick line drawn along its
// median, clipped to the outline. Kanji (KanjiVG): each stroke is a centre line, drawn as it goes.
(() => {
  const svg = document.querySelector('svg.anim');
  if (!svg || !svg.animate) return;
  const NS = 'http://www.w3.org/2000/svg';
  const hanzi = svg.classList.contains('hanzi');
  const strokes = [...document.querySelectorAll('svg.defs path[id^="s"]')];
  const medians = hanzi ? JSON.parse(document.getElementById('medians').textContent) : null;
  const base = svg.querySelector('g.d');
  const parent = base.parentNode;
  const button = document.querySelector('.replay');
  let layer = null;
  let timers = [];

  const el = (name, attrs) => {
    const node = document.createElementNS(NS, name);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
    return node;
  };

  function play() {
    timers.forEach(clearTimeout);
    timers = [];
    if (layer) layer.remove();
    button.hidden = true;
    button.textContent = 'Xem lại';
    base.setAttribute('class', 'ghost');
    layer = el('g', {});
    parent.appendChild(layer);
    let delay = 300;
    strokes.forEach((stroke, i) => {
      let line;
      if (hanzi) {
        const clip = el('clipPath', { id: `clip${i}` });
        clip.appendChild(el('use', { href: `#${stroke.id}` }));
        layer.appendChild(clip);
        const points = medians[i];
        line = el('path', {
          d: `M${points.map((p) => p.join(' ')).join('L')}`,
          fill: 'none',
          stroke: '#2E2C2A',
          'stroke-width': 200,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          'clip-path': `url(#clip${i})`,
        });
      } else {
        line = el('path', { d: stroke.getAttribute('d'), class: 'k', stroke: '#2E2C2A' });
      }
      layer.appendChild(line);
      const length = line.getTotalLength() + (hanzi ? 200 : 4);
      const duration = hanzi ? 250 + length * 0.55 : 250 + length * 9;
      line.style.strokeDasharray = `${length} ${length}`;
      line.animate([{ strokeDashoffset: length }, { strokeDashoffset: 0 }], {
        duration,
        delay,
        fill: 'both',
        easing: 'ease-in-out',
      });
      if (hanzi) {
        // A median line may not reach every corner of a wide stroke: fill the outline once drawn.
        timers.push(
          setTimeout(() => {
            line.replaceWith(el('use', { href: `#${stroke.id}`, fill: '#2E2C2A' }));
          }, delay + duration),
        );
      }
      delay += duration + 180;
    });
    timers.push(setTimeout(() => (button.hidden = false), delay));
  }

  button.addEventListener('click', play);
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    button.textContent = 'Xem hình động';
    button.hidden = false;
  } else {
    play();
  }
})();
