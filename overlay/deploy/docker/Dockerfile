FROM node:22-alpine
WORKDIR /app
COPY overlay/sdk/ts ./overlay/sdk/ts
COPY overlay/providers ./overlay/providers
USER node
EXPOSE 4730
CMD ["node", "--test", "overlay/sdk/ts/veklomNativeState.test.mjs"]
