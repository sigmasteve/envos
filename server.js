// envos hello world: a tiny local website showing the weather and this
// week's NFL scores. No dependencies — just Node 18+.
//
//   npm start            start the server and open the page in your browser
//   node server.js --no-open   start without opening a browser
//
// Things to change live in config.json (greeting, city, units, port).

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { exec } = require('node:child_process');

const CONFIG_PATH = path.join(__dirname, 'config.json');
const PAGE_PATH = path.join(__dirname, 'public', 'index.html');

// Re-read on every request so edits show up on a page refresh, no restart.
function loadConfig() {
  const defaults = { greeting: 'Hello, World!', city: 'New York', units: 'fahrenheit', port: 3000 };
  try {
    return { ...defaults, ...JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) };
  } catch (err) {
    console.warn(`Could not read config.json (${err.message}); using defaults.`);
    return defaults;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Upstream APIs occasionally answer with a brief 5xx (Open-Meteo's 503s, for
// one), so try a few times before giving up. 4xx means our request is wrong;
// retrying won't help.
async function getJson(url, attempts = 3) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(10_000) });
      if (res.ok) return await res.json();
      const err = new Error(`${new URL(url).host} responded ${res.status}`);
      err.retryable = res.status >= 500 || res.status === 429;
      throw err;
    } catch (err) {
      const retryable = err.retryable ?? true; // network errors and timeouts
      if (!retryable || attempt >= attempts) throw err;
      await sleep(400 * attempt);
    }
  }
}

// Remember the last good answer per key. Fresh answers are reused for
// `freshMs` (fewer upstream calls); if the upstream is down, the last good
// answer is served for up to `staleMs` instead of showing an error.
const cache = new Map();
async function cached(key, freshMs, staleMs, loader) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < freshMs) return hit.value;
  try {
    const value = await loader();
    cache.set(key, { at: Date.now(), value });
    return value;
  } catch (err) {
    if (hit && Date.now() - hit.at < staleMs) {
      console.warn(`${err.message}; serving saved ${key.split(':')[0]} from ${new Date(hit.at).toLocaleTimeString()}`);
      return hit.value;
    }
    throw err;
  }
}

// Weather: Open-Meteo (free, no API key).
async function getWeather(config) {
  const metric = config.units === 'celsius';
  const geo = await getJson(
    `https://geocoding-api.open-meteo.com/v1/search?count=1&name=${encodeURIComponent(config.city)}`
  );
  const place = geo.results?.[0];
  if (!place) throw new Error(`Couldn't find a city named "${config.city}" — check config.json`);

  const params = new URLSearchParams({
    latitude: place.latitude,
    longitude: place.longitude,
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,wind_speed_10m,weather_code',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    temperature_unit: metric ? 'celsius' : 'fahrenheit',
    wind_speed_unit: metric ? 'kmh' : 'mph',
    timezone: 'auto',
    forecast_days: '7',
  });
  const wx = await getJson(`https://api.open-meteo.com/v1/forecast?${params}`);

  return {
    place: [place.name, place.admin1 || place.country].filter(Boolean).join(', '),
    tempUnit: metric ? '°C' : '°F',
    windUnit: metric ? 'km/h' : 'mph',
    current: {
      temp: wx.current.temperature_2m,
      feelsLike: wx.current.apparent_temperature,
      humidity: wx.current.relative_humidity_2m,
      wind: wx.current.wind_speed_10m,
      code: wx.current.weather_code,
    },
    days: wx.daily.time.map((date, i) => ({
      date,
      code: wx.daily.weather_code[i],
      high: wx.daily.temperature_2m_max[i],
      low: wx.daily.temperature_2m_min[i],
      rainChance: wx.daily.precipitation_probability_max[i],
    })),
  };
}

// NFL: ESPN's public scoreboard feed, which returns the current week.
async function getNfl() {
  const data = await getJson('https://site.api.espn.com/apis/site/v2/sports/football/nfl/scoreboard');
  const seasonNames = { 1: 'Preseason', 2: 'Regular season', 3: 'Playoffs' };

  const team = (c) => ({
    abbr: c.team.abbreviation,
    name: c.team.displayName,
    logo: c.team.logo || null,
    score: c.score ?? '',
    record: c.records?.[0]?.summary || '',
    winner: c.winner === true,
  });

  return {
    week: data.week?.number ?? null,
    season: seasonNames[data.season?.type] || '',
    games: (data.events || []).map((event) => {
      const comp = event.competitions[0];
      return {
        date: event.date,
        state: event.status.type.state, // "pre" | "in" | "post"
        detail: event.status.type.shortDetail,
        tv: comp.broadcasts?.[0]?.names?.[0] || '',
        away: team(comp.competitors.find((c) => c.homeAway === 'away')),
        home: team(comp.competitors.find((c) => c.homeAway === 'home')),
      };
    }),
  };
}

function sendJson(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function handleApi(res, loader) {
  try {
    sendJson(res, 200, await loader());
  } catch (err) {
    console.error(err.message);
    sendJson(res, 502, { error: err.message });
  }
}

const server = http.createServer((req, res) => {
  const { pathname } = new URL(req.url, 'http://localhost');
  const config = loadConfig();

  if (pathname === '/') {
    fs.readFile(PAGE_PATH, (err, html) => {
      if (err) return sendJson(res, 500, { error: 'public/index.html is missing' });
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(html);
    });
  } else if (pathname === '/api/config') {
    sendJson(res, 200, { greeting: config.greeting });
  } else if (pathname === '/api/weather') {
    // Weather changes slowly: reuse for 5 minutes, fall back for up to 3 hours.
    handleApi(res, () => cached(`weather:${config.city}:${config.units}`, 5 * 60_000, 3 * 3_600_000, () => getWeather(config)));
  } else if (pathname === '/api/nfl') {
    handleApi(res, getNfl);
  } else {
    sendJson(res, 404, { error: 'Not found' });
  }
});

function openBrowser(url) {
  const cmd =
    process.platform === 'darwin' ? `open "${url}"` :
    process.platform === 'win32' ? `start "" "${url}"` :
    `xdg-open "${url}"`;
  exec(cmd, (err) => {
    if (err) console.log(`Couldn't open a browser automatically — visit ${url}`);
  });
}

const port = Number(process.env.PORT) || loadConfig().port;

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${port} is already in use. Change "port" in config.json or stop the other program.`);
  } else {
    console.error(err.message);
  }
  process.exit(1);
});

// Bound to 127.0.0.1 so the site is only reachable from this computer.
server.listen(port, '127.0.0.1', () => {
  const url = `http://localhost:${port}`;
  console.log(`Hello, World! Weather + NFL scores running at ${url}`);
  console.log('Press Ctrl+C to stop.');
  if (!process.argv.includes('--no-open')) openBrowser(url);
});
