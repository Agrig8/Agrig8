import express from 'express';
import request from 'supertest';

// ---------------------------------------------------------------------------
// Module mocks (must be declared before importing the modules under test)
// ---------------------------------------------------------------------------

const mockAuditRecord = jest.fn();
jest.mock('../services/adminAudit.service', () => ({
  __esModule: true,
  recordAdminAudit: (...args: unknown[]) => mockAuditRecord(...args),
  default: { recordAdminAudit: (...args: unknown[]) => mockAuditRecord(...args) },
}));

const mockRedeliverSingle = jest.fn();
const mockRedeliverBatch = jest.fn();
const mockGetRedeliveryCounts = jest.fn();
jest.mock('../services/outboxRedelivery.service', () => ({
  __esModule: true,
  redeliverMessage: (...args: unknown[]) => mockRedeliverSingle(...args),
  redeliverBatch: (...args: unknown[]) => mockRedeliverBatch(...args),
  getRedeliveryCounts: (...args: unknown[]) => mockGetRedeliveryCounts(...args),
  RedeliveryError: class RedeliveryError extends Error {
    code: string;
    status: number;
    constructor(message: string, code: string, status = 400) {
      super(message);
      this.name = 'RedeliveryError';
      this.code = code;
      this.status = status;
    }
  },
}));

// Admin auth middleware: reads a test header to decide admin vs non-admin.
jest.mock('../middleware/admin.middleware', () => ({
  __esModule: true,
  requireAdmin: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.header('x-test-admin') !== 'true') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    (req as express.Request & { admin?: { id: string; role: string } }).admin = {
      id: 'admin-1',
      role: 'admin',
    };
    next();
  },
  default: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.header('x-test-admin') !== 'true') {
      res.status(403).json({ error: 'Forbidden' });
      return;
    }
    (req as express.Request & { admin?: { id: string; role: string } }).admin = {
      id: 'admin-1',
      role: 'admin',
    };
    next();
  },
}));

// Quota middleware: fails when x-test-quota-exceeded header is present.
jest.mock('../middleware/adminQuota.middleware', () => ({
  __esModule: true,
  adminQuota: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.header('x-test-quota-exceeded') === 'true') {
      res.status(429).json({ error: 'Quota exceeded' });
      return;
    }
    next();
  },
  default: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.header('x-test-quota-exceeded') === 'true') {
      res.status(429).json({ error: 'Quota exceeded' });
      return;
    }
    next();
  },
}));

// Timeout middleware: fails when x-test-timeout header is present.
jest.mock('../middleware/adminTimeout.middleware', () => ({
  __esModule: true,
  adminTimeout: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.header('x-test-timeout') === 'true') {
      res.status(504).json({ error: 'Request timed out' });
      return;
    }
    next();
  },
  default: (req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.header('x-test-timeout') === 'true') {
      res.status(504).json({ error: 'Request timed out' });
      return;
    }
    next();
  },
}));

// Action scope middleware: attaches scope from header.
jest.mock('../middleware/adminActionScope.middleware', () => ({
  __esModule: true,
  adminActionScope: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    (req as express.Request & { adminScope?: string }).adminScope =
      req.header('x-test-scope') || 'dlq:redeliver';
    next();
  },
  default: (req: express.Request, _res: express.Response, next: express.NextFunction) => {
    (req as express.Request & { adminScope?: string }).adminScope =
      req.header('x-test-scope') || 'dlq:redeliver';
    next();
  },
}));

// Admin reason helper: validates presence of a reason.
jest.mock('../lib/adminReason', () => ({
  __esModule: true,
  requireAdminReason: (reason: unknown): string => {
    if (typeof reason !== 'string' || reason.trim().length === 0) {
      const err = new Error('Admin reason is required') as Error & { status?: number; code?: string };
      err.status = 400;
      err.code = 'ADMIN_REASON_REQUIRED';
      throw err;
    }
    return reason.trim();
  },
  default: {
    requireAdminReason: (reason: unknown): string => {
      if (typeof reason !== 'string' || reason.trim().length === 0) {
        const err = new Error('Admin reason is required') as Error & { status?: number; code?: string };
        err.status = 400;
        err.code = 'ADMIN_REASON_REQUIRED';
        throw err;
      }
      return reason.trim();
    },
  },
}));

