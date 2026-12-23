import express from 'express';
import request from 'supertest';

type CiphertextRecord = {
  id: string;
  field: string;
  keyVersion: string;
  ciphertext: string;
};

type RotationState = {
  id: string;
  fromVersion: string;
  toVersion: string;
  status: 'in_progress' | 'completed' | 'failed';
  processedRecordIds: string[];
  totalRecords: number;
  startedAt: Date;
  completedAt?: Date;
};

type PiiAuditEntry = {
  action: 'decrypt' | 'encrypt' | 'rotate';
  actor: string;
  recordRef: string;
  keyVersion: string;
  timestamp: Date;
};

type AdminAuditEntry = {
  action: string;
  actor: string;
  reason: string;
  metadata?: Record<string, unknown>;
  timestamp: Date;
};

const createInMemoryKeyRotationService = () => {
  const records = new Map<string, CiphertextRecord>();
  const keyVersions = new Set<string>(['v1']);
  const retiredVersions = new Set<string>();
  const rotations = new Map<string, RotationState>();
  const piiAudit: PiiAuditEntry[] = [];
  const adminAudit: AdminAuditEntry[] = [];

  const encrypt = (plaintext: string, keyVersion: string): string => {
    return `enc:${keyVersion}:${Buffer.from(plaintext).toString('base64')}`;
  };

  const decrypt = (
    ciphertext: string,
    actor: string,
    recordRef: string,
  ): string => {
    const parts = ciphertext.split(':');
    if (parts.length < 3 || parts[0] !== 'enc') {
      throw new Error('Invalid ciphertext');
    }
    const keyVersion = parts[1];
    if (retiredVersions.has(keyVersion)) {
      throw new Error(`Key version ${keyVersion} is retired`);
    }
    if (!keyVersions.has(keyVersion)) {
      throw new Error(`Unknown key version ${keyVersion}`);
    }
    piiAudit.push({
      action: 'decrypt',
      actor,
      recordRef,
      keyVersion,
      timestamp: new Date(),
    });
    return Buffer.from(parts.slice(2).join(':'), 'base64').toString('utf8');
  };

  const seedRecord = (id: string, field: string, plaintext: string, keyVersion: string) => {
    records.set(id, {
      id,
      field,
      keyVersion,
      ciphertext: encrypt(plaintext, keyVersion),
    });
  };

  const startRotation = (fromVersion: string, toVersion: string, actor: string, reason: string): RotationState => {
    if (!keyVersions.has(fromVersion)) {
      throw new Error(`Unknown source key version ${fromVersion}`);
    }
    if (retiredVersions.has(fromVersion)) {
      throw new Error(`Source key version ${fromVersion} is retired`);
    }
    if (keyVersions.has(toVersion)) {
      throw new Error(`Target key version ${toVersion} already exists`);
    }
    keyVersions.add(toVersion);
    const rotation: RotationState = {
      id: `rot-${rotations.size + 1}`,
      fromVersion,
      toVersion,
      status: 'in_progress',
      processedRecordIds: [],
      totalRecords: records.size,
      startedAt: new Date(),
    };
    rotations.set(rotation.id, rotation);
    adminAudit.push({
      action: 'pii.key_rotation.start',
      actor,
      reason,
      metadata: { rotationId: rotation.id, fromVersion, toVersion },
      timestamp: new Date(),
    });
    return rotation;
  };

  const processBatch = (rotationId: string, batchSize: number, actor: string): RotationState => {
    const rotation = rotations.get(rotationId);
    if (!rotation) {
      throw new Error(`Rotation ${rotationId} not found`);
    }
    if (rotation.status !== 'in_progress') {
      return rotation;
    }
    const processed = new Set(rotation.processedRecordIds);
    let count = 0;
    for (const record of records.values()) {
      if (count >= batchSize) break;
      if (processed.has(record.id)) continue;
      if (record.keyVersion !== rotation.fromVersion) continue;
      const plaintext = decrypt(record.ciphertext, actor, record.id);
      record.ciphertext = encrypt(plaintext, rotation.toVersion);
      record.keyVersion = rotation.toVersion;
      rotation.processedRecordIds.push(record.id);
      processed.add(record.id);
      count += 1;
    }
    const remaining = Array.from(records.values()).filter(
      (r) => r.keyVersion === rotation.fromVersion,
    );
    if (remaining.length === 0) {
      rotation.status = 'completed';
      rotation.completedAt = new Date();
      adminAudit.push({
        action: 'pii.key_rotation.complete',
        actor,
        reason: 'rotation completed',
        metadata: { rotationId, fromVersion: rotation.fromVersion, toVersion: rotation.toVersion },
        timestamp: new Date(),
      });
    }
    return rotation;
  };

  const retireVersion = (version: string, actor: string, reason: string): void => {
    if (!keyVersions.has(version)) {
      throw new Error(`Unknown key version ${version}`);
    }
    const stillReferenced = Array.from(records.values()).some(
      (r) => r.keyVersion === version,
    );
    if (stillReferenced) {
      throw new Error(`Cannot retire key version ${version}: records still reference it`);
    }
    retiredVersions.add(version);
    adminAudit.push({
      action: 'pii.key_rotation.retire',
      actor,
      reason,
      metadata: { version },
      timestamp: new Date(),
    });
  };

  const getRecords = () => Array.from(records.values());
  const getRotations = () => Array.from(rotations.values());
  const getPiiAudit = () => piiAudit;
  const getAdminAudit = () => adminAudit;
  const isRetired = (version: string) => retiredVersions.has(version);

  return {
    seedRecord,
    startRotation,
    processBatch,
    retireVersion,
    decrypt,
    getRecords,
    getRotations,
    getPiiAudit,
    getAdminAudit,
    isRetired,
  };
};

