# Reefstrike Multiplayer Server

This repository hosts the Phase 1 WebSocket room/lobby service for Reefstrike.

## Deploy without installing anything locally

1. Sign in to Render.
2. Choose **New +** → **Web Service**.
3. Connect GitHub and select `patelhenish007/reefstrike-multiplayer`.
4. Use runtime **Node**, build command `npm install`, and start command `npm start`.
5. Deploy. Your WebSocket endpoint will be `wss://YOUR-SERVICE.onrender.com/ws`.

Health check: `https://YOUR-SERVICE.onrender.com/health`.

## Current scope

This phase supports room creation, joining by six-character code, up to eight connected players, Blue/Red team assignment, roster updates, host reassignment, and room-scoped message relay.

**This is not yet a complete online match.** The existing Reefstrike game simulation still needs to be integrated with authoritative server snapshots and per-player input. Do not describe the game as fully multiplayer until that integration is implemented and tested.
