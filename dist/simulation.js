/* Outage model. Time is in hours since the outage began. Power is W and energy
 * is Wh. Generators and solar wired to the home serve demand directly. Panels
 * that plug into a battery share its solar input and output limits. Conversion
 * losses apply on battery discharge only. Batteries also use a constant standby
 * draw while there are loads to run. */
(() => {
  'use strict';
  const TOL = 1e-9;
  const CLOUDY = 0.25; // Share of normal solar output on a heavily overcast day.
  const clamp = (n, max) => Math.min(max, Math.max(0, n));
  const number = (n, fallback = 0) =>
    n == null || !Number.isFinite(+n) ? fallback : Math.max(0, +n);
  const active = item => item.enabled !== false;
  const rounded = n => Math.round(n * 1e9) / 1e9;
  const sum = (list, value) => list.reduce((total, item) => total + value(item), 0);

  // Daily run times, clipped to the outage. A window from the previous day may
  // still be active when the outage starts. A fuel hour is consumed for each
  // hour a generator is scheduled to run.
  function windows(clock, hours, start, duration, fuel = duration) {
    const list = [];
    for (let t = number(clock) % 24 - start - 24; t < duration && fuel > 0; t += 24) {
      const a = Math.max(0, t);
      const b = Math.min(duration, t + hours, a + fuel);
      if (b <= a) continue;
      const last = list[list.length - 1];
      if (last && a - last[1] < TOL) last[1] = b;
      else list.push([a, b]);
      fuel -= b - a;
    }
    return list;
  }
  const outage = plan => ({
    duration: 24 * Math.max(1, Math.min(14, Math.round(number(plan.days, 1)))),
    start: number(plan.start) % 24
  });

  // When a device may draw power. Use that is spread out can happen any time.
  function runTimes(plan, device) {
    const {duration, start} = outage(plan);
    const hours = Math.min(24, number(device.hours, 24));
    return device.start == null || hours === 24 ? [[0, duration]]
      : windows(device.start, hours, start, duration);
  }

  const powerBankWh = bank => number(bank.mah) * number(bank.volts) / 1000;
  // A USB-C supply has to negotiate the device's minimum port rating even
  // when its actual draw is much lower.
  const fitsPort = (d, watts) => d.item.usb && watts >= Math.max(d.watts, number(d.item.usbMin));

  // Energy totals can hide a device that is too powerful to run. Spread over a
  // day, an 800 W pump averages 33 W. Compare full running watts with the
  // largest single source, since one device can't draw from two at once.
  function findBlocked(devices, batteries, generators) {
    const stations = batteries.length ? batteries.filter(b => !b.bank) : generators;
    const unitW = Math.max(0, ...stations.map(s => s.watts));
    const portW = Math.max(0, ...batteries.filter(b => b.bank).map(b => b.watts));
    const blocked = [];
    if (unitW || portW) for (const d of devices) {
      if (d.watts <= unitW || fitsPort(d, portW)) continue;
      const able = generators.filter(g => g.watts >= d.watts);
      const powered = d.runs.every(([a, b]) =>
        able.some(g => g.runs.some(r => r[0] <= a + TOL && r[1] >= b - TOL)));
      if (!powered) {
        const usbOnly = portW && !stations.length;
        const reason = usbOnly && !d.item.usb ? 'connector'
          : usbOnly && d.item.usbMin > portW ? 'pd'
          : able.length ? 'generator' : 'size';
        blocked.push({item: d.item, watts: d.watts, unitW: usbOnly ? portW : unitW, reason});
      }
    }
    return blocked;
  }

  // Worst moments for running and starting power, with every device that may be
  // on at full power. One motor is assumed to start at a time.
  function findPeaks(devices, batteries, generators) {
    const on = (x, t) => x.runs.some(([a, b]) => a <= t + TOL && b > t + TOL);
    const times = new Set([0]);
    for (const d of devices) for (const [a] of d.runs) times.add(a);
    for (const g of generators) for (const [, b] of g.runs) times.add(b);
    let peakW = 0, overlap = null, starting = null;
    for (const t of times) {
      const live = devices.filter(d => on(d, t));
      const units = [...batteries, ...generators.filter(g => on(g, t))];
      const needW = sum(live, d => d.watts * d.qty);
      peakW = Math.max(peakW, needW);
      if (!units.length || !live.length) continue;
      const limitW = sum(units, u => u.watts);
      if (needW > limitW + TOL && (!overlap || needW - limitW > overlap.needW - overlap.limitW)) overlap = {needW, limitW};
      // Starting power is only compared when every source lists a rating.
      if (!units.every(u => u.surge)) continue;
      for (const d of live) {
        const able = units.filter(u => u.watts >= d.watts);
        const alone = Math.max(0, ...able.map(u => u.surge));
        const all = sum(units, u => u.surge), total = needW + d.surge - d.watts;
        if (d.surge <= d.watts || (d.surge <= alone + TOL && total <= all + TOL)) continue;
        const single = d.surge > alone + TOL;
        const found = {item: d.item, single, needW: single ? d.surge : total, limitW: single ? alone : all};
        if (!starting || found.needW - found.limitW > starting.needW - starting.limitW) starting = found;
      }
    }
    return {peakW, overlap, starting};
  }

  // Set detail to false to skip chart samples and peak checks. The energy
  // results are the same. Devices not marked essential stop at the cutoff.
  function simulate(plan, {detail = true, cutoff = Infinity} = {}) {
    const {duration, start} = outage(plan);
    const efficiency = Math.min(100, Math.max(1, number(plan.efficiency, 90))) / 100;
    const events = [];
    const points = [], gaps = [], recharges = [];
    let dailyWh = 0, demandWh = 0;
    let capacityWh = 0, initialWh = 0, outputW = 0, solarInputW = 0, acInputW = 0, standbyW = 0;
    let solarW = 0, pluggedW = 0, generatorW = 0, generatorHours = 0;
    const generators = [], excludedBanks = [];
    let batteries = [];

    for (const s of (plan.sources || []).filter(active)) {
      const watts = number(s.watts), surge = s.surge ? Math.max(watts, number(s.surge)) : 0;
      if (s.type === 'powerbank' && powerBankWh(s) > 0) {
        batteries.push({watts, surge: watts, bank: s});
      } else if (s.type === 'battery' && number(s.wh) > 0) {
        capacityWh += +s.wh;
        initialWh += s.wh * Math.min(100, number(s.charge, 100)) / 100;
        outputW += watts;
        solarInputW += number(s.input, watts);
        acInputW += number(s.acInput, number(s.input, watts));
        standbyW += number(s.standby);
        batteries.push({watts, surge});
      } else if (s.type === 'solar') {
        solarW += watts;
        if (s.plug) pluggedW += watts;
      } else if (s.type === 'generator') {
        generatorW += watts;
        const runs = watts ? windows(s.start, Math.min(24, number(s.hours, 24)), start, duration, number(s.fuel, duration)) : [];
        for (const [a, b] of runs) {
          events.push([a, 0, watts], [b, 0, -watts]);
          generatorHours += b - a;
        }
        generators.push({watts, surge, runs});
      }
    }

    const requested = (plan.devices || []).filter(active).map(item => {
      const watts = number(item.watts);
      return {item, watts, qty: number(item.qty, 1), hours: Math.min(24, number(item.hours, 24)),
        surge: Math.max(watts, number(item.surge)), runs: runTimes(plan, item)};
    }).filter(d => d.watts * d.qty * d.hours > 0);
    let blocked = findBlocked(requested, batteries, generators);
    let devices = requested.filter(d => !blocked.some(b => b.item === d.item));
    // The model pools storage. Keep a USB-only bank out of that pool if
    // sharing it would extend the runtime of an incompatible load.
    batteries = batteries.filter(({bank, watts}) => {
      if (!bank || devices.every(d => fitsPort(d, watts))) return true;
      excludedBanks.push(bank);
      return false;
    });
    for (const {bank, watts} of batteries) {
      if (!bank) continue;
      const wh = powerBankWh(bank);
      capacityWh += wh;
      initialWh += wh * Math.min(100, number(bank.charge, 100)) / 100;
      outputW += watts;
    }
    if (excludedBanks.length) {
      blocked = findBlocked(requested, batteries, generators);
      devices = requested.filter(d => !blocked.some(b => b.item === d.item));
    }
    for (const d of devices) {
      const spread = d.item.start == null || d.hours === 24;
      const watts = d.watts * d.qty * (spread ? d.hours / 24 : 1);
      const stop = d.item.essential ? Infinity : cutoff;
      dailyWh += d.watts * d.qty * d.hours;
      for (const [a, end] of d.runs) {
        const b = Math.min(end, stop);
        if (b <= a) continue;
        events.push([a, watts, 0], [b, -watts, 0]);
        demandWh += watts * (b - a);
      }
    }
    const peaks = detail ? findPeaks(devices, batteries, generators) : {};
    const standby = dailyWh ? standbyW : 0;

    // Solar output follows a half sine from sunrise to sunset. Its integral is
    // exactly the array's nameplate × peak sun hours × 80% (system derating) per
    // day. The first daylight periods of the outage may be overcast.
    const sunrise = Math.min(24, number(plan.sunrise, 6)), sunset = Math.min(24, number(plan.sunset, 18));
    const dayLength = Math.max(1 / 12, sunset - sunrise), noon = sunrise + dayLength / 2;
    const k = Math.PI / dayLength;
    // Panels that plug in make nothing without a battery that accepts solar.
    const strandedW = solarInputW ? 0 : pluggedW, panelsW = solarW - strandedW;
    const plugged = panelsW ? (pluggedW - strandedW) / panelsW : 0;
    const solarDailyWh = sunset > sunrise ? panelsW * Math.min(8, number(plan.sun)) * 0.8 : 0;
    const amplitude = solarDailyWh * k / 2;
    const cloudyDays = Math.round(number(plan.cloudy));
    const clearFrom = (start < sunset ? 0 : 1) + cloudyDays;
    const peakSolar = t => amplitude * (Math.floor((t + start) / 24) < clearFrom && cloudyDays ? CLOUDY : 1);
    // Panel output, and the parts of it that reach the home and the batteries.
    function panels(t) {
      const x = (t + start) % 24;
      return x <= sunrise || x >= sunset ? 0 : peakSolar(t) * Math.sin(k * (x - sunrise));
    }
    const wired = output => output * (1 - plugged);
    const viaBattery = output => Math.min(output * plugged, solarInputW);
    // The same as energy, for an interval on one side of the input limit.
    function harvest(a, b) {
      const middle = panels((a + b) / 2), all = middle * 2 / k * Math.sin(k * (b - a) / 2);
      const home = wired(all);
      const battery = middle * plugged > solarInputW ? solarInputW * (b - a) : all - home;
      return {home, battery, lost: all - home - battery};
    }

    // Include a regular chart grid and the times when the daylight curve
    // changes direction. Additional events below resolve sub-grid changes.
    events.push([0, 0, 0], [duration, 0, 0]);
    if (detail) for (let i = 1; i < duration * 12; i++) events.push([i / 12, 0, 0]);
    if (amplitude) for (let day = -start; day < duration; day += 24) {
      for (const turn of [0, sunrise, noon, sunset]) {
        if (day + turn > 0 && day + turn < duration) events.push([day + turn, 0, 0]);
      }
    }
    events.sort((a, b) => a[0] - b[0]);

    let wh = initialWh, load = 0, generator = 0;
    let chargedWh = 0, unservedWh = 0, downtime = 0;
    let solarWh = 0, clippedWh = 0, solarUsedWh = 0, generatorUsedWh = 0, generatedWh = 0;
    let standbyWh = 0, lossWh = 0;
    let overloadHours = 0, maxDeficitW = 0;
    let firstEmpty = capacityWh && !wh ? 0 : null;
    let virtualWh = initialWh, extraWh = 0;
    let swapWh = initialWh;
    const refills = {count: 0, times: []};
    const pct = energy => capacityWh ? 100 * energy / capacityWh : 0;

    function addPoint(t, canDischarge) {
      if (!detail) return;
      const output = panels(t), home = wired(output), battery = viaBattery(output);
      points.push({
        t, wh, pct: pct(wh), load, solar: home + battery, generator,
        missing: Math.max(0, load - home - generator - (canDischarge ? outputW : Math.min(outputW, battery)))
      });
    }

    function gap(a, b, missing, overload) {
      const reason = !capacityWh ? 'supply' : overload ? 'overload' : 'empty';
      const last = gaps[gaps.length - 1];
      if (last && Math.abs(last.end - a) < TOL) {
        last.end = b;
        last.unservedWh += missing;
        if (overload && capacityWh) last.reason = 'overload';
      } else gaps.push({start: a, end: b, unservedWh: missing, reason});
      unservedWh += missing;
      downtime += b - a;
    }

    // A brief dip, such as a device switching on in weak sun, doesn't end a
    // charging window. A pause over half an hour or a power gap does.
    function recharge(a, b, energy) {
      const last = recharges[recharges.length - 1], lastGap = gaps[gaps.length - 1];
      if (last && a - last.end < 0.5 && last.to - pct(wh) < 1 && !(lastGap && lastGap.end > last.end + TOL)) {
        last.end = b;
        last.wh += energy;
        last.to = pct(wh + energy);
      } else {
        recharges.push({start: a, end: b, wh: energy, from: pct(wh), to: pct(wh + energy)});
      }
      chargedWh += energy;
    }

    // The most that batteries can take in. Solar and generators charge through
    // separate inputs. Loads can use either, which leaves the other to charge.
    const intake = (dt, pv) => Math.min(solarInputW * dt, pv) + Math.min(acInputW, generator) * dt;

    // Wired solar and generators serve loads first. Batteries carry the rest up
    // to their output limit, using power from their own panels before any stored
    // energy. Load above that limit is over. Net is what is left for charging,
    // or if negative, what has to come from storage.
    function balance(a, b) {
      const dt = b - a, {home, battery, lost} = harvest(a, b);
      const rest = (load - generator) * dt - home;
      const carried = Math.min(rest, outputW * dt);
      return {dt, pv: home + battery, lost, over: rest - carried, net: battery - carried};
    }

    // Change in stored energy while nothing fills or empties. Standby is drawn
    // from the battery side.
    const flow = ({dt, pv, net}) =>
      (net >= 0 ? Math.min(net, intake(dt, pv)) : net / efficiency) - standby * dt;

    // Over each segment the signs of net power and the binding power limits
    // are fixed. Split at the exact battery saturation time if it falls inside.
    function segment(a, b) {
      const whole = balance(a, b), {dt, pv, net} = whole;
      const change = flow(whole);
      const overload = whole.over > TOL * dt;
      if (overload) {
        overloadHours += dt;
        maxDeficitW = Math.max(maxDeficitW, load - generator - outputW - wired(Math.min(panels(a), panels(b))));
      }
      // Allow a second, virtual battery balance to go negative. Its lowest
      // point gives the smallest additional full battery that would prevent
      // energy shortages, provided the inverter is powerful enough.
      virtualWh = Math.min(capacityWh, virtualWh + change);
      extraWh = Math.max(extraWh, -virtualWh);
      solarWh += pv;
      clippedWh += whole.lost;
      generatedWh += generator * dt;

      function timeToMove(amount) {
        if (!amount) return a;
        if (!pv) return a + dt * (amount / Math.abs(change));
        let low = a, high = b;
        for (let i = 0; i < 40; i++) {
          const m = (low + high) / 2;
          if (Math.abs(flow(balance(a, m))) < amount) low = m;
          else high = m;
        }
        return (low + high) / 2;
      }

      // Separate what-if: replace an empty battery only when further discharge
      // is needed. Solar and generator charging still stop at the original
      // capacity. Count swaps arithmetically and solve only the first eight.
      if (capacityWh && !overloadHours) {
        let next = swapWh + change;
        const tolerance = Math.min(capacityWh * 1e-3, Math.max(TOL, capacityWh * 1e-12));
        if (next < -tolerance) {
          const count = Math.ceil((-next - tolerance) / capacityWh);
          for (let i = 0; i < count && refills.times.length < 8; i++) {
            refills.times.push(timeToMove(swapWh + i * capacityWh));
          }
          refills.count += count;
          next += count * capacityWh;
        }
        swapWh = clamp(next, capacityWh);
      }

      const room = change > 0 ? capacityWh - wh : wh;
      const split = room > TOL && Math.abs(change) > room + TOL ? timeToMove(room) : b;

      function account(left, right, delta) {
        const part = balance(left, right), {dt: elapsed, pv: sunshine, over} = part;
        const canDischarge = wh > 0;
        addPoint(left, canDischarge);
        const stored = Math.max(0, delta);
        const own = capacityWh ? standby * elapsed : 0;
        // Surplus power charges the battery and covers its standby draw. The
        // battery supplies the rest. An empty battery shuts off instead.
        const taken = Math.min(Math.max(0, part.net), intake(elapsed, sunshine), stored + own);
        const delivered = canDischarge ? Math.max(0, taken - own - delta) * efficiency : 0;
        standbyWh += canDischarge || stored ? own : taken;
        lossWh += delivered / efficiency - delivered;
        // The solar array serves load and charging first. Scheduled generator
        // output beyond actual demand and charging is unused potential.
        const within = load * elapsed - over;
        const usedSolar = Math.min(sunshine, within + Math.min(taken, solarInputW * elapsed));
        solarUsedWh += usedSolar;
        generatorUsedWh += Math.min(generator * elapsed, Math.max(0, within + taken - usedSolar));
        if (stored > 0) recharge(left, right, stored);
        if (overload || (!canDischarge && net < -TOL * dt)) {
          const unmet = over + Math.max(0, -part.net - delivered);
          if (unmet > 0) gap(left, right, unmet, overload);
        }
        wh = clamp(wh + delta, capacityWh);
        if (wh < TOL) wh = 0;
        else if (capacityWh - wh < TOL) wh = capacityWh;
        if (capacityWh && wh === 0 && firstEmpty === null) firstEmpty = right;
        if (right === duration) addPoint(right, canDischarge);
      }
      account(a, split, clamp(wh + change, capacityWh) - wh);
      if (split < b) account(split, b, 0);
    }

    for (let i = 0; i + 1 < events.length; i++) {
      const [a, dLoad, dGen] = events[i];
      load = Math.max(0, load + dLoad);
      generator = Math.max(0, generator + dGen);
      const b = events[i + 1][0];
      if (b <= a + TOL) continue;
      const pa = panels(a), pb = panels(b);
      const cuts = [a, b];
      // Crossings change the active constraint, e.g. the instant sunlight
      // first exceeds demand or reaches the battery's charge limit.
      if (pa !== pb) {
        const deficit = load - generator, ac = Math.min(acInputW, generator);
        const peak = peakSolar((a + b) / 2);
        // Find the panel output that gives each level of usable solar. Above
        // the input limit, only wired panels still add to it.
        const limit = plugged ? solarInputW / plugged : Infinity;
        const output = usable => usable <= limit ? usable : (usable - solarInputW) / (1 - plugged);
        const levels = [deficit, deficit + standby, standby - ac, solarInputW, deficit + solarInputW + ac,
          load, load + Math.min(standby, solarInputW), load + solarInputW].map(output);
        levels.push(limit, (deficit - outputW) / (1 - plugged));
        if (plugged) for (const w of [outputW, outputW + standby, outputW + standby + generator]) levels.push(w / plugged);
        const dawn = Math.floor(((a + b) / 2 + start) / 24) * 24 + sunrise - start;
        for (const level of levels) {
          if (!(level > Math.min(pa, pb) && level < Math.max(pa, pb))) continue;
          const rise = Math.asin(level / peak) / k;
          cuts.push(dawn + (pa < pb ? rise : dayLength - rise));
        }
        cuts.sort((x, y) => x - y);
      }
      for (let j = 1; j < cuts.length; j++) {
        if (cuts[j] - cuts[j - 1] > TOL) segment(cuts[j - 1], cuts[j]);
      }
    }

    unservedWh = clamp(unservedWh, demandWh);
    const servedWh = demandWh - unservedWh;
    return {
      duration, dailyWh, avgW: dailyWh / 24, capacityWh, usableWh: capacityWh * efficiency,
      initialWh, endWh: rounded(wh), outputW, solarInputW, acInputW, standbyW, solarW, strandedW, generatorW,
      demandWh, servedWh: rounded(servedWh), unservedWh: rounded(unservedWh),
      solarWh: rounded(solarWh), clippedWh: rounded(clippedWh), solarDailyWh, solarPeakW: amplitude,
      generatedWh: rounded(generatedWh), chargedWh: rounded(chargedWh),
      solarUsedWh: rounded(solarUsedWh), generatorUsedWh: rounded(generatorUsedWh),
      wastedWh: rounded(Math.max(0, solarWh + generatedWh - solarUsedWh - generatorUsedWh)),
      standbyWh: rounded(standbyWh), lossWh: rounded(lossWh),
      generatorHours, coverage: demandWh ? rounded(100 * servedWh / demandWh) : 100,
      runtime: gaps.length ? gaps[0].start : duration, downtime: rounded(downtime), firstEmpty,
      overloadHours: rounded(overloadHours), maxDeficitW: rounded(maxDeficitW),
      extraWh: overloadHours > TOL ? null : rounded(extraWh),
      refills: !capacityWh || overloadHours > TOL ? null : refills, gaps, recharges, points,
      blocked, excludedBanks, ...peaks, daylight: [sunrise, sunset]
    };
  }

  globalThis.simulate = simulate;
  globalThis.powerBankWh = powerBankWh;
  globalThis.runTimes = runTimes;
})();
