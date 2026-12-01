# Stage 1: run the test suite, so a broken build never becomes an image.
FROM node:24-alpine AS test
WORKDIR /app
COPY package.json server.js ./
COPY public ./public
COPY test ./test
RUN node --test

# Stage 2: runtime. The app has no npm dependencies (node:http + node:sqlite).
FROM node:24-alpine
ENV NODE_ENV=production PORT=8080 DB_PATH=/data/secret-santa.db
WORKDIR /app
COPY --from=test /app/package.json /app/server.js ./
COPY --from=test /app/public ./public
RUN mkdir /data && chown node:node /data
USER node
EXPOSE 8080
VOLUME /data
CMD ["node", "server.js"]
