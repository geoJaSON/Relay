const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

// Load the same browser scripts together, without starting the DOM-based UI.
const context = vm.createContext({structuredClone});
for (const filename of ['simulation.js', 'advice.js', 'presets.js']) {
  vm.runInContext(readFileSync(join(__dirname, '..', 'dist', filename), 'utf8'), context, {filename});
}
const {simulate, advice, examplePlan, starlinkPlan, upgradePlan} = context;
const devices = vm.runInContext('devices', context);

test('the Mini draws 30 W on a 100 W USB-C port', () => {
  const plan = starlinkPlan();
  assert.equal(plan.sources.length, 1);
  assert.equal(plan.devices.length, 1);
  const [bank] = plan.sources;
  assert.equal(bank.type, 'powerbank');
  assert.match(bank.name, /UGREEN Nexode/i);
  assert.equal(bank.mah, 20000);
  assert.equal(bank.watts, 100);
  assert.equal(plan.devices[0].name, 'Starlink Mini');
  const result = simulate(plan);
  assert.equal(result.blocked.length, 0);
  assert.equal(result.duration, 24);
  assert.equal(result.dailyWh, 720);
  assert.equal(result.capacityWh, 72);
  assert.equal(result.servedWh, 61.2);
  assert.ok(Math.abs(result.runtime - 61.2 / 30) < 1e-8);
});

test('editing nominal cell voltage, mAh and starting charge changes available energy', () => {
  const plan = starlinkPlan();
  const [bank] = plan.sources;
  bank.volts = 3.7;
  assert.equal(simulate(plan).capacityWh, 74);
  bank.mah = 10000;
  bank.charge = 50;
  const result = simulate(plan);
  assert.equal(result.capacityWh, 37);
  assert.equal(result.initialWh, 18.5);
  assert.ok(Math.abs(result.runtime - 18.5 * 0.85 / 30) < 1e-8);
});

test('the Mini needs a single port rated at least 100 W', () => {
  const plan = starlinkPlan();
  plan.sources[0].watts = 99;
  assert.equal(simulate(plan).dailyWh, 0);
  plan.sources[0].watts = 65;
  plan.sources.push({...plan.sources[0], id: 'second-bank'});
  const result = simulate(plan);
  assert.equal(result.blocked[0]?.item, plan.devices[0]);
  assert.equal(result.dailyWh, 0);
  assert.equal(advice.closeGap(plan, result).length, 0);
});

test('a USB-only bank cannot power an AC television within its wattage limit', () => {
  const plan = starlinkPlan();
  plan.devices = [devices.find(d => d.name === 'TV')];
  const result = simulate(plan);
  assert.equal(result.blocked[0]?.item, plan.devices[0]);
  assert.equal(result.dailyWh, 0);
});

test('mixed sources do not add a USB-only bank to an AC load or recharge it from panels', () => {
  const home = examplePlan();
  const [bank] = starlinkPlan().sources;
  const original = simulate(home);
  home.sources.push(bank);
  const mixed = simulate(home);
  assert.equal(mixed.excludedBanks[0], bank);
  assert.equal(mixed.capacityWh, original.capacityWh);
  assert.equal(mixed.runtime, original.runtime);

  const trial = starlinkPlan();
  trial.sources.push(home.sources.find(s => s.type === 'solar'));
  const standalone = simulate(trial);
  assert.equal(standalone.solarInputW, 0);
  assert.equal(standalone.acInputW, 0);
  assert.equal(standalone.standbyW, 0);
  assert.equal(standalone.chargedWh, 0);
});

test('only compatible ports contribute energy to the Mini at different draws', () => {
  const plan = starlinkPlan();
  const [bank] = plan.sources;
  plan.sources.push({...bank, watts: 30}, {...bank, enabled: false});
  for (const [watts, minutes] of [[20,184], [30,122], [40,92]]) {
    plan.devices[0].watts = watts;
    const result = simulate(plan);
    assert.equal(result.excludedBanks[0], plan.sources[1]);
    assert.equal(result.outputW, 100);
    assert.equal(Math.round(result.runtime * 60), minutes);
  }
});

test('version 3 Mini plans gain USB requirements without losing measured watts', () => {
  const plan = examplePlan(true);
  plan.v = 3;
  plan.devices = [{name: 'Starlink Mini', watts: 27, qty: 1, hours: 24, start: null, enabled: true}];
  const [mini] = upgradePlan(plan).devices;
  assert.equal(mini.usb, true);
  assert.equal(mini.usbMin, 100);
  assert.equal(mini.watts, 27);
});

test('the original home backup example keeps the same load and runtime', () => {
  const result = simulate(examplePlan());
  assert.equal(result.blocked.length, 0);
  assert.equal(result.dailyWh, 1938);
  assert.equal(result.capacityWh, 2042);
  assert.equal(Math.round(result.runtime * 60), 1800);
});
