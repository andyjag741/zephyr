# Zephyr

A map-first wind tracker that runs in the browser. It shows wind speed and gusts as flowing particles, plus a temperature heat map, with a 12-hour forecast you can play. Tap anywhere for wind, gusts, direction, humidity and temperature at that spot, or open the compass page for a 24-hour chart.

It's plain HTML, CSS and JavaScript: no build step, no server and no API keys.

## Data and credits

- Place names: [Nominatim](https://nominatim.org/) (OpenStreetMap data) and, over open water, [BigDataCloud](https://www.bigdatacloud.com/)
- Wind alerts (US): [National Weather Service](https://www.weather.gov/) (api.weather.gov)
- Weather: [Open-Meteo](https://open-meteo.com/), free for non-commercial use, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- Map: [OpenFreeMap](https://openfreemap.org/), [OpenMapTiles](https://www.openmaptiles.org/), data © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors
- Map rendering: [MapLibre GL JS](https://maplibre.org/)
- Chart on the compass page: [Chart.js](https://www.chartjs.org/)

Forecasts are cached in your browser for 30 minutes to keep requests to Open-Meteo low.