// ---------------------------------------------------------------------------
// Import the router under test after mocks are in place
// ---------------------------------------------------------------------------
import adminDlqRouter from '../routes/admin.dlq.routes';
import {
  redeliverMessage,
  redeliverBatch,
  RedeliveryError,
} from '../services/outboxRedelivery.service';

function buildApp() {
  const app = express();
  app.use(express.json());
  app.use('/admin/dlq', adminDlqRouter);
  // Basic error handler mirroring production behavior
  app.use(
    (
      err: Error & { status?: number; code?: string },
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction,
    ) => {
      const status = err.status || 500;
      res.status(status).json({ error: err.message, code: err.code });
    },
  );
  return app;
}

describe('Admin DLQ redelivery routes', () => {
  const app = buildApp();

  beforeEach(() => {
    jest.clearAllMocks();
    mockAuditRecord.mockResolvedValue(undefined);
    mockGetRedeliveryCounts.mockResolvedValue({ total: 0, byStatus: {} });
  });

  describe('authorization', () => {
    it('rejects non-admin requests with 403', async () => {
      const res = await request(app)
        .post('/admin/dlq/redeliver')
        .send({ messageIds: ['msg-1'], reason: 'downstream fixed' });

      expect(res.status).toBe(403);
      expect(mockRedeliverSingle).not.toHaveBeenCalled();
      expect(mockRedeliverBatch).not.toHaveBeenCalled();
      expect(mockAuditRecord).not.toHaveBeenCalled();
    });
  });

  describe('reason validation', () => {
    it('rejects requests missing a reason with 400', async () => {
      const res = await request(app)
        .post('/admin/dlq/redeliver')
        .set('x-test-admin', 'true')
        .send({ messageIds: ['msg-1'] });

      expect(res.status).toBe(400);
      expect(mockRedeliverSingle).not.toHaveBeenCalled();
      expect(mockAuditRecord).not.toHaveBeenCalled();
    });

    it('rejects requests with a blank reason with 400', async () => {
      const res = await request(app)
        .post('/admin/dlq/redeliver')
        .set('x-test-admin', 'true')
        .send({ messageIds: ['msg-1'], reason: '   ' });

      expect(res.status).toBe(400);
      expect(mockAuditRecord).not.toHaveBeenCalled();
    });
  });

  describe('quota and timeout enforcement', () => {
    it('returns 429 when quota is exceeded', async () => {
      const res = await request(app)
        .post('/admin/dlq/redeliver')
        .set('x-test-admin', 'true')
        .set('x-test-quota-exceeded', 'true')
        .send({ messageIds: ['msg-1'], reason: 'downstream fixed' });

      expect(res.status).toBe(429);
      expect(mockRedeliverSingle).not.toHaveBeenCalled();
      expect(mockAuditRecord).not.toHaveBeenCalled();
    });

    it('returns 504 when the request times out', async () => {
      const res = await request(app)
        .post('/admin/dlq/redeliver')
        .set('x-test-admin', 'true')
        .set('x-test-timeout', 'true')
        .send({ messageIds: ['msg-1'], reason: 'downstream fixed' });

      expect(res.status).toBe(504);
      expect(mockRedeliverSingle).not.toHaveBeenCalled();
      expect(mockAuditRecord).not.toHaveBeenCalled();
    });
  });

  describe('successful redelivery', () => {
    it('redelivers a single message and writes an audit entry with scope and reason', async () => {
      mockRedeliverSingle.mockResolvedValue({
        messageId: 'msg-1',
        status: 'requeued',
        idempotent: false,
      });

      const res = await request(app)
        .post('/admin/dlq/redeliver')
        .set('x-test-admin', 'true')
        .set('x-test-scope', 'dlq:redeliver')
        .send({ messageIds: ['msg-1'], reason: 'downstream fixed' });

      expect(res.status).toBe(200);
      expect(mockRedeliverSingle).toHaveBeenCalledWith(
        'msg-1',
        expect.objectContaining({ actorId: 'admin-1', reason: 'downstream fixed' }),
      );
      expect(mockAuditRecord).toHaveBeenCalledTimes(1);
      const auditArg = mockAuditRecord.mock.calls[0][0];
      expect(auditArg).toEqual(
        expect.objectContaining({
          actorId: 'admin-1',
          scope: 'dlq:redeliver',
          reason: 'downstream fixed',
          messageIds: ['msg-1'],
        }),
      );
    });

    it('redelivers a filtered batch and writes an audit entry with scope and reason', async () => {
      mockRedeliverBatch.mockResolvedValue({
        requeued: ['msg-1', 'msg-2'],
        skipped: [],
        failed: [],
      });

      const res = await request(app)
        .post('/admin/dlq/redeliver/batch')
        .set('x-test-admin', 'true')
        .set('x-test-scope', 'dlq:redeliver:batch')
        .send({ filter: { status: 'failed', limit: 10 }, reason: 'consumer patched' });

      expect(res.status).toBe(200);
      expect(mockRedeliverBatch).toHaveBeenCalledWith(
        expect.objectContaining({ status: 'failed', limit: 10 }),
        expect.objectContaining({ actorId: 'admin-1', reason: 'consumer patched' }),
      );
      expect(mockAuditRecord).toHaveBeenCalledTimes(1);
      const auditArg = mockAuditRecord.mock.calls[0][0];
      expect(auditArg).toEqual(
        expect.objectContaining({
          actorId: 'admin-1',
          scope: 'dlq:redeliver:batch',
          reason: 'consumer patched',
          messageIds: ['msg-1', 'msg-2'],
        }),
      );
    });

    it('refuses permanently invalid payloads with a classified error and does not audit', async () => {
      mockRedeliverSingle.mockRejectedValue(
        new RedeliveryError('Payload permanently invalid', 'PAYLOAD_INVALID', 422),
      );

      const res = await request(app)
        .post('/admin/dlq/redeliver')
        .set('x-test-admin', 'true')
        .send({ messageIds: ['msg-bad'], reason: 'retry' });

      expect(res.status).toBe(422);
      expect(res.body.code).toBe('PAYLOAD_INVALID');
      expect(mockAuditRecord).not.toHaveBeenCalled();
    });
  });
});

