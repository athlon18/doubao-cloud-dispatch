import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// 管理后台前端构建：源码在 src/admin/web（原生 ES 模块组件），产物提交到 src/admin/web-dist，
// 由 Node 网关直接作为静态资源提供，Docker 运行时无需安装 Vite。
export default defineConfig({
  root: process.cwd(),
  publicDir: false,
  logLevel: 'info',
  build: {
    outDir: 'src/admin/web-dist',
    emptyOutDir: true,
    cssCodeSplit: false,
    minify: 'esbuild',
    target: 'es2022',
    rollupOptions: {
      input: resolve(process.cwd(), 'src/admin/web/main.js'),
      output: {
        entryFileNames: 'admin.js',
        assetFileNames: (info) => (String(info.name || '').endsWith('.css') ? 'admin.css' : 'assets/[name][extname]'),
      },
    },
  },
});
