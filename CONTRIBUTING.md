# Contributing

Contributions are welcome through issues and pull requests.

## Development

You need Node.js 24 and npm.

```sh
npm install
npm run dev
```

The backend listens on port 8687 and Vite listens on port 5173. Vite proxies
`/api` to the backend. A fresh development database starts the first-run setup
in the browser; do not commit local Emby details or generated data.

Before submitting a change, run:

```sh
npm run build
npm run check -w client
npm test
```

Please keep changes focused and add tests for backend behavior where practical.
