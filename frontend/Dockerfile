# 构建与开发阶段（Vite 8 需要 Node 20.19+ / 22.12+）
FROM node:22-alpine AS build

WORKDIR /app

# 复制package文件
COPY package*.json ./

# 安装依赖
RUN npm ci

# 复制源代码
COPY . .

# 构建应用
RUN npm run build

# 生产阶段
FROM node:22-alpine AS production

WORKDIR /app

# 安装serve来提供静态文件
RUN npm install -g serve

# 复制构建输出
COPY --from=build /app/dist ./dist

# 暴露端口
EXPOSE 5173

# 启动应用
CMD ["serve", "-s", "dist", "-l", "5173"]
