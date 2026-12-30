# Installation & Deployment Guide

## Prerequisites
- Node.js `>= 22.0.0` (Node 22+ runs `server.ts` directly via `node server.ts`)
- npm `>= 10`

## Local Development
```bash
npm install
npm run dev
```
The app runs on `http://localhost:3000` with Vite middleware and `/health` active.

## Production Build & Start
```bash
npm run build
NODE_ENV=production npm start
```

## Docker
```bash
docker compose up --build
```
The container exposes port `3000` and includes a built-in `HEALTHCHECK` against `http://127.0.0.1:3000/health`.
