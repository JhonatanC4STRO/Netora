FROM node:24-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY server.mjs auth.mjs projects.mjs migrate.mjs admin.mjs schema.sql ./
COPY public ./public
USER node
CMD ["node","server.mjs"]
