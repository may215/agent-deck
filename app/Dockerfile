FROM node:22-alpine AS build
WORKDIR /app
COPY package.json ./
RUN npm install --legacy-peer-deps --ignore-scripts
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production HOST=127.0.0.1 PORT=4321
COPY package.json ./
RUN npm install --legacy-peer-deps --ignore-scripts --omit=dev
COPY --from=build /app/dist ./dist
COPY server.ts ./server.ts
COPY src/config ./src/config
USER node
EXPOSE 4321
CMD ["node", "server.ts"]
