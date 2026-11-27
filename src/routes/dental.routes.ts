import { createRequire } from "node:module";
import { Router } from "express";
import { createHash, createHmac, randomInt } from "node:crypto";
import { z } from "zod";
import type { PoolClient } from "pg";
import { gatewayPool } from "../db/index.js";
import { reserve } from "../services/abuse-store.js";
import { rejectLimit } from "../middleware/abuse.middleware.js";

const qr = createRequire(import.meta.url)("qrcode") as {
  toDataURL(value: string): Promise<string>;
};
const router = Router();
const service = z.object({
  deployment: z.string().min(1),
  ownerId: z.string().uuid(),
  branches: z.array(z.string().min(1)),
});
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const pollIntervalMs = 5000;
router.use(async (req, res, next) => {
  try {
    const secret = req
      .get("authorization")
      ?.match(/^Bearer ([A-Za-z0-9_-]{32,128})$/)?.[1];
    const entry =
      secret && JSON.parse(process.env.DENTAL_SERVICES || "{}")[sha(secret)];
    if (!entry) return res.sendStatus(401);
    const config = service.parse(entry);
    const branch = req.get("x-branch-id");
    if (!branch || !config.branches.includes(branch))
      return res.sendStatus(403);
    const create = req.method === "POST" && req.path === "/pairings";
    try {
      await reserve([
        {
          key:
            "dental:" +
            sha(JSON.stringify([config.deployment, branch, create])),
          limit: create ? 5 : 120,
          seconds: create ? 600 : 60,
        },
      ]);
    } catch (error) {
      return rejectLimit(res, error);
    }
    res.set("Cache-Control", "no-store");
    Object.assign(res.locals, { config, branch, secret });
    next();
  } catch (error) {
    next(error);
  }
});

async function transaction<T>(fn: (client: PoolClient) => Promise<T>) {
  const client = await gatewayPool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

router.post("/pairings", async (_req, res, next) => {
  try {
    const { config, branch } = res.locals;
    const api = new URL(
      process.env.API_BASE_URL || process.env.RENDER_EXTERNAL_URL || "",
    ).origin;
    const result = await transaction(async (client) => {
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        [JSON.stringify([config.deployment, branch])],
      );
      let workspace = (
        await client.query(
          "SELECT workspace_id FROM dental_branches WHERE deployment=$1 AND branch=$2",
          [config.deployment, branch],
        )
      ).rows[0]?.workspace_id;
      if (!workspace) {
        workspace = (
          await client.query(
            "INSERT INTO workspaces(name,owner_id) VALUES($1,$2) RETURNING id",
            ["Dental " + branch, config.ownerId],
          )
        ).rows[0].id;
        await client.query("INSERT INTO dental_branches VALUES($1,$2,$3)", [
          workspace,
          config.deployment,
          branch,
        ]);
      }
      const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      const code = Array.from(
        { length: 8 },
        () => alphabet[randomInt(alphabet.length)],
      ).join("");
      const p = (
        await client.query(
          "INSERT INTO pairing_codes(workspace_id,code,api_base_url,expires_at) VALUES($1,$2,$3,timezone('UTC',now())+interval '10 minutes') RETURNING id,expires_at AT TIME ZONE 'UTC' AS expires_at",
          [workspace, code, api],
        )
      ).rows[0];
      await client.query("INSERT INTO dental_pairings VALUES($1,$2)", [
        p.id,
        workspace,
      ]);
      return {
        pairingId: p.id,
        qrPayload: { v: 1, api, code },
        expiresAt: p.expires_at,
        pollIntervalMs,
      };
    });
    res
      .status(201)
      .json({
        ...result,
        qrImage: await qr.toDataURL(JSON.stringify(result.qrPayload)),
      });
  } catch (error) {
    next(error);
  }
});

const pairingQuery = `SELECT p.id,p.expires_at AT TIME ZONE 'UTC' AS expires_at,p.expires_at <= timezone('UTC',now()) AS expired,
 p.device_id,b.workspace_id,d.last_heartbeat_at AT TIME ZONE 'UTC' AS last_heartbeat_at,
 d.last_heartbeat_at >= timezone('UTC',now())-interval '3 minutes' AS online,d.removed_at,
 l.id AS connection_id,l.slot,l.revoked_at,l.missing_slot,l.key_id
 FROM dental_pairings dp JOIN pairing_codes p ON p.id=dp.id JOIN dental_branches b ON b.workspace_id=dp.workspace_id
 LEFT JOIN devices d ON d.id=p.device_id AND d.workspace_id=b.workspace_id
 LEFT JOIN dental_lines l ON l.pairing_id=p.id WHERE p.id=$1 AND b.deployment=$2 AND b.branch=$3`;
