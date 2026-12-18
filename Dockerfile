FROM node:19-alpine AS build

WORKDIR /cuentas-claras-api

# The lockfile must travel with package.json: without it npm install resolves
# "^5.0.0" to whatever is newest at build time. amqp-connection-manager 5.0.1
# requires Node >= 22, so a rebuild on this base image produced a container
# that migrated the database and then died before listening, reporting the
# package as missing. The lockfile pins 5.0.0, which runs here.
COPY package.json package.json
COPY package-lock.json package-lock.json
RUN npm ci

COPY . .
RUN npm run build

FROM node:19-alpine

WORKDIR /cuentas-claras-api

ENV NODE_ENV=production
USER node

COPY --from=build --chown=node /cuentas-claras-api/node_modules ./node_modules
COPY --from=build --chown=node /cuentas-claras-api/dist ./dist

EXPOSE 3000

CMD ["node", "./dist/main.js"]