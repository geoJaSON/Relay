(() => {
  'use strict';
  let nextId = 0;
  const watts = value => Math.round(value).toLocaleString('en-US') + ' W';
  const percent = value => Math.round(value) + '%';

  // An optional second result, reduced, shows the battery if only essentials
  // stay on after the given hour.
  globalThis.drawTimeline = function drawTimeline(container, plan, result, reduced = null) {
    const { points, duration, gaps, capacityWh, dailyWh, solarDailyWh, generatorHours, daylight } = result;
    const last = points.length - 1;
    if (!capacityWh && !dailyWh) {
      container.innerHTML = '<div class="relay-chart"><div class="rc-empty">Add a device or battery to see a power timeline.</div></div>';
      return;
    }
    const gradient = 'relay-charge-' + ++nextId;
    const clock = hours => {
      const t = Math.round(((+plan.start || 0) + hours) * 60);
      const h = Math.floor(t / 60) % 24;
      return 'Day ' + (Math.floor(t / 1440) + 1) + ' · ' + (h % 12 || 12) + ':' +
        String(t % 60).padStart(2, '0') + (h < 12 ? ' AM' : ' PM');
    };
    const x = t => +(t / duration * 1000).toFixed(3);
    const y = pct => +(200 - 2 * pct).toFixed(3);
    const level = (p, sun = p.solar) => capacityWh ? p.pct :
      p.load ? Math.min(100, (p.generator + sun) / p.load * 100) : null;

    // Without storage, show instantaneous coverage. Break the line at idle
    // periods and keep vertical steps at changes in load or generator output.
    let line = '', area = '', path = '', left = 0;
    function close() {
      if (!path) return;
      line += path;
      area += path + 'V200H' + left + 'Z';
      path = '';
    }
    for (let i = 0; i < last; i++) {
      const p = points[i], q = points[i+1];
      if (level(p) == null) { close(); continue; }
      if (!path) {
        left = x(p.t);
        path = 'M' + left + ',' + y(level(p));
      } else if (!capacityWh) path += 'V' + y(level(p));
      path += 'L' + x(q.t) + ',' + y(capacityWh ? level(q) : level(p, q.solar));
    }
    close();
    let dashed = '';
    if (reduced && capacityWh) for (const p of reduced.result.points) {
      if (p.t >= reduced.from) dashed += (dashed ? 'L' : 'M') + x(p.t) + ',' + y(p.pct);
    }

    let legend = '<span>' + (capacityWh ? 'Battery charge' : 'Load powered') + '</span>';
    if (dashed) legend += '<span class="rc-dash">With only essentials on</span>';
    let bands = '';
    function spans(label, color, intervals) {
      if (!intervals.length) return;
      legend += '<span style="--key:' + color + '">' + label + '</span>';
      for (const { start, end } of intervals) {
        const a = x(Math.max(start, 0)), b = x(Math.min(end, duration));
        if (b > a) bands += '<rect x="' + a + '" width="' + (b-a) + '" height="200" fill="' + color + '" fill-opacity=".20"/>';
      }
    }
    if (solarDailyWh) {
      const sunlight = [];
      const [rise, set] = daylight;
      for (let day = -(+plan.start || 0); day + rise < duration; day += 24) {
        if (day + set > 0) sunlight.push({ start: day + rise, end: day + set });
      }
      spans('Solar hours', '#ffbd43', sunlight);
    }
    if (generatorHours) {
      const running = [];
      for (let i = 0; i < last; i++) {
        if (!points[i].generator) continue;
        if (!i || !points[i-1].generator) running.push({ start: points[i].t });
        running[running.length-1].end = points[i+1].t;
      }
      spans('Generator on', '#38c89a', running);
    }
    spans('Power gap', '#ff697e', gaps);
    const axis = count => Array.from({length: count + 1}, (_, i) =>
      '<span>' + Math.round(duration * i / count) + 'h</span>').join('');
    const days = duration / 24;
    const ticks = days >= 4 && days <= 8 ? days : (days % 3 === 0 ? 6 : 8);
    container.innerHTML = `<div class="relay-chart">
      <div class="rc-legend">${legend}</div>
      <div class="rc-plot" tabindex="0" role="slider" aria-label="Inspect outage timeline"
        aria-valuemin="0" aria-valuemax="${duration*60}" aria-valuenow="0"
        aria-description="Use left or right to move one sample. Up or down moves an hour. Page Up or Page Down moves a day.">
        <svg aria-hidden="true" viewBox="0 0 1000 200" preserveAspectRatio="none">
          <defs><linearGradient id="${gradient}" x2="0" y2="1" gradientUnits="objectBoundingBox">
            <stop offset="0" stop-color="#275df5" stop-opacity=".22"/>
            <stop offset="1" stop-color="#275df5" stop-opacity=".025"/>
          </linearGradient></defs>
          ${bands}
          <path d="M0 0H1000M0 50H1000M0 100H1000M0 150H1000M0 200H1000" stroke="#d4ddeb" stroke-dasharray="4 4" vector-effect="non-scaling-stroke"/>
          <path d="${area}" fill="url(#${gradient})"/>
          <path d="${line}" fill="none" stroke="#275df5" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
          <path d="${dashed}" fill="none" stroke="#0b8a72" stroke-width="2.25" stroke-dasharray="6 5" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
        </svg>
        ${[100,75,50,25,0].map(n => '<span class="rc-y" style="top:' + (100-n) + '%">' + n + '%</span>').join('')}
        <div class="rc-x">${axis(ticks)}</div><div class="rc-x rc-mobile">${axis(3)}</div>
        <div class="rc-cursor" hidden><i></i></div>
        <div class="rc-tooltip" hidden></div>
      </div></div>`;

    const plot = container.querySelector('.rc-plot'), cursor = plot.querySelector('.rc-cursor');
    const dot = cursor.firstElementChild, tip = plot.querySelector('.rc-tooltip');
    let index = 0;
    function inspect(i) {
      if (i === index && !tip.hidden) return;
      index = i;
      const p = points[i], value = level(p), position = p.t / duration * 100;
      const gap = gaps.find(g => g.start <= p.t && (p.t < g.end || (i === last && g.end === duration)));
      const rows = [['Device load', watts(p.load)]];
      if (capacityWh) rows.unshift(['Battery', percent(value)]);
      else rows.unshift(['Load powered', value == null ? 'Idle' : percent(value)]);
      if (dashed && p.t >= reduced.from) {
        rows.splice(1, 0, ['Essentials only', percent(reduced.result.points[nearest(p.t, reduced.result.points)].pct)]);
      }
      if (result.solarW) rows.push(['Solar', watts(p.solar)]);
      if (result.generatorW) rows.push(['Generator limit', watts(p.generator)]);
      if (gap) rows.push(['Shortfall', p.missing < 0.5 ? '&lt;1 W' : watts(p.missing)]);
      const detail = gap ? (gap.end === duration ? 'Gap through end of plan' : 'Gap until ' + clock(gap.end)) : '';
      tip.innerHTML = '<b>' + clock(p.t) + '</b>' + rows.map(([label,val]) =>
        '<div><span>' + label + '</span> ' + val + '</div>').join('') +
        (detail ? '<div class="rc-short">' + detail + '</div>' : '');
      plot.setAttribute('aria-valuenow', Math.round(60 * p.t));
      plot.setAttribute('aria-valuetext', [clock(p.t), ...rows.map(r => r.join(' ')), detail].filter(Boolean).join(', ').replace('&lt;', 'under '));
      tip.hidden = cursor.hidden = false;
      cursor.style.left = position + '%';
      dot.hidden = value == null;
      dot.style.top = (100 - value) + '%';
      const width = plot.clientWidth, w = tip.offsetWidth, px = width * position / 100;
      tip.style.left = Math.max(0, Math.min(width - w, position > 50 ? px-w-14 : px+14)) + 'px';
    }
    function nearest(t, list = points) {
      let lo = 0, hi = list.length - 1;
      while (hi - lo > 1) {
        const mid = (lo + hi) >> 1;
        if (list[mid].t < t) lo = mid;
        else hi = mid;
      }
      return t - list[lo].t < list[hi].t - t ? lo : hi;
    }
    function hide() { cursor.hidden = tip.hidden = true; }
    function point(e) {
      const box = plot.getBoundingClientRect();
      inspect(nearest((e.clientX - box.left) / box.width * duration));
    }
    plot.onpointerdown = e => {
      plot.focus({preventScroll: true});
      point(e);
    };
    plot.onpointermove = point;
    plot.onpointerleave = e => { if (e.pointerType !== 'touch') hide(); };
    plot.onblur = plot.onpointercancel = hide;
    plot.onfocus = () => inspect(index);
    plot.onkeydown = event => {
      const t = points[index].t;
      const move = {ArrowLeft:index-1, ArrowRight:index+1, Home:0, End:last,
        ArrowDown:nearest(t-1), ArrowUp:nearest(t+1), PageDown:nearest(t-24), PageUp:nearest(t+24)};
      if (event.key === 'Escape') return hide();
      if (!Object.hasOwn(move, event.key)) return;
      event.preventDefault();
      inspect(Math.max(0, Math.min(last, move[event.key])));
    };
  };
})();
