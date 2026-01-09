# CCR 开发问题记录

## 概述

本文档记录了在 CCR (Claude Code Router) 开发过程中遇到的问题及解决方案，供后续开发参考。

---

## 问题一：ts-node 类型检查失败

### 错误信息

```
TSError: ⨯ Unable to compile TypeScript:
src/index.ts(10,35): error TS7016: Could not find a declaration file for module '@musistudio/llms'.
src/index.ts(18,49): error TS7016: Could not find a declaration file for module '@musistudio/llms'.
```

### 问题原因

- monorepo 中的 `@musistudio/llms` (core 包) 使用 esbuild 构建，只生成了 `.cjs` 文件，没有生成 `.d.ts` 类型声明文件
- ts-node 在启动时进行类型检查，找不到类型声明

### 解决方案

**方案 A：跳过类型检查**

```bash
npx ts-node --transpile-only src/index.ts
```

**方案 B：使用 tsx 替代 ts-node**

```bash
pnpm add -D tsx -w
npx tsx src/index.ts
```

### 预防措施

- core 包构建时已配置跳过类型声明生成 (`Skipping type declaration generation`)
- server 包的 `types.d.ts` 中已有 `@musistudio/llms` 的 declare module 声明
- 使用 `--transpile-only` 是最快捷的解决方案

---

## 问题二：SERVICE_PORT 环境变量未生效

### 错误现象

设置 `SERVICE_PORT=3457` 后，服务器仍使用默认端口 3456

### 问题原因

[auth.ts](packages/server/src/middleware/auth.ts) 中的 `getAllowedOrigins()` 函数直接使用 `config.PORT`：

```typescript
// 错误：直接读取 config.PORT，忽略了 SERVICE_PORT 环境变量
return [
  `http://127.0.0.1:${config.PORT || 3456}`,
  `http://localhost:${config.PORT || 3456}`,
];
```

而在 [index.ts](packages/server/src/index.ts:175) 中，`apiKeyAuth(config)` 传入的是原始 config 对象，不是包含 `SERVICE_PORT` 的配置。

### 解决方案

添加 `getEffectivePort()` 函数：

```typescript
const getEffectivePort = (config: any): number => {
  // Check environment variable first
  if (process.env.SERVICE_PORT) {
    return parseInt(process.env.SERVICE_PORT);
  }
  // Fall back to config value
  return config.PORT || 3456;
};

const getAllowedOrigins = (config: any): string[] => {
  // ... 其他代码
  const port = getEffectivePort(config);
  return [
    `http://127.0.0.1:${port}`,
    `http://localhost:${port}`,
  ];
};
```

### 相关代码

- 修改文件：[packages/server/src/middleware/auth.ts](packages/server/src/middleware/auth.ts)

---

## 问题三：CORS 不支持 chrome-extension:// 协议

### 错误信息

```
Status: 403 Forbidden
Error: CORS not allowed for this origin
Origin: chrome-extension://anjfjbeblnobbgkdpppndepaagciofml
```

### 问题原因

原代码 CORS 检查是硬编码的：

```typescript
const allowedOrigins = [
  `http://127.0.0.1:${config.PORT || 3456}`,
  `http://localhost:${config.PORT || 3456}`,
];
```

### 解决方案

1. 添加配置支持：在 `config.json` 中添加 `corsOrigins` 配置项
2. 添加环境变量支持：`ANTHROPIC_CORS_ORIGINS`
3. 添加通配符匹配：`chrome-extension://*`

#### 配置示例

**config.json:**

```json
{
  "corsOrigins": ["chrome-extension://*"]
}
```

**环境变量:**

```bash
export ANTHROPIC_CORS_ORIGINS="chrome-extension://*"
```

#### 代码修改

