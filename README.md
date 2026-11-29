# envos

A hello-world program: run it and a website opens on your computer showing the
weather and this week's NFL scores.

## Run it

Needs [Node.js](https://nodejs.org) 18 or newer. Nothing to install.

```bash
npm start
```

Your browser opens to http://localhost:3000. Press Ctrl+C in the terminal to stop.
Use `node server.js --no-open` to start it without opening a browser.

## Change it

Edit `config.json`, then refresh the page (no restart needed, except for `port`):

| Setting    | What it does                                   |
| ---------- | ---------------------------------------------- |
| `greeting` | The headline at the top of the page            |
| `city`     | Which city's weather to show                   |
| `units`    | `"fahrenheit"` or `"celsius"`                  |
| `port`     | Which local port the site runs on              |

The page itself is `public/index.html`; the server and data fetching are in `server.js`.

## Where the data comes from

The server makes outbound HTTPS requests to three hosts, none of which need an API key:

- `geocoding-api.open-meteo.com` — turns the city name into coordinates
- `api.open-meteo.com` — current weather and 7-day forecast
- `site.api.espn.com` — the current week's NFL scoreboard

The page also loads team logos from `a.espncdn.com`. The server only listens on
`127.0.0.1`, so the site isn't reachable from other devices.