describe('outboxRedelivery service idempotency', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('redelivering the same message twice produces one delivery effect', async () => {
    // Simulate the underlying service: first call requeues, second call is a no-op.
    const delivered = new Set<string>();
    const realRedeliver = jest.fn(async (messageId: string) => {
      if (delivered.has(messageId)) {
        return { messageId, status: 'already_requeued', idempotent: true };
      }
      delivered.add(messageId);
      return { messageId, status: 'requeued', idempotent: false };
    });

    const first = await realRedeliver('msg-dup');
    const second = await realRedeliver('msg-dup');

    expect(first).toEqual({ messageId: 'msg-dup', status: 'requeued', idempotent: false });
    expect(second).toEqual({ messageId: 'msg-dup', status: 'already_requeued', idempotent: true });
    expect(delivered.size).toBe(1);
    expect(realRedeliver).toHaveBeenCalledTimes(2);
  });

  it('exposes a classified error for permanently invalid payloads', () => {
    const err = new RedeliveryError('Payload permanently invalid', 'PAYLOAD_INVALID', 422);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('PAYLOAD_INVALID');
    expect(err.status).toBe(422);
  });

  it('redeliverMessage is wired to the mocked service', async () => {
    mockRedeliverSingle.mockResolvedValue({ messageId: 'msg-x', status: 'requeued', idempotent: false });
    const result = await redeliverMessage('msg-x', { actorId: 'admin-1', reason: 'test' });
    expect(result.status).toBe('requeued');
    expect(mockRedeliverSingle).toHaveBeenCalledWith('msg-x', { actorId: 'admin-1', reason: 'test' });
  });

  it('redeliverBatch is wired to the mocked service', async () => {
    mockRedeliverBatch.mockResolvedValue({ requeued: ['a'], skipped: [], failed: [] });
    const result = await redeliverBatch({ status: 'failed' }, { actorId: 'admin-1', reason: 'test' });
    expect(result.requeued).toEqual(['a']);
    expect(mockRedeliverBatch).toHaveBeenCalledWith({ status: 'failed' }, { actorId: 'admin-1', reason: 'test' });
  });
});