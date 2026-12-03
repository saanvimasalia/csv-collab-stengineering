# ---- build the static app -----------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- test image: `docker compose --profile test run --rm frontend-test` ------------
FROM build AS test
CMD ["npm", "test"]

# ---- serve with nginx (also proxies /api and /socket.io to the backend) ------------
FROM nginx:1.27-alpine AS runtime
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
