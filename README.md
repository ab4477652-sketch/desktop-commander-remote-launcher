# Desktop Commander Remote Launcher

A minimal Node.js wrapper that starts the **official Desktop Commander remote agent** using:

```bash
npx @wonderwhy-er/desktop-commander@latest remote
```

## Requirements

- Node.js 18 or newer
- npm / npx
- Network access to the npm registry

## Run

Clone this repository, then run:

```bash
npm start
```

Or run `node index.js` directly. The first run may download the package from npm.

## Wispbyte

Set the server startup command to `npm start`.

This requires Node.js 18+, npm/npx, outbound network access, and permission for the remote agent's required networking. Managed game-server containers may restrict persistent outbound connections or process behavior.

## Important

This repository does not modify or repackage Desktop Commander. It launches the upstream npm package directly. Follow the official Desktop Commander setup and connection prompts.

## License

MIT