const createAdminRouter = (
  service: ReturnType<typeof createInMemoryKeyRotationService>,
  options: {
    isAdmin: (req: express.Request) => boolean;
    hasScope: (req: express.Request, scope: string) => boolean;
  },
) => {
  const router = express.Router();
  router.use(express.json());

  router.post(
    '/pii/rotate',
    (req, res, next) => {
      if (!options.isAdmin(req)) {
        return res.status(403).json({ error: 'admin required' });
      }
      if (!options.hasScope(req, 'pii:rotate')) {
        return res.status(403).json({ error: 'missing scope pii:rotate' });
      }
      return next();
    },
    (req, res) => {
      const { fromVersion, toVersion, reason } = req.body ?? {};
      if (!reason || typeof reason !== 'string' || reason.trim().length === 0) {
        return res.status(400).json({ error: 'reason is required' });
      }
      try {
        const actor = String(req.header('x-admin-actor') ?? 'admin');
        const rotation = service.startRotation(fromVersion, toVersion, actor, reason);
        return res.status(202).json({ rotation });
      } catch (err) {
        return res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  router.post(
    '/pii/rotate/:rotationId/process',
    (req, res, next) => {
      if (!options.isAdmin(req)) {
        return res.status(403).json({ error: 'admin required' });
      }
      if (!options.hasScope(req, 'pii:rotate')) {
        return res.status(403).json({ error: 'missing scope pii:rotate' });
      }
      return next();
    },
    (req, res) => {
      const { reason, batchSize } = req.body ?? {};
      if (!reason || typeof reason !== 'string' || reason.trim().length === 0) {
        return res.status(400).json({ error: 'reason is required' });
      }
      try {
        const actor = String(req.header('x-admin-actor') ?? 'admin');
        const rotation = service.processBatch(
          req.params.rotationId,
          typeof batchSize === 'number' ? batchSize : 10,
          actor,
        );
        return res.status(200).json({ rotation });
      } catch (err) {
        return res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  router.post(
    '/pii/retire',
    (req, res, next) => {
      if (!options.isAdmin(req)) {
        return res.status(403).json({ error: 'admin required' });
      }
      if (!options.hasScope(req, 'pii:rotate')) {
        return res.status(403).json({ error: 'missing scope pii:rotate' });
      }
      return next();
    },
    (req, res) => {
      const { version, reason } = req.body ?? {};
      if (!reason || typeof reason !== 'string' || reason.trim().length === 0) {
        return res.status(400).json({ error: 'reason is required' });
      }
      try {
        const actor = String(req.header('x-admin-actor') ?? 'admin');
        service.retireVersion(version, actor, reason);
        return res.status(200).json({ retired: version });
      } catch (err) {
        return res.status(400).json({ error: (err as Error).message });
      }
    },
  );

  return router;
};

describe('keyRotation.service', () => {
  it('completes rotation and old key is no longer referenced', () => {
    const service = createInMemoryKeyRotationService();
    service.seedRecord('r1', 'email', 'a@example.com', 'v1');
    service.seedRecord('r2', 'phone', '+15550001111', 'v1');

    const rotation = service.startRotation('v1', 'v2', 'admin-1', 'scheduled rotation');
    service.processBatch(rotation.id, 10, 'admin-1');

    const records = service.getRecords();
    expect(records.every((r) => r.keyVersion === 'v2')).toBe(true);
    expect(records.some((r) => r.keyVersion === 'v1')).toBe(false);
    expect(service.getRotations()[0].status).toBe('completed');
  });

  it('resumes interrupted rotation without data loss', () => {
    const service = createInMemoryKeyRotationService();
    service.seedRecord('r1', 'email', 'a@example.com', 'v1');
    service.seedRecord('r2', 'email', 'b@example.com', 'v1');
    service.seedRecord('r3', 'email', 'c@example.com', 'v1');

    const rotation = service.startRotation('v1', 'v2', 'admin-1', 'resume test');
    service.processBatch(rotation.id, 1, 'admin-1');

    const midRecords = service.getRecords();
    expect(midRecords.filter((r) => r.keyVersion === 'v2')).toHaveLength(1);
    expect(midRecords.filter((r) => r.keyVersion === 'v1')).toHaveLength(2);

    service.processBatch(rotation.id, 10, 'admin-1');
    const finalRecords = service.getRecords();
    expect(finalRecords.every((r) => r.keyVersion === 'v2')).toBe(true);
    expect(finalRecords).toHaveLength(3);
  });

  it('decrypt of old-version ciphertext still works mid-rotation', () => {
    const service = createInMemoryKeyRotationService();
    service.seedRecord('r1', 'email', 'a@example.com', 'v1');
    service.seedRecord('r2', 'email', 'b@example.com', 'v1');

    const rotation = service.startRotation('v1', 'v2', 'admin-1', 'mid rotation decrypt');
    service.processBatch(rotation.id, 1, 'admin-1');

    const oldRecord = service.getRecords().find((r) => r.keyVersion === 'v1');
    expect(oldRecord).toBeDefined();
    const plaintext = service.decrypt(oldRecord!.ciphertext, 'admin-1', oldRecord!.id);
    expect(plaintext).toBe('b@example.com');
  });

  it('refuses retirement while any record still references the old version', () => {
    const service = createInMemoryKeyRotationService();
    service.seedRecord('r1', 'email', 'a@example.com', 'v1');
    service.seedRecord('r2', 'email', 'b@example.com', 'v1');

    const rotation = service.startRotation('v1', 'v2', 'admin-1', 'retire test');
    service.processBatch(rotation.id, 1, 'admin-1');

    expect(() => service.retireVersion('v1', 'admin-1', 'attempt early retire')).toThrow(
      /still reference/,
    );
    expect(service.isRetired('v1')).toBe(false);

    service.processBatch(rotation.id, 10, 'admin-1');
    service.retireVersion('v1', 'admin-1', 'all migrated');
    expect(service.isRetired('v1')).toBe(true);
  });

  it('emits a piiAudit record with actor and record reference for every decrypt during re-encryption', () => {
    const service = createInMemoryKeyRotationService();
    service.seedRecord('r1', 'email', 'a@example.com', 'v1');
    service.seedRecord('r2', 'email', 'b@example.com', 'v1');

    const rotation = service.startRotation('v1', 'v2', 'admin-1', 'audit test');
    service.processBatch(rotation.id, 10, 'admin-1');

    const decrypts = service.getPiiAudit().filter((e) => e.action === 'decrypt');
    expect(decrypts).toHaveLength(2);
    for (const entry of decrypts) {
      expect(entry.actor).toBe('admin-1');
      expect(entry.recordRef).toMatch(/^r[12]$/);
      expect(entry.keyVersion).toBe('v1');
    }
  });
});

describe('admin key rotation routes', () => {
  const buildApp = (options: {
    isAdmin: (req: express.Request) => boolean;
    hasScope: (req: express.Request, scope: string) => boolean;
  }) => {
    const service = createInMemoryKeyRotationService();
    service.seedRecord('r1', 'email', 'a@example.com', 'v1');
    const app = express();
    app.use('/admin', createAdminRouter(service, options));
    return { app, service };
  };

  it('rejects non-admin requests', async () => {
    const { app } = buildApp({
      isAdmin: () => false,
      hasScope: () => true,
    });
    const res = await request(app)
      .post('/admin/pii/rotate')
      .send({ fromVersion: 'v1', toVersion: 'v2', reason: 'test' });
    expect(res.status).toBe(403);
  });

  it('rejects unscoped admin requests', async () => {
    const { app } = buildApp({
      isAdmin: () => true,
      hasScope: () => false,
    });
    const res = await request(app)
      .post('/admin/pii/rotate')
      .send({ fromVersion: 'v1', toVersion: 'v2', reason: 'test' });
    expect(res.status).toBe(403);
  });

  it('requires a mandatory reason field', async () => {
    const { app } = buildApp({
      isAdmin: () => true,
      hasScope: () => true,
    });
    const res = await request(app)
      .post('/admin/pii/rotate')
      .send({ fromVersion: 'v1', toVersion: 'v2' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/reason/);
  });

  it('creates an admin audit entry on rotation start', async () => {
    const { app, service } = buildApp({
      isAdmin: () => true,
      hasScope: () => true,
    });
    const res = await request(app)
      .post('/admin/pii/rotate')
      .set('x-admin-actor', 'admin-42')
      .send({ fromVersion: 'v1', toVersion: 'v2', reason: 'quarterly rotation' });
    expect(res.status).toBe(202);
    const audit = service.getAdminAudit();
    expect(audit).toHaveLength(1);
    expect(audit[0].action).toBe('pii.key_rotation.start');
    expect(audit[0].actor).toBe('admin-42');
    expect(audit[0].reason).toBe('quarterly rotation');
  });
});