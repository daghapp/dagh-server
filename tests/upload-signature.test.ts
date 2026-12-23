import { describe, expect, it } from "vitest";

process.env.CLOUDINARY_CLOUD_NAME = "demo-cloud";
process.env.CLOUDINARY_API_KEY = "demo-key";
process.env.CLOUDINARY_API_SECRET = "demo-secret";

const { ImageUploadController } = await import("../src/modules/common/image-upload.controller.js");
const cloudinary = (await import("cloudinary")).v2;

function makeRes() {
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      res.statusCode = code;
      return res;
    },
    json(payload: unknown) {
      res.body = payload;
      return res;
    },
  };
  return res;
}

describe("POST /upload/signature", () => {
  it("returns signed params for a direct Cloudinary upload", async () => {
    const res = makeRes();
    await new ImageUploadController().signUpload({} as never, res as never);

    const body = res.body as {
      data: {
        cloudName: string;
        apiKey: string;
        uploadUrl: string;
        params: Record<string, string | number>;
        signature: string;
      };
    };

    expect(body.data.cloudName).toBe("demo-cloud");
    expect(body.data.apiKey).toBe("demo-key");
    expect(body.data.uploadUrl).toBe("https://api.cloudinary.com/v1_1/demo-cloud/auto/upload");
    expect(body.data.params.folder).toBe("dagh/uploads");
    expect(body.data.signature).toBe(
      cloudinary.utils.api_sign_request(body.data.params, "demo-secret"),
    );
  });

  it("answers 503 when Cloudinary is not configured", async () => {
    const saved = {
      cloud: process.env.CLOUDINARY_CLOUD_NAME,
      key: process.env.CLOUDINARY_API_KEY,
      secret: process.env.CLOUDINARY_API_SECRET,
    };
    delete process.env.CLOUDINARY_CLOUD_NAME;
    delete process.env.CLOUDINARY_API_KEY;
    delete process.env.CLOUDINARY_API_SECRET;

    const res = makeRes();
    await new ImageUploadController().signUpload({} as never, res as never);

    expect(res.statusCode).toBe(503);
    Object.assign(process.env, {
      CLOUDINARY_CLOUD_NAME: saved.cloud,
      CLOUDINARY_API_KEY: saved.key,
      CLOUDINARY_API_SECRET: saved.secret,
    });
  });
});
