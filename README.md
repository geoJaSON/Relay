# Relay

Relay runs entirely in the browser. Use it to plan up to 14 days of home backup power. There is no required account, database, API key or network connection for the offline app.

## Try a plan

Open `dist/offline.html` in a current web browser. The first screen includes an editable example. Choose Settings and then Reset or start from scratch for an empty plan. Click a device or source name to edit its ratings. The switches let you compare alternatives. In Settings, set the outage start time and discharge efficiency, and choose the nearest city and month to fill in average peak sun hours. You can also make the first days cloudy.

Mark the devices that must stay on as essential, in their details or options menu. Relay shows how long they last alone and the latest time to switch off everything else. When a plan has gaps, the timeline lists single changes that would close them. Warnings appear above the lists when a device is too powerful for the equipment, may not start, or would leave food or medical equipment without full power.

Select View timeline to inspect the hourly pattern. Hover, tap, or use the keyboard on the chart. Arrow keys move by sample or hour, Page Up and Page Down move by day, and Home and End jump to the endpoints.

Save plan keeps a snapshot in local browser storage. Opening a saved plan replaces the current draft, with a brief undo option. Storage is specific to the browser, and availability for local HTML files can vary. Use Offline copy to make a self-contained file that includes the current scenario, including inactive equipment. Keep this file on a device that will be accessible during an outage. It omits the rest of the saved library. A portable copy does not update the online version.

## Test a Starlink Mini with a power bank

Choose **Add source → Power banks → Starlink Mini test → Open test plan**. This replaces the draft with a one-day plan containing just the Mini and a fully charged UGREEN Nexode 130W. Save your current draft first if you want to keep it.

