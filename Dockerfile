# Imagem única para a aplicação (e, a partir da F03, para o gateway simulado).
FROM node:24-alpine AS base
WORKDIR /app
RUN apk add --no-cache tzdata
ENV TZ=America/Sao_Paulo
COPY package.json package-lock.json ./

# Estágio usado pelos gates: inclui devDependencies, testes e documentação.
FROM base AS dev
RUN npm ci --no-audit --no-fund
COPY . .
CMD ["npm", "run", "gates:inside"]

# Estágio padrão (subida do produto).
FROM base AS prod
ENV NODE_ENV=production
RUN npm ci --omit=dev --no-audit --no-fund
COPY src ./src
USER node
EXPOSE 3000
CMD ["node", "src/app/server.js"]
