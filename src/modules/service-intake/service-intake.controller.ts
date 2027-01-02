import { Request, Response } from "express";
import { ok, created, fail } from "../../helpers/response.js";
import * as svc from "./service-intake.service.js";

function isStaff(user: any): boolean {
  return user?.accountType === "ADMIN" || user?.accountRole === "SDR_STAFF";
}

export class ServiceIntakeController {
  async create(req: Request, res: Response) {
    try {
      const body = req.body ?? {};
      const intake = await svc.createServiceIntake({
        product: body.product,
        sourceType: body.sourceType ?? body.source?.type ?? "COMMUNITY_MODULE",
        sourceRefId: body.sourceRefId ?? body.source?.id ?? body.listingId ?? body.postId ?? null,
        clientUserId: req.user?.id ?? null,
        payload: (body.payload && typeof body.payload === "object" ? body.payload : body) as Record<
          string,
          unknown
        >,
      });
      return created(res, intake, "Intake submitted");
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed to submit intake");
    }
  }

  async mine(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const data = await svc.listServiceIntakes({
        clientUserId: userId,
        product: req.query.product,
        status: req.query.status,
        limit: Number(req.query.limit ?? 50),
        offset: Number(req.query.offset ?? 0),
      });
      // Hide internal staff notes from client.
      data.rows = data.rows.map((r: any) => ({ ...r, staffNotes: undefined, audits: undefined }));
      return ok(res, data);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async get(req: Request, res: Response) {
    try {
      const row = await svc.getServiceIntake(req.params.id as string);
      if (!row) return fail(res, 404, "Not found");
      const user = req.user as any;
      const staff = isStaff(user);
      if (!staff && row.clientUserId !== user?.id) return fail(res, 403, "Forbidden");
      if (!staff) {
        return ok(res, { ...row, staffNotes: undefined, audits: undefined });
      }
      return ok(res, row);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async adminList(req: Request, res: Response) {
    try {
      if (!isStaff(req.user)) return fail(res, 403, "Forbidden");
      const data = await svc.listServiceIntakes({
        product: req.query.product,
        status: req.query.status,
        limit: Number(req.query.limit ?? 50),
        offset: Number(req.query.offset ?? 0),
      });
      return ok(res, data);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async adminUpdateStatus(req: Request, res: Response) {
    try {
      if (!isStaff(req.user)) return fail(res, 403, "Forbidden");
      const row = await svc.updateServiceIntakeStatus({
        id: req.params.id as string,
        status: req.body?.status,
        actorId: req.user?.id,
        staffNotes: req.body?.staffNotes,
        feeAmount: req.body?.feeAmount,
        feeCurrency: req.body?.feeCurrency,
        businessInquiryId: req.body?.businessInquiryId,
        assignedToId: req.body?.assignedToId,
      });
      return ok(res, row, "Intake updated");
    } catch (e: any) {
      const msg = e?.message ?? "Failed";
      if (msg === "Intake not found") return fail(res, 404, msg);
      return fail(res, 400, msg);
    }
  }
}
