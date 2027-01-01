import { Request, Response } from "express";
import { ok, fail } from "../../helpers/response.js";
import { getClientPlatform } from "../../helpers/client-platform.js";
import * as contactsService from "./contacts.service.js";
import type { ContactEntry } from "./contacts.service.js";

function extractContacts(body: unknown): ContactEntry[] {
  if (!body) return [];
  if (Array.isArray(body)) return body as ContactEntry[];
  if (typeof body !== "object") return [];
  const record = body as Record<string, unknown>;
  const entries: ContactEntry[] = [];
  for (const key of ["contacts", "phoneNumbers", "phones", "hashes"]) {
    if (Array.isArray(record[key])) entries.push(...(record[key] as ContactEntry[]));
  }
  return entries;
}

export class ContactsController {
  async sync(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const contacts = extractContacts(req.body);
      const result = await contactsService.syncContacts(userId, contacts);
      let invite: Awaited<ReturnType<typeof contactsService.buildInviteLink>> | null = null;
      try {
        invite = await contactsService.buildInviteLink(userId, getClientPlatform(req));
      } catch (e) {
        console.warn("[contacts.sync] failed to build invite link", e);
      }
      return ok(res, { ...result, ...(invite ? { invite } : {}) }, "Contacts synced");
    } catch (error) {
      console.error("[contacts.sync]", error);
      return fail(res, 500, "Failed to sync contacts");
    }
  }

  async match(req: Request, res: Response) {
    return this.sync(req, res);
  }

  async getMatches(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const summary = await contactsService.getContactMatchSummary(userId);
      let invite: Awaited<ReturnType<typeof contactsService.buildInviteLink>> | null = null;
      try {
        invite = await contactsService.buildInviteLink(userId, getClientPlatform(req));
      } catch (e) {
        console.warn("[contacts.getMatches] failed to build invite link", e);
      }
      return ok(res, {
        ...summary,
        ...(invite ? { invite } : {}),
      });
    } catch (error) {
      console.error("[contacts.getMatches]", error);
      return fail(res, 500, "Failed to fetch matches");
    }
  }

  /** Shareable app invite link for contacts who are not on the platform yet. */
  async getInviteLink(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      const invite = await contactsService.buildInviteLink(userId, getClientPlatform(req));
      return ok(res, invite, "Invite link generated");
    } catch (error) {
      console.error("[contacts.invite]", error);
      return fail(res, 500, "Failed to generate invite link");
    }
  }

  async clear(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) return fail(res, 401, "Unauthorized");
      await contactsService.clearContactMatches(userId);
      return ok(res, { cleared: true });
    } catch (error) {
      console.error("[contacts.clear]", error);
      return fail(res, 500, "Failed to clear matches");
    }
  }
}

export const contactsController = new ContactsController();
