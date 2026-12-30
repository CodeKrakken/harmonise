FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends curl unzip
WORKDIR /app
COPY package.json prepare-data.mjs service.mjs server.mjs ./
RUN npm run build
CMD ["npm", "start"]
