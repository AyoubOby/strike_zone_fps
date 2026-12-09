# Strike Zone FPS – online multiplayer setup

This ZIP preserves the existing `www/` game and adds a WebSocket multiplayer lobby plus a small Node server.

## Deploy the server to Render

1. Create a GitHub repository and upload the contents of this ZIP.
2. In Render, choose **New → Web Service** and connect that repository.
3. Set **Root Directory** to `server`.
4. Set **Build Command** to `npm install`.
5. Set **Start Command** to `npm start`.
6. Deploy. Render will provide an address such as `https://your-service.onrender.com`.
7. In the game's Online Multiplayer screen, enter the secure WebSocket form of that address: `wss://your-service.onrender.com`.

The server's `/health` endpoint can be opened in a browser to check that it is running.

## Current online implementation

- Room creation and room-code joining.
- PvP rooms with a 10-player cap, player presence/position updates, remote player avatars, and server-relayed hit/respawn events.
- Co-op rooms with shared room membership and player presence.
- Existing offline game, weapons, maps, shop, settings, touch controls, and Capacitor Android project remain in place.

## Important limitations of this first multiplayer build

- Co-op currently shares the room and player presence, but AI enemies, wave progress, and rewards still run locally on each device. They are not yet one shared authoritative co-op match.
- PvP is an initial playable networking foundation, not production-grade competitive netcode: movement is client-reported and hit validation is basic. Add authoritative movement, lag compensation, account identity, moderation, and anti-cheat before public competitive release.
- The server must be deployed and its `wss://` URL entered in the game before online play can connect. No server has been deployed by this ZIP build.
