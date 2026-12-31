// 运行时数据路径统一解析：所有持久化文件都必须跟随 DCD_CONFIG_DIR，
// 这样容器里只需挂载一个 /data，不依赖宿主 HOME 或当前工作目录。
import os from 'node:os';
import path from 'node:path';

export const APP_CONFIG_DIR_NAME = 'doubao-cloud-dispatch';

export function resolveConfigDir(env = process.env) {
  if (env.DCD_CONFIG_DIR) return path.resolve(env.DCD_CONFIG_DIR);
  return path.join(env.HOME || os.homedir(), '.config', APP_CONFIG_DIR_NAME);
}

export function configFile(name, env = process.env) {
  return path.join(resolveConfigDir(env), name);
}

export function resolveCacheDir(env = process.env) {
  if (env.DCD_CACHE_DIR) return path.resolve(env.DCD_CACHE_DIR);
  return path.join(env.HOME || os.homedir(), '.cache', APP_CONFIG_DIR_NAME);
}
