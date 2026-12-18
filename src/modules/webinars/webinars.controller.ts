import { Request, Response } from "express";
import { ok, fail } from "../../helpers/response.js";
import * as svc from "./webinars.service.js";

export class WebinarsController {
  async create(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const data = req.body ?? {};
    if (!data.title || !data.startTime) return fail(res, 400, "title and startTime required");
    try {
      const row = await svc.createWebinar(userId, data);
      return ok(res, row);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }
  async list(req: Request, res: Response) {
    const limit = Number(req.query.limit ?? 20);
    const offset = Number(req.query.offset ?? 0);
    const data = await svc.listWebinars(limit, offset);
    return ok(res, data);
  }
  async get(req: Request, res: Response) {
    const row = await svc.getWebinar(req.params.id as string);
    if (!row) return fail(res, 404, "Not found");
    return ok(res, row);
  }
  async register(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const row = await svc.register(req.params.id as string, userId);
      return ok(res, row);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }
  async paidRegister(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { paymentRef } = req.body ?? {};
    if (!paymentRef) return fail(res, 400, "paymentRef required");
    try {
      const row = await svc.paidRegister(req.params.id as string, userId, paymentRef);
      return ok(res, row);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }
  async join(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const data = await svc.join(req.params.id as string, userId);
      return ok(res, data);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }
  async uploadRecording(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { recordingUrl } = req.body ?? {};
    if (!recordingUrl) return fail(res, 400, "recordingUrl required");
    try {
      const row = await svc.uploadRecording(req.params.id as string, userId, recordingUrl);
      return ok(res, row);
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }
  async getRecording(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const url = await svc.getRecording(req.params.id as string, userId);
      return ok(res, { recordingUrl: url });
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async askQuestion(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { body } = req.body ?? {};
    if (!body) return fail(res, 400, "body is required");
    try {
      const row = await svc.askQuestion(req.params.id as string, userId, String(body));
      return ok(res, row, "Question posted");
    } catch (e: any) {
      return fail(res, e?.message === "Webinar not found" ? 404 : 400, e?.message ?? "Failed");
    }
  }

  async listQuestions(req: Request, res: Response) {
    const rows = await svc.listQuestions(req.params.id as string);
    return ok(res, rows);
  }

  async answerQuestion(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { answer } = req.body ?? {};
    if (!answer) return fail(res, 400, "answer is required");
    try {
      const row = await svc.answerQuestion(
        req.params.id as string,
        req.params.questionId as string,
        userId,
        String(answer),
      );
      return ok(res, row, "Question answered");
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }

  async createPoll(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { question, options } = req.body ?? {};
    try {
      const row = await svc.createPoll(req.params.id as string, userId, question, options);
      return ok(res, row, "Poll created");
    } catch (e: any) {
      return fail(res, e?.message === "Webinar not found" ? 404 : 400, e?.message ?? "Failed");
    }
  }

  async listPolls(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const rows = await svc.listPolls(req.params.id as string, userId);
    return ok(res, rows);
  }

  async votePoll(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    const { optionId } = req.body ?? {};
    if (!optionId) return fail(res, 400, "optionId is required");
    try {
      const row = await svc.votePoll(
        req.params.id as string,
        req.params.pollId as string,
        userId,
        String(optionId),
      );
      return ok(res, row, "Vote recorded");
    } catch (e: any) {
      return fail(res, e?.message === "Poll not found" ? 404 : 400, e?.message ?? "Failed");
    }
  }

  async closePoll(req: Request, res: Response) {
    const userId = req.user?.id;
    if (!userId) return fail(res, 401, "Unauthorized");
    try {
      const row = await svc.closePoll(
        req.params.id as string,
        req.params.pollId as string,
        userId,
      );
      return ok(res, row, "Poll closed");
    } catch (e: any) {
      return fail(res, 400, e?.message ?? "Failed");
    }
  }
}
