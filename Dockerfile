FROM node:24-bookworm-slim
WORKDIR /app
COPY server.mjs media.mjs payments.mjs ./
COPY public/ ./public/
RUN mkdir -p /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8080
CMD ["node","server.mjs"]
