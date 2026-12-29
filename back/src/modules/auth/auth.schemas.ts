import { z } from "zod";

export const email = z.string().trim().max(320).pipe(z.email()).transform((value) => value.toLowerCase());
const inputPassword = z.string().min(1).max(128);
export const sessionToken = z.string().regex(/^[A-Za-z0-9_-]{64}$/);
export const password = z
  .string()
  .min(12, "Use pelo menos 12 caracteres.")
  .max(128)
  .regex(/[a-z]/, "Inclua uma letra minuscula.")
  .regex(/[A-Z]/, "Inclua uma letra maiuscula.")
  .regex(/\d/, "Inclua um numero.")
  .regex(/[^A-Za-z0-9]/, "Inclua um caractere especial.");

export const registerSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2).max(160),
    email: email.refine((value) => !value.endsWith("@erased.orla.invalid"), "Dominio reservado."),
    password,
    phone: z.string().trim().min(8).max(30).optional(),
  }),
});

export const loginSchema = z.object({
  body: z.object({
    email,
    password: inputPassword,
  }),
});

export const signupSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2).max(160),
    email: email.refine((value) => !value.endsWith("@erased.orla.invalid"), "Dominio reservado."),
    password,
    setupCode: z.string().trim().min(1).max(120),
  }),
});

export const confirmCodeSchema = z.object({
  body: z.object({ challengeId: z.uuid(), code: z.string().regex(/^\d{6}$/) }),
});

export const verifyEmailSchema = z.object({
  body: z.object({ token: z.string().min(32).max(300) }),
});

export const forgotPasswordSchema = z.object({ body: z.object({ email }) });

export const resetPasswordSchema = z.object({
  body: z.object({ email, code: z.string().regex(/^\d{6}$/), newPassword: password }),
});

export const acceptInvitationSchema = z.object({
  body: z.object({ token: sessionToken, newPassword: password }),
});

export const changePasswordSchema = z.object({
  body: z.object({ currentPassword: inputPassword, newPassword: password }),
});
