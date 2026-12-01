import { Router, Request, Response } from 'express';
import { z } from 'zod';
import { getDb } from '../db';
import { authMiddleware, adminMiddleware } from '../middleware/auth';
import { successResponse, errorResponse } from '../utils/response';
import { listSources, createSource, updateSource, deleteSource } from '../services/opds-client/sources';

// 外部 OPDS 书源管理：仅管理员，且任何接口都不返回密码
const router = Router();
router.use(authMiddleware, adminMiddleware);

const httpUrl = z.string().max(2000).url().refine(u => /^https?:\/\//i.test(u), 'url 必须是 http(s) 地址');
const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  url: httpUrl,
  username: z.string().max(200).nullable().optional(),
  password: z.string().max(500).nullable().optional(),
});
const updateSchema = createSchema.partial();

function isNameConflict(err: unknown): boolean {
  return err instanceof Error && /UNIQUE constraint failed: opds_sources\.name/.test(err.message);
}

router.get('/', (_req: Request, res: Response) => {
  successResponse(res, listSources(getDb()));
});

router.post('/', (req: Request, res: Response) => {
  const parsed = createSchema.safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '书源名称或地址不合法'); return; }
  try {
    successResponse(res, createSource(getDb(), parsed.data), '书源已添加', 201);
  } catch (err) {
    if (isNameConflict(err)) { errorResponse(res, 409, 'BUSINESS_CONFLICT', '书源名称已存在'); return; }
    throw err;
  }
});

router.put('/:id', (req: Request, res: Response) => {
  const parsed = updateSchema.safeParse(req.body);
  if (!parsed.success) { errorResponse(res, 422, 'VALIDATION_ERROR', '书源名称或地址不合法'); return; }
  try {
    const view = updateSource(getDb(), String(req.params.id), parsed.data);
    if (!view) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
    successResponse(res, view, '书源已更新');
  } catch (err) {
    if (isNameConflict(err)) { errorResponse(res, 409, 'BUSINESS_CONFLICT', '书源名称已存在'); return; }
    throw err;
  }
});

router.delete('/:id', (req: Request, res: Response) => {
  if (!deleteSource(getDb(), String(req.params.id))) { errorResponse(res, 404, 'RESOURCE_NOT_FOUND', '书源不存在'); return; }
  successResponse(res, null, '书源已删除');
});

export default router;