```typescript
const isOriginAllowed = (origin: string, pattern: string): boolean => {
  // Exact match
  if (origin === pattern) return true;

  // Wildcard pattern: chrome-extension://*
  if (pattern === "chrome-extension://*") {
    return origin.startsWith("chrome-extension://");
  }

  // Pattern ending with /*
  if (pattern.endsWith("/*")) {
    return origin.startsWith(pattern.slice(0, -1));
  }

  return false;
};

const getAllowedOrigins = (config: any): string[] => {
  // config.corsOrigins > ANTHROPIC_CORS_ORIGINS > defaults
  const corsOrigins = config.CORS_ORIGINS || config.corsOrigins || [];
  if (Array.isArray(corsOrigins) && corsOrigins.length > 0) {
    return corsOrigins;
  }

  const envOrigins = process.env.ANTHROPIC_CORS_ORIGINS || process.env.CORS_ORIGINS;
  if (envOrigins) {
    return envOrigins.split(",").map(o => o.trim()).filter(o => o);
  }

  return [`http://127.0.0.1:${getEffectivePort(config)}`, `http://localhost:${getEffectivePort(config)}`];
};
```

---

## 问题四：开发服务器启动失败（静默退出）

### 错误现象

运行 `pnpm dev:server` 或 `node dist/index.js` 时，进程立即退出，只输出：

```
Loaded JSON config from: C:\Users\cavendish\.claude-code-router\config.json
```

### 问题原因

可能是进程被信号终止或未捕获的异常。由于没有错误日志输出，调试困难。

### 临时解决方案

直接使用环境变量启动（无需修改代码）：

```bash
# Windows CMD
set ANTHROPIC_CORS_ORIGINS=chrome-extension://* && node dist/cli.js start

# Windows PowerShell
$env:ANTHROPIC_CORS_ORIGINS="chrome-extension://*"; node dist/cli.js start

# Git Bash
ANTHROPIC_CORS_ORIGINS=chrome-extension://* node dist/cli.js start
```

---

## 问题五：全局安装版本与源码版本不一致

### 现象

- 全局安装 CCR: `1.0.72`
- 源码版本: `2.0.0`
- `ccr -v` 显示全局版本
- `pnpm link --global` 可能因版本不匹配失败

### 问题原因

monorepo 的 workspace 依赖使用 `workspace:*` 协议，与全局安装的包不兼容。

### 解决方案

#### 方案 A：不使用 link，手动指定环境变量启动

```bash
ANTHROPIC_CORS_ORIGINS=chrome-extension://* node /path/to/claude-code-router/packages/cli/dist/cli.js start
```

#### 方案 B：替换全局版本（谨慎）

```bash
# 在项目根目录
pnpm build
pnpm link --global
```

**注意**：这会替换全局安装的 CCR，可能影响其他项目。

---

## 开发环境配置总结

### 快速启动命令

```bash
# 构建
pnpm build

# 带 CORS 支持启动
cd packages/server
ANTHROPIC_CORS_ORIGINS=chrome-extension://* node dist/index.js

# 或使用 cli
cd packages/cli
ANTHROPIC_CORS_ORIGINS=chrome-extension://* node dist/cli.js start
```

### 环境变量

| 变量 | 用途 |
|------|------|
| `SERVICE_PORT` | 服务端口（默认 3456） |
| `ANTHROPIC_CORS_ORIGINS` | CORS 白名单（逗号分隔） |
| `CORS_ORIGINS` | CORS 白名单（备用变量名） |

### 端口说明

- **全局 CCR**: 3456
- **开发服务器**: 通过 `SERVICE_PORT` 指定

### 相关文件

| 文件 | 用途 |
|------|------|
| [packages/server/src/middleware/auth.ts](packages/server/src/middleware/auth.ts) | CORS 检查逻辑 |
| [packages/server/src/index.ts](packages/server/src/index.ts) | 服务器入口 |
| [packages/server/src/utils/index.ts](packages/server/src/utils/index.ts) | 配置读取 |
| [packages/server/src/types.d.ts](packages/server/src/types.d.ts) | 类型声明 |

---

## 最佳实践

1. **开发时使用 `--transpile-only`**: 避免类型检查问题
2. **使用环境变量测试**: 无需修改配置即可测试
3. **先构建再运行**: `pnpm build:server` 后用 `node dist/index.js` 测试
4. **检查全局版本**: 用 `ccr -v` 确认当前使用的版本
