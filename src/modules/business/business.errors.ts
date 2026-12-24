export class BusinessError extends Error {
  statusCode: number;
  code: string;
  details?: unknown;

  constructor(message: string, statusCode = 400, code = "BUSINESS_ERROR", details?: unknown) {
    super(message);
    this.name = "BusinessError";
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}
