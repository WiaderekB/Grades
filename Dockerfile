FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends ruby && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY config config
COPY scripts scripts
COPY server server
COPY web web
RUN ruby scripts/build.rb && mkdir -p /data && chown node:node /data
ENV PORT=8080 GRADES_BIND=0.0.0.0 GRADES_DATA_DIR=/data
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=4s CMD node -e "fetch('http://127.0.0.1:8080/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--env-file-if-exists=.env", "server/index.mjs"]
