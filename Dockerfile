# ---- Build-Stage: Frontend bauen ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- Runtime-Stage: nur Server + gebautes Frontend ----
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3000
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY server ./server
COPY src/boardLogic.js ./src/boardLogic.js
EXPOSE 3000
VOLUME ["/app/data"]
CMD ["node", "server/server.js"]
