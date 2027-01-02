import { Request, Response } from "express";
import { ok, fail } from "../../helpers/response.js";
import * as svc from "./crowdfunding.service.js";
import { verifyStripeSignature, parseStripeEvent } from "../../services/stripe.service.js";
import { verifyPaypalWebhook, parsePaypalEvent } from "../../services/paypal.service.js";

type RawRequest = Request & { rawBody?: string };

function errorStatus(message: string): number {
  if (
    message === "Not found" ||
    message === "Campaign not found" ||
    message === "Contribution not found"
  ) {
    return 404;
  }
  if (message === "Not allowed") return 403;
  return 400;
}

export class CrowdfundingController {
  async createCampaign(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const data = req.body ?? {};
    if (!data.title || !data.description || !data.goalAmount)
      return fail(res, 400, "title, description, goalAmount required");
    try {
      const row = await svc.createCampaign(userId, data);
      return ok(res, row);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }
  async update(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const row = await svc.updateCampaign(req.params.id as string, userId, req.body ?? {});
      return ok(res, row, "Campaign updated");
    } catch (e: any) {
      const message = e?.message ?? "Failed";
      return fail(res, errorStatus(message), message);
    }
  }
  async publish(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const row = await svc.publishCampaign(req.params.id as string, userId);
      return ok(res, row, "Campaign published");
    } catch (e: any) {
      const message = e?.message ?? "Failed";
      return fail(res, errorStatus(message), message);
    }
  }
  async list(req: Request, res: Response) {
    const status = req.query.status as string | undefined;
    const limit = Number(req.query.limit ?? 20);
    const offset = Number(req.query.offset ?? 0);
    const includeSensitive = Boolean(req.user?.id);
    const data = await svc.listCampaigns(status, limit, offset, { includeSensitive });
    return ok(res, data);
  }
  async get(req: Request, res: Response) {
    const includeSensitive = Boolean(req.user?.id);
    const row = await svc.getCampaign(req.params.id as string, {
      includeSensitive,
      viewerId: req.user?.id ?? null,
    });
    if (!row) return fail(res, 404, "Not found");
    return ok(res, row);
  }
  async contribute(req: Request, res: Response) {
    const userId = req.user?.id ?? null;
    const { amount, currency, provider, anonymous } = req.body ?? {};
    if (!amount || !provider) return fail(res, 400, "amount and provider required");
    try {
      const data = await svc.initiateContribution(req.params.id as string, userId, {
        amount: Number(amount),
        currency,
        provider,
        anonymous,
      });
      return ok(res, data);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }
  async contributions(req: Request, res: Response) {
    const limit = Number(req.query.limit ?? 50);
    const offset = Number(req.query.offset ?? 0);
    const data = await svc.listContributions(req.params.id as string, limit, offset);
    return ok(res, data);
  }
  async confirmManual(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const row = await svc.confirmManualContribution(
        req.params.id as string,
        req.params.contributionId as string,
        userId,
        req.user?.accountType === "ADMIN",
      );
      if (!row) return fail(res, 404, "Contribution not found");
      return ok(res, { contribution: row, status: row.status }, "Contribution confirmed");
    } catch (e: any) {
      const message = e?.message ?? "Failed";
      return fail(res, errorStatus(message), message);
    }
  }

  async webhook(req: Request, res: Response) {
    const { providerRef, success } = req.body ?? {};
    if (!providerRef) return fail(res, 400, "providerRef required");
    const result = await svc.handleWebhook(String(providerRef), success === true);
    if (!result) return fail(res, 404, "Contribution not found");
    return ok(res, { received: true, processed: true, status: result.status });
  }

  async stripeWebhook(req: Request, res: Response) {
    try {
      const rawBody = (req as RawRequest).rawBody ?? JSON.stringify(req.body ?? {});
      const header = req.headers["stripe-signature"];
      const signature = Array.isArray(header) ? header[0] : header;
      if (!verifyStripeSignature(rawBody, signature)) {
        return fail(res, 400, "Invalid Stripe webhook signature");
      }
      const event = parseStripeEvent(req.body);
      if (!event.providerRef) return fail(res, 400, "providerRef required");
      const result = await svc.handleWebhook(event.providerRef, event.success);
      if (!result) return fail(res, 404, "Contribution not found");
      return ok(res, {
        received: true,
        processed: true,
        provider: "stripe",
        eventType: event.eventType,
        status: result.status,
      });
    } catch (e: any) {
      console.error("[crowdfunding.stripeWebhook]", e);
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async paypalWebhook(req: Request, res: Response) {
    try {
      const headers: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(req.headers ?? {})) {
        headers[key.toLowerCase()] = Array.isArray(value) ? value[0] : value;
      }
      const verified = await verifyPaypalWebhook(headers, req.body ?? {});
      if (!verified) return fail(res, 400, "Invalid PayPal webhook signature");
      const event = parsePaypalEvent(req.body);
      if (!event.providerRef) return fail(res, 400, "providerRef required");
      const result = await svc.handleWebhook(event.providerRef, event.success);
      if (!result) return fail(res, 404, "Contribution not found");
      return ok(res, {
        received: true,
        processed: true,
        provider: "paypal",
        eventType: event.eventType,
        status: result.status,
      });
    } catch (e: any) {
      console.error("[crowdfunding.paypalWebhook]", e);
      return fail(res, 400, e?.message ?? "Failed");
    }
  }
}
