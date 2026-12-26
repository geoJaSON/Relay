/* What to do about a shortfall. Every answer comes from running the outage
 * model again with one change, so it reflects the same limits and schedules. */
(() => {
  'use strict';
  const STEP = 1 / 12; // Clock advice is rounded to five minutes.
  const active = item => item.enabled !== false;
  const tens = n => Math.ceil(n / 10) * 10;
  const quick = (plan, cutoff) => simulate(plan, {detail: false, cutoff});
  const covers = (plan, cutoff) => !quick(plan, cutoff).gaps.length;

  // Fewest steps that pass, given that more always helps. Null if none do.
  function fewest(passes, limit) {
    if (!passes(limit)) return null;
    let low = 0, high = limit;
    while (high - low > 1) {
      const middle = (low + high) >> 1;
      if (passes(middle)) high = middle;
      else low = middle;
    }
    return high;
  }

  // Devices that can't run on these sources aren't part of the energy balance.
  const runnable = (plan, result) =>
    ({...plan, devices: plan.devices.filter(d => active(d) && !result.blocked.some(b => b.item === d))});

  // Single changes that would each cover the whole outage.
  function closeGap(plan, result) {
    if (!result.gaps.length) return [];
    const base = runnable(plan, result), options = [];
    const withSource = (source, replaced) =>
      ({...base, sources: [...base.sources.filter(s => s !== replaced), {...source, enabled: true}]});

    // Another battery draws standby power too, so allow for one like those in
    // the plan. A first battery has to carry every load. Assume it charges like
    // most do, in about five hours from solar or three from a generator.
    const units = base.sources.filter(s => active(s) && (s.type === 'battery' && s.wh > 0 ||
      s.type === 'powerbank' && !result.excludedBanks.includes(s))).length;
    const watts = units ? (result.overloadHours ? tens(result.maxDeficitW) : 0) : tens(result.peakW);
    const battery = wh => ({type: 'battery', wh, watts, charge: 100, ...(units
      ? {input: 0, acInput: 0, standby: result.standbyW / units}
      : {input: wh / 5, acInput: wh / 3, standby: 20})});
    if (units && watts && covers(withSource({...battery(1e-6), standby: 0}))) {
      options.push({type: 'output', watts});
    } else {
      const size = fewest(n => covers(withSource(battery(n * 10))), 10000);
      if (size) {
        const wh = size * 10, fix = {type: 'battery', wh};
        if (watts) fix.watts = watts;
        if (!units) {
          fix.input = tens(Math.min(wh / 5, quick(withSource(battery(wh))).solarPeakW));
          fix.acInput = tens(Math.min(wh / 3, result.generatorW));
        }
        options.push(fix);
      }
    }

    // More panels only help while their output fits the battery's solar input.
    const arrays = plan.sources.filter(s => s.type === 'solar'), array = arrays.find(active) || arrays[0];
    const withPanels = watts => withSource({type: 'solar', watts, plug: array ? array.plug : true});
    const peakPerStep = quick(withPanels(10)).solarPeakW - result.solarPeakW;
    const room = units ? (result.solarInputW - result.solarPeakW) / peakPerStep : 1000;
    const panels = peakPerStep > 0 && room >= 1 ? fewest(n => covers(withPanels(n * 10)), Math.min(1000, Math.floor(room))) : null;
    if (panels) options.push({type: 'solar', watts: panels * 10});

    // Lengthen the daily run of a generator in the plan. Otherwise suggest a
    // typical one, started in the evening or in the hour of the first gap.
    const generators = plan.sources.filter(s => s.type === 'generator');
    const own = generators.find(active) || generators[0];
    const starts = own ? [own.start] : [18, Math.floor(plan.start + result.runtime) % 24];
    const runs = starts.map(start => {
      const running = n => withSource({watts: 1800, ...own, type: 'generator', start, hours: n * STEP, fuel: null}, own);
      const steps = fewest(n => covers(running(n)), 24 / STEP);
      return steps && {type: 'generator', name: own?.name, watts: own ? own.watts : 1800, start,
        hours: steps * STEP, fuel: quick(running(steps)).generatorHours};
    }).filter(Boolean).sort((a, b) => a.hours - b.hours);
    options.push(...runs.slice(0, 1));

    const cut = fewest(n => covers({...base, devices: base.devices.map(d => ({...d, watts: d.watts * (1 - n / 100)}))}), 60);
    if (cut) options.push({type: 'less', percent: cut});

    const marked = base.devices.some(d => d.essential);
    const items = base.devices.length > 1 ? base.devices.filter(d => !(marked && d.essential) &&
      covers({...base, devices: base.devices.filter(other => other !== d)})) : [];
    if (items.length) options.push({type: 'device', items});
    return options;
  }

  // How far the plan goes if everything else is switched off. When that covers
  // the outage, until is the latest time that everything can stay on.
  function essentialsOnly(plan, result) {
    const base = runnable(plan, result);
    const kept = base.devices.filter(d => d.essential).length;
    if (!kept || kept === base.devices.length) return null;
    const alone = quick(base, 0), full = !alone.gaps.length;
    let until = null;
    if (full && result.gaps.length) {
      let low = 0, high = Math.floor(result.runtime / STEP) + 1;
      while (high - low > 1) {
        const middle = (low + high) >> 1;
        if (covers(base, middle * STEP)) low = middle;
        else high = middle;
      }
      until = low * STEP;
    }
    return {runtime: alone.runtime, full, until};
  }

  // Shortfalls while a device should be on: when they begin and the longest.
  function shortfall(plan, result, device) {
    let first = null, longest = 0;
    for (const gap of result.gaps) for (const [a, b] of runTimes(plan, device)) {
      const from = Math.max(a, gap.start), to = Math.min(b, gap.end);
      if (to - from < 1e-6) continue;
      first ??= from;
      longest = Math.max(longest, to - from);
    }
    return {first, longest};
  }

  // Food stays safe for about 4 hours in a closed refrigerator and 24 in a
  // half-full freezer, or 48 if it is full (CDC).
  function foodHours({name = '', icon}) {
    if (/fridge|refrigerator/i.test(name)) return 4;
    if (/freezer/i.test(name)) return 24;
    return {refrigerator: 4, snowflake: 24}[icon] || null;
  }
  function risks(plan, result) {
    const list = [];
    for (const item of runnable(plan, result).devices) {
      const {first, longest} = shortfall(plan, result, item), limit = foodHours(item);
      if (first === null) continue;
      if (item.category === 'Medical') list.push({kind: 'medical', item, first});
      else if (limit && longest > limit) list.push({kind: 'food', item, longest, limit});
    }
    return list;
  }

  globalThis.advice = {closeGap, essentialsOnly, risks};
})();
