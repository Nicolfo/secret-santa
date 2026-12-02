# Stage 1: production dependencies only.
FROM node:24-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Stage 2: run the test suite, so a broken build never becomes an image.
# The tests bring their own in-process Postgres: no database is needed to build.
FROM node:24-alpine AS test
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY server.js db.js cloudtasks.js ./
COPY public ./public
COPY test ./test
RUN node --test

# Stage 3: runtime.
FROM node:24-alpine
ENV NODE_ENV=production PORT=8080
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY --from=test /app/package.json /app/server.js /app/db.js /app/cloudtasks.js ./
COPY --from=test /app/public ./public
COPY scripts ./scripts
USER node
EXPOSE 8080
CMD ["node", "server.js"]