router.param("id", (req, res, next, id) =>
  z.string().uuid().safeParse(id).success ? next() : res.sendStatus(404),
);
async function describe(
  client: PoolClient,
  id: string,
  deployment: string,
  branch: string,
) {
  const p = (await client.query(pairingQuery, [id, deployment, branch]))
    .rows[0];
  if (!p) return null;
  const eligible = (
    await client.query(
      "SELECT s.sim_slot AS slot,s.carrier FROM sim_limits s JOIN pairing_codes pc ON pc.id=$2 WHERE s.device_id=$1 AND s.present AND NOT s.paused AND s.updated_at >= pc.used_at ORDER BY s.sim_slot",
      [p.device_id, p.id],
    )
  ).rows;
  const online = p.online;
  const state =
    p.revoked_at || p.removed_at || (p.connection_id && !p.key_id)
      ? "disconnected"
      : !p.connection_id && p.expired
        ? "expired"
        : !p.device_id
          ? "waiting_for_scan"
          : !online
            ? "offline"
            : !p.connection_id || !eligible.some((s) => s.slot === p.slot)
              ? "waiting_for_sim"
              : "connected";
  return {
    p,
    view: {
      state,
      connectionId: p.connection_id,
      eligibleSims: eligible,
      lastHeartbeat: p.last_heartbeat_at,
      expiresAt: p.expires_at,
      pollIntervalMs,
      syncIssue: p.missing_slot ? "missing_sim_slot" : null,
    },
  };
}
router.get(["/pairings/:id", "/connections/:id"], async (req, res, next) => {
  try {
    const { config, branch } = res.locals;
    const result = await transaction(async (c) => {
      let id = req.params.id;
      if (req.path.startsWith("/connections/"))
        id = (
          await c.query("SELECT pairing_id FROM dental_lines WHERE id=$1", [id])
        ).rows[0]?.pairing_id;
      return id && (await describe(c, id, config.deployment, branch));
    });
    return result ? res.json(result.view) : res.sendStatus(404);
  } catch (error) {
    next(error);
  }
});
router.post("/pairings/:id/complete", async (req, res, next) => {
  try {
    const { config, branch, secret } = res.locals;
    const result = await transaction(async (c) => {
      await c.query(
        "SELECT b.workspace_id FROM dental_branches b JOIN workspaces w ON w.id=b.workspace_id WHERE b.deployment=$1 AND b.branch=$2 FOR UPDATE OF b,w",
        [config.deployment, branch],
      );
      const item = await describe(c, req.params.id, config.deployment, branch);
      if (!item) return { status: 404 };
      const { p, view } = item;
      const slot =
        req.body?.simSlot ??
        (view.eligibleSims.length === 1
          ? view.eligibleSims[0].slot
          : undefined);
      if (view.state === "disconnected" || view.state === "expired")
        return { status: 410 };
      if (p.connection_id && slot !== undefined && slot !== p.slot)
        return { status: 409 };
      const key =
        "dental_" +
        createHmac("sha256", secret)
          .update("line/" + p.id)
          .digest("base64url");
      let id = p.connection_id;
      if (!id) {
        if (
          view.state !== "waiting_for_sim" ||
          !view.eligibleSims.some((s) => s.slot === slot)
        )
          return { status: 409 };
        const old = (
          await c.query(
            "UPDATE dental_lines SET revoked_at=now() WHERE workspace_id=$1 AND revoked_at IS NULL RETURNING key_id",
            [p.workspace_id],
          )
        ).rows[0];
        if (old)
          await c.query("DELETE FROM sms_integration_keys WHERE id=$1", [
            old.key_id,
          ]);
        const cred = (
          await c.query(
            "INSERT INTO sms_integration_keys(digest,workspace_id,device_id,sim_slot,owner_id) SELECT $1,id,$2,$3,owner_id FROM workspaces WHERE id=$4 RETURNING id",
            [sha(key), p.device_id, slot, p.workspace_id],
          )
        ).rows[0];
        id = (
          await c.query(
            "INSERT INTO dental_lines(pairing_id,workspace_id,device_id,slot,key_id) VALUES($1,$2,$3,$4,$5) RETURNING id",
            [p.id, p.workspace_id, p.device_id, slot, cred.id],
          )
        ).rows[0].id;
      }
      return {
        status: 200,
        data: {
          connectionId: id,
          lineCredential: key,
          cursor: Buffer.from(id + "/0").toString("base64url"),
        },
      };
    });
    res
      .status(result.status)
      .json(
        result.data || {
          message: "Connection unavailable or SIM selection required",
        },
      );
  } catch (error) {
    next(error);
  }
});
router.delete("/connections/:id", async (req, res, next) => {
  try {
    const { config, branch } = res.locals;
    const found = await transaction(async (c) => {
      const line = (
        await c.query(
          "SELECT l.key_id FROM dental_lines l JOIN dental_branches b USING(workspace_id) WHERE l.id=$1 AND b.deployment=$2 AND b.branch=$3 FOR UPDATE OF b,l",
          [req.params.id, config.deployment, branch],
        )
      ).rows[0];
      if (!line) return false;
      await c.query(
        "UPDATE dental_lines SET revoked_at=coalesce(revoked_at,now()) WHERE id=$1",
        [req.params.id],
      );
      await c.query("DELETE FROM sms_integration_keys WHERE id=$1", [
        line.key_id,
      ]);
      return true;
    });
    res.sendStatus(found ? 204 : 404);
  } catch (error) {
    next(error);
  }
});
export default router;
