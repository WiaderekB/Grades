FROM ruby:3.3-alpine AS build
WORKDIR /app
COPY config config
COPY scripts scripts
COPY web web
RUN ruby scripts/build.rb

FROM nginx:stable-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s CMD wget -q --spider http://127.0.0.1:8080/ || exit 1