Use the [UGREEN's USB-C1 port](https://us.ugreen.com/products/ugreen-nexode-power-bank-20000mah-130w) and the Mini USB-C to barrel jack cable. [Starlink requires 100 W USB PD at 20 V / 5 A](https://starlink.com/us/support/article/fba85643-e7fa-4b55-21e5-021422d5701e) on a single port. USB-C2 is limited to 30 W. Disconnect other loads for this test.

The bank stores 72 Wh. At the example's 85% efficiency, 61.2 Wh reaches the Mini. At an average draw of 30 W that gives about **2 hours 2 minutes**. Choose 20, 30 or 40 W to explore [Starlink's typical range](https://starlink.com/support/article/a7fe6525-5356-a837-48e6-33df176cdbc5), or enter a measured average. Time the run until shutoff and enter the elapsed minutes under **Compare your run**. Save the plan to keep the comparison.

For other models, choose a preset or **Custom power source** under **Power banks**. Check that `mAh × nominal cell voltage ÷ 1,000` matches the Wh printed on the bank. Use the USB-C PD rating for one port. Relay checks watts only, so verify the port's voltage, current and cable separately.

## Development

The hosted app uses plain HTML, CSS and JavaScript from `dist`. Serve this directory with any static web server. With Python installed you can run the following from the project folder.

```sh
python3 -m http.server 8123 --bind 127.0.0.1 --directory dist
```

Open http://127.0.0.1:8123/ in a browser. Edit `dist/presets.js` for device and source examples, `dist/sun.js` for sun data by city, `dist/simulation.js` for energy accounting, `dist/advice.js` for suggestions and risks, `dist/chart.js` for the interactive timeline, and `dist/app.js` for the planner. Older saved plans are updated by `upgradePlan` in `dist/presets.js` when they load. The stylesheet and page shell live alongside them. Run the following with Node 20+ after edits to test the model and refresh the downloadable version.

```sh
node --test
node build-offline.cjs
```

Deploy the entire `dist` directory for a site. A single copy of the generated `dist/offline.html` is enough for offline use. Treat HTML exports like apps and open files from trusted sources only.

## Deploy to Vercel

Import the Git repository in [Vercel](https://vercel.com/new), keep **Root Directory** at the repository root (`./`), and select **Deploy**. Leave the build settings at their defaults. No environment variables are required.

The configuration in [`vercel.json`](vercel.json) selects the **Other** framework preset, skips dependency installation, runs `node build-offline.cjs` to refresh the offline copy, and publishes only `dist`.

## What the calculations mean

- The simulation starts at the selected clock hour. Day numbers advance at midnight. Runtime is elapsed time to the first unmet load. A plus sign means the outage window ended before demand went unmet. Downtime adds up intervals with any unmet load. Demand covered is the fraction of requested energy served.
- Each load uses running watts times quantity times daily hours. A scheduled load repeats every day. Spread evenly distributes its energy across 24 hours for a cycling or intermittent appliance. Peak load is the highest total of full running watts for everything that may be on at the same time.
- One device can't draw from two batteries at once. If its running watts exceed the largest active battery, it is marked as unable to run and left out of the results. The exception is a device whose every run falls within the hours of a generator that can carry it. Without a battery, the largest generator sets the limit.
- Power banks add stored energy and one USB-C port's output, with no AC standby draw or charging input. The model pools batteries, so a bank is excluded if any otherwise runnable load cannot use its port. To test a bank on its own, switch off the other sources and any unrelated loads. Relay assumes USB-C compatibility for the laptop, phone charger and tablet charger presets. Check the device details to change this.
- Relay warns when devices that may overlap need more than the combined output, and when starting watts exceed the surge ratings. It assumes one motor starts at a time, and skips the starting check if any source has no surge rating.
- Batteries form a common pool of energy. Initial energy is rated Wh times starting charge. Maximum discharge and charge power are the summed limits, with separate charge limits for solar and for generators. Losses apply at discharge. The example uses 85% efficiency. Standby draw is taken from the battery for as long as the plan has devices to run, and stops while the battery is empty. There is no separate allowance for battery aging, temperature, tapering or charge losses.
- The solar estimate is array watts times peak sun hours times 0.8 per day, with a half-sine production curve from sunrise to sunset. Without a city, daylight runs from 6 AM to 6 PM. A cloudy day makes a quarter of the normal amount. City values are long-term averages for fixed panels that face south and tilt at the local latitude, so flat or shaded panels make less. This is a scenario, not a weather forecast.
- Generator output is the available continuous rating during each scheduled run. Fuel is counted in total running hours at the expected load, even when less output is needed. Use your generator manual to estimate fuel runtime.
- Generators and solar wired to the home serve loads directly, with any excess going to the battery up to its charge limits. Panels that plug into a battery go through it instead. Together they deliver no more than its solar charge limit, they can't add to its output, and they make nothing without a battery. Unused excess is discarded.
- Active sources are assumed compatible and available together. In the Jackery preset, the 400 W solar limit is from the manual, while the AC charging (800 W), standby (17 W) and surge (3,100 W) values are from independent tests. Charge limits, standby and surge values for the other presets are estimates. Check actual transfer equipment, outlets, voltage, surge ratings and wiring independently.
- The chart samples every five minutes and at schedule changes and battery transitions. The model integrates solar output over each interval and resolves the time of battery depletion or saturation. Charging windows show net gains in storage. They ignore dips of less than 1% of capacity that last under half an hour. The separate battery-swap estimate assumes instant replacement with a full pack at each shortage and retains all configured generation. This estimate is hidden for output-limited plans. Swaps do not change the original chart.
- Suggestions come from running the plan again with one change, and each is the smallest that covers the whole outage. Allow a margin. An added battery starts full and has the average standby draw of the batteries already in the plan. A first battery is assumed to draw 20 W on standby, and to take about five hours to charge from solar or three from a generator. More solar is only suggested while its output fits the solar charge limit.
- Food warnings use the CDC limits of 4 hours for a closed refrigerator and 24 hours for a half-full freezer. They count the longest stretch without full power, even if part of the load is still served.

## Equipment and safety references

Use measurements and your equipment documentation to replace example wattages. Only include solar configured for operation during a grid outage. Use portable generators outside at least 20 ft from buildings and aim exhaust away from openings. Use battery-backed carbon monoxide alarms. Never supply power through a wall receptacle. Follow the manufacturer’s instructions.

- [U.S. Consumer Product Safety Commission generator precautions](https://www.cpsc.gov/s3fs-public/NSN-03-052026_HurricaneSafety_v3_0.pdf)
- [CPSC portable generator hazards](https://www.cpsc.gov/s3fs-public/portgen.pdf)
- [U.S. Department of Energy on solar and resilience](https://www.energy.gov/cmei/systems/solar-and-resilience-basics)
- [Virginia Tech home appliance energy guide](https://ext.vt.edu/content/pubs_ext_vt_edu/en/2901/2901-9014/2901-9014.html)
- [Jackery Explorer 2000 v2 specifications](https://www.jackery.com/products/jackery-explorer-2000-v2-portable-power-station) and [manual](https://r.jackery.net/productGuide/Jackery%20Explorer%202000%20v2%20User%20Manual.pdf), with tests by [The Solar Lab](https://www.thesolarlab.com/review/jackery-explorer-2000-v2-review) and [OutdoorGearLab](https://www.outdoorgearlab.com/reviews/camping-and-hiking/power-station/jackery-explorer-2000-v2)
- Starting watts from [Honda](https://powerequipment.honda.com/generators/generator-wattage-estimation-guide) and [Eugene Water & Electric Board](https://www.eweb.org/documents/emergency-preparedness/generator-sizing-considerations.pdf)
- [NREL Solar Radiation Data Manual](https://docs.nlr.gov/docs/legosti/old/5607.pdf), the source of the sun data for 239 US stations
- [EnergySage on solar output in cloudy weather](https://www.energysage.com/solar/solar-panels-work-night-cloudy-day/)
- [CDC food safety after a power outage](https://www.cdc.gov/food-safety/foods/keep-food-safe-after-emergency.html)
- [FDA tips for medical devices](https://www.fda.gov/medical-devices/emergency-situations-medical-devices/fda-offers-tips-about-medical-devices-and-natural-disasters)
- [Starlink power consumption](https://starlink.com/support/article/18836c7e-2d97-6153-fe67-c18427bd0558)
- [Anker Prime A1336 port ratings](https://service.anker.com/eu/product-description/a085g00000BdlzHAAR) and [72 Wh capacity](https://blog.wirelessmoves.com/2024/12/review-anker-prime-power-bank-72wh.html)

Inter and Lucide license details and the sun data source are included in `dist/credits.txt`. Illustration prompts and paths are listed in `ARTWORK.md`.
