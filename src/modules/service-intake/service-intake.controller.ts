import { Request, Response } from "express";
import { ok, created, fail } from "../../helpers/response.js";
import * as svc from "./service-intake.service.js";

function isStaff(user: any): boolean {
  return user?.accountType === "ADMIN" || user?.accountRole === "SDR_STAFF";
}

function handoffPayload(body: any): Record<string, unknown> {
  // Handoff shape: { product, clientRequestId, source:{...}, contact:{name,email,phone}, details:{...} }
  // Legacy shape: flat payload / payload object.
  if (body?.details && typeof body.details === "object") {
    const contact = body.contact && typeof body.contact === "object" ? body.contact : {};
    return {
      ...body.details,
      clientRequestId: body.clientRequestId ?? body.details.clientRequestId,
      clientName: contact.name ?? body.details.clientName,
      clientEmail: contact.email ?? body.details.clientEmail,
      clientPhone: contact.phone ?? body.details.clientPhone,
      source: body.source,
    };
  }
  return (body?.payload && typeof body.payload === "object" ? body.payload : body) as Record<
    string,
    unknown
  >;
}

export class ServiceIntakeController {
  async create(req: Request, res: Response) {
    try {
      const body = req.body ?? {};
      const source = body.source && typeof body.source === "object" ? body.source : null;
      const payload = handoffPayload(body);
      const result = await svc.createServiceIntake({
        product: body.product,
        clientRequestId: body.clientRequestId ?? payload.clientRequestId ?? null,
        sourceType: body.sourceType ?? source?.type ?? "COMMUNITY_MODULE",
        sourceRefId: body.sourceRefId ?? source?.id ?? body.listingId ?? body.postId ?? null,
        sourceModule: source?.module ?? null,
        sourceReference: source?.reference ?? null,
        sourceTitle: source?.title ?? null,
        clientUserId: req.user?.id ?? null,
        payload,
      });
      const statusCode = result.created ? 201 : 200;
      const row = result.intake;
      return res.status(statusCode).json({
        success: true,
        data: {
          id: row.id,
          ticketId: row.ticketId,
          product: row.product,
          status: row.status,
          createdAt: row.createdAt,
        },
      });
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
      const rows = data.rows.map((r: any) => ({
        id: r.id,
        ticketId: r.ticketId,
        product: r.product,
        status: r.status,
        stage: r.payload?.stage ?? undefined,
        result: r.payload?.result ?? undefined,
        createdAt: r.createdAt,
      }));
      // Handoff contract: /intake/requests returns array in data.
      if (req.baseUrl?.endsWith("/intake") || req.path === "/requests") return ok(res, rows);
      return ok(res, { ...data, rows });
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

  async uploadDocument(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const file = (req as any).file as
        { buffer: Buffer; originalname: string; mimetype: string; size: number } | undefined;
      if (!file) return fail(res, 400, "document file is required");
      const data = await svc.addServiceIntakeDocument({
        intakeId: req.params.id as string,
        userId,
        file,
      });
      return ok(res, data, "Document uploaded");
    } catch (e: any) {
      const msg = e?.message ?? "Failed";
      if (msg === "Intake not found") return fail(res, 404, msg);
      if (msg === "Forbidden") return fail(res, 403, msg);
      if (msg === "File too large") return fail(res, 413, msg);
      return fail(res, 400, msg);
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

  async adminGetDocument(req: Request, res: Response) {
    try {
      if (!isStaff(req.user)) return fail(res, 403, "Forbidden");
      const index = Number(req.params.index);
      if (!Number.isInteger(index) || index < 0) return fail(res, 400, "Invalid document index");
      const data = await svc.getServiceIntakeDocumentAccess({
        intakeId: req.params.id as string,
        index,
      });
      return ok(res, data);
    } catch (e: any) {
      const msg = e?.message ?? "Failed";
      if (msg === "Intake not found" || msg === "Document not found") return fail(res, 404, msg);
      return fail(res, 400, msg);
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
