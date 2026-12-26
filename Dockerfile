FROM node:22-alpine

ENV NODE_ENV=production \
    PORT=8080 \
    SITE_ROLE=desk \
    L2_CACHE_FILE=/tmp/ledgerpeer-l2-cache.json

WORKDIR /app
COPY --chown=node:node . .

USER node
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=5s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8080)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/prod-server.mjs"]
