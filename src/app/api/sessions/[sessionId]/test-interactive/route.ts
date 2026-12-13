import { NextResponse, NextRequest } from "next/server";
import { z } from "zod";
import { getAuthenticatedUser, canAccessSession } from "@/lib/api-auth";
import { ChatService } from "@/modules/whatsapp/chat.service";
import { waManager } from "@/modules/whatsapp/manager";
import { toJid } from "@/lib/v1/instance";
import { interactiveFieldsSchema, toInteractivePayload } from "@/lib/v1/interactive-payload";

/**
 * Teste de mensagem interativa pelo painel (sessão logada, sem chave de API).
 * Mesmo payload público da API v1: { to, text, footer?, buttons|list|poll }.
 */
const bodySchema = z.object({
    to: z.string().trim().min(1),
    text: z.string().min(1).max(1024),
    ...interactiveFieldsSchema,
});

export async function POST(
    request: NextRequest,
    { params }: { params: Promise<{ sessionId: string }> }
) {
    const { sessionId } = await params;
    try {
        const user = await getAuthenticatedUser(request);
        if (!user) {
            return NextResponse.json({ status: false, message: "Não autorizado" }, { status: 401 });
        }
        if (!(await canAccessSession(user.id, user.role, sessionId))) {
            return NextResponse.json({ status: false, message: "Sem acesso a esta instância" }, { status: 403 });
        }

        const parsed = bodySchema.safeParse(await request.json().catch(() => null));
        if (!parsed.success) {
            const issue = parsed.error.issues[0];
            const field = issue?.path.join(".");
            return NextResponse.json(
                {
                    status: false,
                    message: field ? `Corpo inválido: ${field} — ${issue.message}` : "Corpo inválido",
                    details: parsed.error.flatten(),
                },
                { status: 400 }
            );
        }
        const interactive = toInteractivePayload(parsed.data);
        if (!interactive) {
            return NextResponse.json(
                { status: false, message: "Informe um de: buttons, list, poll, carousel, pix ou request_payment" },
                { status: 400 }
            );
        }
        if ("error" in interactive) {
            return NextResponse.json({ status: false, message: interactive.error }, { status: 400 });
        }
        if (!waManager.getInstance(sessionId)?.socket) {
            return NextResponse.json(
                { status: false, message: "Instância não está conectada (pareie o QR primeiro)" },
                { status: 409 }
            );
        }

        const jid = toJid(parsed.data.to);
        const result = await ChatService.sendInteractiveMessage(sessionId, jid, interactive.payload);
        return NextResponse.json({
            status: true,
            message: "QUEUED: stanza escrita no socket, sem ack do servidor ainda (entrega/renderização só com ack no aparelho)",
            data: { status: result.status, type: interactive.payload.kind, key_id: result.key.id, message_id: result.message_id, to: jid },
        });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return NextResponse.json({ status: false, message: `Falha no envio interativo: ${message}` }, { status: 422 });
    }
}
