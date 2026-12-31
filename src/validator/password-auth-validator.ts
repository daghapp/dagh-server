import { z } from "zod";
import { genderSchema } from "./genderValidation.js";
import { isAdult } from "../helpers/age.js";
import { isBlockedPhoneNumber } from "../middleware/blocked-country.js";

/** Shared strong-password rule: 8+ chars with upper, lower, number, special. */
export const strongPassword = z
  .string()
  .min(8, { message: "Password must be at least 8 characters long" })
  .regex(/[A-Z]/, { message: "Password must contain at least one uppercase letter" })
  .regex(/[a-z]/, { message: "Password must contain at least one lowercase letter" })
  .regex(/[0-9]/, { message: "Password must contain at least one number" })
  .regex(/[\W_]/, { message: "Password must contain at least one special character" });

export const loginSchema = z.object({
  email: z.string().email({ message: "Invalid email address" }),
  password: z.string().min(8, { message: "Password must be at least 8 characters long" }),
  rememberMe: z.boolean().optional(),
  redirect: z.string().optional(),
});

export const registrationSchema = z.object({
  fullName: z.string().min(2, { message: "Full name must be at least 2 characters long" }),
  phoneNumber: z
    .string()
    .e164("Phone number must be in E.164 format")
    .refine((value) => !isBlockedPhoneNumber(value), {
      message: "Phone numbers from this country are not allowed",
    }),
  gender: genderSchema,
  dateOfBirth: z.iso
    .date({ message: "Invalid date of birth" })
    .refine((date) => isAdult(date), { message: "You must be at least 18 years old" }),
  email: z.string().email({ message: "Invalid email address" }),
  ethnicity: z.string().optional(),
  password: strongPassword,
});

export const requestResetPasswordSchema = z.object({
  email: z.string().email({ message: "Invalid email address" }),
});

export const resetPasswordSchema = z
  .object({
    email: z.string().email({ message: "Invalid email address" }),
    otp: z.string().length(6, { message: "OTP must be 6 digits long" }).optional(),
    token: z.string().optional(),
    newPassword: strongPassword.optional(),
    // The admin console sends the new password as `password`; member clients
    // use `newPassword`. Accept both spellings so either client can reset.
    password: strongPassword.optional(),
  })
  .superRefine((data, ctx) => {
    if (!data.newPassword && !data.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["newPassword"],
        message: "New password is required",
      });
    }
    if (data.newPassword && data.password && data.newPassword !== data.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["password"],
        message: "Passwords do not match",
      });
    }
  })
  .transform((data) => {
    const { password, ...rest } = data;
    return {
      ...rest,
      newPassword: data.newPassword ?? password!,
    };
  });

export type LoginSchema = z.infer<typeof loginSchema>;
export type RegistrationSchema = z.infer<typeof registrationSchema>;
export type RequestResetPasswordSchema = z.infer<typeof requestResetPasswordSchema>;
export type ResetPasswordSchema = z.infer<typeof resetPasswordSchema>;
