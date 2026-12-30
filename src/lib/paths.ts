import path from 'path';

/**
 * Everything the running store writes (orders, admin login, uploads) goes here.
 * On a host, point KALA_DATA_DIR at a permanent disk.
 */
const customDir = (process.env.KALA_DATA_DIR || '').trim();

export const DATA_DIR = customDir || path.join(process.cwd(), 'data');
export const UPLOADS_DIR = customDir
  ? path.join(customDir, 'uploads')
  : path.join(process.cwd(), 'public', 'images', 'uploads');
