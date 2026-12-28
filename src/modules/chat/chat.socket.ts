import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { z } from "zod";
import { prisma } from "../../lib/prisma.js";
import { arrivedOverHttps } from "../../lib/proxy.js";
import { browserOrigins, isAllowedBrowserOrigin } from "../../middlewares/browser.js";
import { type AccessContext, checkAccessSession, verifyAccessToken } from "../auth/auth.tokens.js";
import { sendChatMessage } from "./chat.data.js";

const messageSchema = z.object({ conversationId: z.uuid(), body: z.string().trim().min(1).max(4000) });

async function verifySocket(socket: { data: { auth: AccessContext }; disconnect: (close: boolean) => unknown }) {
  try {
    await checkAccessSession(socket.data.auth);
    return socket.data.auth;
  } catch {
    socket.disconnect(true);
    return null;
  }
}

export function attachChatSocket(server: HttpServer) {
  const io = new Server(server, {
    path: "/chat",
    cors: { origin: browserOrigins, credentials: true },
    maxHttpBufferSize: 100_000,
    allowRequest(request, callback) {
      const origin = request.headers.origin;
      callback(null, arrivedOverHttps(request) && isAllowedBrowserOrigin(origin));
    },
  });
  io.use(async (socket, next) => {
    try {
      const token = z.string().min(1).max(4096).parse(socket.handshake.auth.token);
      socket.data.auth = await verifyAccessToken(token);
      next();
    } catch {
      next(new Error("unauthorized"));
    }
  });
  io.on("connection", (socket) => {
    const auth = socket.data.auth as Awaited<ReturnType<typeof verifyAccessToken>>;
    const timeLeft = auth.expiresAt * 1000 - Date.now();
    const expiry = setTimeout(() => socket.disconnect(true), Math.max(0, Math.min(timeLeft, 2_147_483_647))).unref();
    socket.once("disconnect", () => clearTimeout(expiry));
    void Promise.resolve(socket.join(`user:${auth.userId}`)).catch(() => socket.disconnect(true));

    socket.on("message:send", async (raw, callback?: (result: unknown) => void) => {
      const reply = typeof callback === "function" ? callback : () => {};
      try {
        const current = await verifySocket(socket);
        if (!current) return;
        const input = messageSchema.parse(raw);
        const message = await sendChatMessage(input.conversationId, current.userId, input.body);
        const members = await prisma.conversationParticipant.findMany({
          where: { conversationId: input.conversationId, conversation: { closedAt: null } }, select: { userId: true },
        });
        const recipients = members.length ? await io.in(members.map(({ userId }) => `user:${userId}`)).fetchSockets() : [];
        await Promise.all(recipients.map(async (recipient) => {
          if (await verifySocket(recipient)) recipient.emit("message:new", message);
        }));
        reply({ ok: true, data: message });
      } catch {
        reply({ ok: false, error: "Nao foi possivel enviar a mensagem." });
      }
    });
  });
  return io;
}
