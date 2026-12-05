# The multiplayer server, in a box. Any host that runs Docker can serve this.
#   docker build -t zeropoint-relay .
#   docker run -p 8080:8080 zeropoint-relay
FROM node:24-alpine
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY server ./server
ENV PORT=8080
EXPOSE 8080
CMD ["node", "server/relay.mjs"]
